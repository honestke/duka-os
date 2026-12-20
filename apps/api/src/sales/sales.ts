import {
  BadGatewayException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { and, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AuditService } from "../audit/audit.service.js";
import { randomSecret, sha256 } from "../auth/crypto.js";
import { Auth, ClientIp, Roles, ZodPipe, type AuthContext } from "../common/http.js";
import { CONFIG, type Config } from "../config.js";
import { Database, type Tx } from "../db/database.js";
import { mpesaPayments, products, saleLines, sales } from "../db/schema.js";
import { PAYMENT_GATEWAY, normaliseKenyanPhone, type PaymentGateway } from "../mpesa/daraja.js";
import { nairobiDayRange } from "../reports/reports.js";

export const createSaleSchema = z
  .object({
    items: z
      .array(z.object({ productId: z.string().uuid(), quantity: z.number().int().positive().max(10_000) }))
      .min(1)
      .max(100),
    paymentMethod: z.enum(["cash", "mpesa"]),
    customerPhone: z.string().trim().max(20).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.paymentMethod === "mpesa" && !(v.customerPhone && normaliseKenyanPhone(v.customerPhone))) {
      ctx.addIssue({ code: "custom", path: ["customerPhone"], message: "a valid Kenyan phone number is required for M-Pesa" });
    }
  });
export const listSalesSchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

type CreateSale = z.infer<typeof createSaleSchema>;

@Injectable()
export class SalesService {
  constructor(
    private readonly db: Database,
    private readonly audit: AuditService,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway | null,
  ) {}

  /**
   * Records a sale. Prices come from the database, never from the request, and
   * stock is locked and reduced in the same transaction, so two tills cannot
   * sell the last item twice. An M-Pesa sale holds its stock until the
   * customer pays or the payment fails.
   */
  async create(auth: AuthContext, input: CreateSale, ip?: string) {
    if (input.paymentMethod === "mpesa" && (!this.gateway || !this.config.MPESA_CALLBACK_BASE_URL)) {
      throw new ServiceUnavailableException("M-Pesa is not set up for this shop");
    }

    const quantities = new Map<string, number>();
    for (const item of input.items) {
      quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity);
    }
    const phone = input.customerPhone ? normaliseKenyanPhone(input.customerPhone) : null;
    const paymentId = randomUUID();
    const callbackSecret = randomSecret();

    const sale = await this.db.withTenant(auth.businessId, async (tx) => {
      const ids = [...quantities.keys()];
      const rows = await tx
        .select()
        .from(products)
        .where(and(inArray(products.id, ids), eq(products.active, true)))
        .orderBy(products.id) // consistent lock order prevents deadlocks between tills
        .for("update");
      if (rows.length !== ids.length) throw new NotFoundException("One or more products were not found");

      const lines = rows.map((p) => {
        const quantity = quantities.get(p.id)!;
        if (p.stock < quantity) {
          throw new UnprocessableEntityException(`Only ${p.stock} of ${p.name} in stock`);
        }
        return { product: p, quantity, lineTotal: p.priceCents * quantity };
      });
      const total = lines.reduce((sum, l) => sum + l.lineTotal, 0);
      const status = input.paymentMethod === "cash" ? "paid" : "pending_payment";

      const [sale] = await tx
        .insert(sales)
        .values({
          businessId: auth.businessId,
          cashierId: auth.userId,
          totalCents: total,
          paymentMethod: input.paymentMethod,
          status,
          customerPhone: phone,
          paidAt: status === "paid" ? new Date() : null,
        })
        .returning();

      for (const l of lines) {
        await tx.insert(saleLines).values({
          businessId: auth.businessId,
          saleId: sale!.id,
          productId: l.product.id,
          quantity: l.quantity,
          unitPriceCents: l.product.priceCents,
          lineTotalCents: l.lineTotal,
        });
        await tx
          .update(products)
          .set({ stock: sql`${products.stock} - ${l.quantity}`, updatedAt: new Date() })
          .where(eq(products.id, l.product.id));
      }

      if (input.paymentMethod === "mpesa") {
        await tx.insert(mpesaPayments).values({
          id: paymentId,
          businessId: auth.businessId,
          saleId: sale!.id,
          phone: phone!,
          amountKes: Math.ceil(total / 100),
          callbackSecretHash: sha256(callbackSecret),
          status: "initiating",
        });
      }

      await this.audit.record(tx, {
        businessId: auth.businessId,
        actorUserId: auth.userId,
        action: "sale.created",
        entity: "sale",
        entityId: sale!.id,
        details: { totalCents: total, paymentMethod: input.paymentMethod, lines: lines.length },
        ip,
      });
      return sale!;
    });

    if (input.paymentMethod === "cash") return this.get(auth, sale.id);

