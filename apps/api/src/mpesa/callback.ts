import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  Inject,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import { SkipThrottle } from "@nestjs/throttler";
import { eq } from "drizzle-orm";
import type { Request } from "express";
import { z } from "zod";
import { AuditService } from "../audit/audit.service.js";
import { safeEqualHex, sha256 } from "../auth/crypto.js";
import { Public } from "../common/http.js";
import { logger } from "../common/logger.js";
import { CONFIG, type Config } from "../config.js";
import { Database } from "../db/database.js";
import { mpesaPayments, sales } from "../db/schema.js";
import { SalesService } from "../sales/sales.js";

const callbackSchema = z.object({
  Body: z.object({
    stkCallback: z.object({
      MerchantRequestID: z.string(),
      CheckoutRequestID: z.string(),
      ResultCode: z.coerce.number().int(),
      ResultDesc: z.string().max(500),
      CallbackMetadata: z
        .object({
          Item: z.array(z.object({ Name: z.string(), Value: z.union([z.string(), z.number()]).optional() })),
        })
        .optional(),
    }),
  }),
});

const TOKEN = /^([0-9a-f-]{36})\.([0-9a-f-]{36})\.([\w-]{20,})$/i;
const ACK = { ResultCode: 0, ResultDesc: "Accepted" };

export type CallbackOutcome = "completed" | "failed" | "duplicate" | "rejected";

@Injectable()
export class MpesaCallbackService {
  constructor(
    private readonly db: Database,
    private readonly audit: AuditService,
    private readonly sales: SalesService,
  ) {}

  /**
   * Daraja callbacks are unsigned, so each payment gets its own unguessable
   * callback URL, and the callback must also match the checkout request id and
   * the exact amount asked for. Repeated callbacks are acknowledged and ignored.
   */
  async handle(token: string, raw: unknown): Promise<CallbackOutcome> {
    const m = TOKEN.exec(token);
    if (!m) throw new NotFoundException();
    const [, businessId, paymentId, secret] = m as unknown as [string, string, string, string];
    const parsed = callbackSchema.safeParse(raw);

    return this.db.withTenant(businessId, async (tx) => {
      const [payment] = await tx.select().from(mpesaPayments).where(eq(mpesaPayments.id, paymentId)).for("update");
      if (!payment || !safeEqualHex(payment.callbackSecretHash, sha256(secret))) throw new NotFoundException();

      if (!parsed.success) {
        logger.warn({ paymentId, issues: parsed.error.issues }, "malformed M-Pesa callback");
        return "rejected";
      }
      const cb = parsed.data.Body.stkCallback;
      if (payment.checkoutRequestId && cb.CheckoutRequestID !== payment.checkoutRequestId) {
        await this.audit.record(tx, {
          businessId,
          action: "mpesa.callback_mismatch",
          entity: "mpesa_payment",
          entityId: paymentId,
          details: { checkoutRequestId: cb.CheckoutRequestID },
        });
        return "rejected";
      }
      if (payment.status === "completed" || payment.status === "failed") return "duplicate";

      const meta = new Map((cb.CallbackMetadata?.Item ?? []).map((i) => [i.Name, i.Value]));
      const paidAmount = Number(meta.get("Amount"));
      const receipt = meta.get("MpesaReceiptNumber");
      const succeeded = cb.ResultCode === 0 && paidAmount === payment.amountKes && typeof receipt === "string";

      if (succeeded) {
        await tx
          .update(mpesaPayments)
          .set({ status: "completed", receiptNumber: receipt, resultCode: 0, resultDesc: cb.ResultDesc, completedAt: new Date() })
          .where(eq(mpesaPayments.id, paymentId));
        await tx.update(sales).set({ status: "paid", paidAt: new Date() }).where(eq(sales.id, payment.saleId));
      } else {
        const reason =
          cb.ResultCode === 0 ? `Amount mismatch: asked ${payment.amountKes}, callback said ${paidAmount}` : cb.ResultDesc;
        await tx
          .update(mpesaPayments)
          .set({ status: "failed", resultCode: cb.ResultCode, resultDesc: reason, completedAt: new Date() })
          .where(eq(mpesaPayments.id, paymentId));
        await this.sales.releaseSale(tx, businessId, payment.saleId, "failed");
      }
      await this.audit.record(tx, {
        businessId,
        action: succeeded ? "mpesa.payment_completed" : "mpesa.payment_failed",
        entity: "sale",
        entityId: payment.saleId,
        details: { receipt: succeeded ? receipt : undefined, resultCode: cb.ResultCode, amountKes: paidAmount || undefined },
      });
      return succeeded ? "completed" : "failed";
    });
  }
}

@Controller("v1/mpesa")
@Public()
@SkipThrottle()
export class MpesaCallbackController {
  constructor(
    private readonly callbacks: MpesaCallbackService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  @Post("callback/:token")
  @HttpCode(200)
  async callback(@Param("token") token: string, @Body() body: unknown, @Req() req: Request) {
    const allowed = this.config.mpesaAllowedIps;
    if (allowed.length && !allowed.includes(req.ip ?? "")) throw new ForbiddenException();
    await this.callbacks.handle(token, body);
    return ACK;
  }
}