    // Ask the customer's phone for payment outside the transaction: a slow
    // network must not hold stock locks.
    const callbackUrl = `${this.config.MPESA_CALLBACK_BASE_URL!.replace(/\/$/, "")}/v1/mpesa/callback/${auth.businessId}.${paymentId}.${callbackSecret}`;
    try {
      const result = await this.gateway!.stkPush({
        phone: phone!,
        amountKes: Math.ceil(sale.totalCents / 100),
        accountReference: `DUKA${sale.id.slice(0, 8)}`,
        description: "Duka purchase",
        callbackUrl,
      });
      await this.db.withTenant(auth.businessId, (tx) =>
        tx
          .update(mpesaPayments)
          .set({ status: "pending", checkoutRequestId: result.checkoutRequestId, merchantRequestId: result.merchantRequestId })
          .where(eq(mpesaPayments.id, paymentId)),
      );
    } catch (err) {
      await this.db.withTenant(auth.businessId, async (tx) => {
        await tx
          .update(mpesaPayments)
          .set({ status: "failed", resultDesc: "Could not reach M-Pesa", completedAt: new Date() })
          .where(eq(mpesaPayments.id, paymentId));
        await this.releaseSale(tx, auth.businessId, sale.id, "failed");
      });
      throw new BadGatewayException("M-Pesa did not accept the payment request. The sale was cancelled; try again.", {
        cause: err,
      });
    }
    return this.get(auth, sale.id);
  }

  /** Puts the stock back and closes the sale as failed or voided. */
  async releaseSale(tx: Tx, businessId: string, saleId: string, status: "failed" | "voided") {
    const lines = await tx.select().from(saleLines).where(eq(saleLines.saleId, saleId));
    for (const l of lines) {
      await tx
        .update(products)
        .set({ stock: sql`${products.stock} + ${l.quantity}`, updatedAt: new Date() })
        .where(eq(products.id, l.productId));
    }
    await tx
      .update(sales)
      .set({ status })
      .where(and(eq(sales.id, saleId), eq(sales.businessId, businessId)));
  }

  async get(auth: AuthContext, id: string) {
    return this.db.withTenant(auth.businessId, async (tx) => {
      const [sale] = await tx.select().from(sales).where(eq(sales.id, id));
      if (!sale) throw new NotFoundException("Sale not found");
      const lines = await tx
        .select({
          productId: saleLines.productId,
          name: products.name,
          sku: products.sku,
          quantity: saleLines.quantity,
          unitPriceCents: saleLines.unitPriceCents,
          lineTotalCents: saleLines.lineTotalCents,
        })
        .from(saleLines)
        .innerJoin(products, eq(products.id, saleLines.productId))
        .where(eq(saleLines.saleId, id));
      const [payment] = await tx
        .select({
          status: mpesaPayments.status,
          receiptNumber: mpesaPayments.receiptNumber,
          resultDesc: mpesaPayments.resultDesc,
        })
        .from(mpesaPayments)
        .where(eq(mpesaPayments.saleId, id));
      return { ...sale, lines, mpesa: payment ?? null };
    });
  }

  list(auth: AuthContext, date?: string) {
    const { start, end } = nairobiDayRange(date);
    return this.db.withTenant(auth.businessId, (tx) =>
      tx
        .select()
        .from(sales)
        .where(and(eq(sales.businessId, auth.businessId), gte(sales.createdAt, start), lt(sales.createdAt, end)))
        .orderBy(desc(sales.createdAt))
        .limit(500),
    );
  }

  /** Cancels a paid cash sale and returns its stock. M-Pesa refunds are done in M-Pesa itself. */
  void(auth: AuthContext, id: string, reason: string, ip?: string) {
    return this.db.withTenant(auth.businessId, async (tx) => {
      const [sale] = await tx.select().from(sales).where(eq(sales.id, id)).for("update");
      if (!sale) throw new NotFoundException("Sale not found");
      if (sale.status !== "paid" || sale.paymentMethod !== "cash") {
        throw new ConflictException("Only paid cash sales can be voided");
      }
      await this.releaseSale(tx, auth.businessId, id, "voided");
      await this.audit.record(tx, {
        businessId: auth.businessId,
        actorUserId: auth.userId,
        action: "sale.voided",
        entity: "sale",
        entityId: id,
        details: { reason, totalCents: sale.totalCents },
        ip,
      });
      return { id, status: "voided" as const };
    });
  }
}

const voidSchema = z.object({ reason: z.string().trim().min(3).max(200) });

@Controller("v1/sales")
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Post()
  create(@Auth() auth: AuthContext, @Body(new ZodPipe(createSaleSchema)) body: CreateSale, @ClientIp() ip?: string) {
    return this.sales.create(auth, body, ip);
  }

  @Get()
  list(@Auth() auth: AuthContext, @Query(new ZodPipe(listSalesSchema)) q: { date?: string }) {
    return this.sales.list(auth, q.date);
  }

  @Get(":id")
  get(@Auth() auth: AuthContext, @Param("id", new ParseUUIDPipe()) id: string) {
    return this.sales.get(auth, id);
  }

  @Post(":id/void")
  @Roles("manager")
  void(
    @Auth() auth: AuthContext,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(new ZodPipe(voidSchema)) body: { reason: string },
    @ClientIp() ip?: string,
  ) {
    return this.sales.void(auth, id, body.reason, ip);
  }
}
