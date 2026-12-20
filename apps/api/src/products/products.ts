import {
  Body,
  ConflictException,
  Controller,
  Get,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UnprocessableEntityException,
} from "@nestjs/common";
import { and, asc, eq, ilike, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { AuditService } from "../audit/audit.service.js";
import { isUniqueViolation } from "../auth/auth.service.js";
import { Auth, ClientIp, Roles, ZodPipe, type AuthContext } from "../common/http.js";
import { Database } from "../db/database.js";
import { products } from "../db/schema.js";

const cents = z.number().int().positive().max(100_000_000);

export const createProductSchema = z.object({
  sku: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[\w.-]+$/, "letters, numbers, dot, dash or underscore"),
  name: z.string().trim().min(1).max(120),
  priceCents: cents,
  stock: z.number().int().min(0).max(1_000_000).default(0),
  lowStockAt: z.number().int().min(0).max(1_000_000).default(5),
});
export const updateProductSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    priceCents: cents,
    lowStockAt: z.number().int().min(0).max(1_000_000),
    active: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "nothing to update");
export const stockAdjustmentSchema = z.object({
  delta: z
    .number()
    .int()
    .min(-1_000_000)
    .max(1_000_000)
    .refine((n) => n !== 0, "must not be zero"),
  reason: z.enum(["delivery", "count_correction", "damaged", "returned", "other"]),
  note: z.string().trim().max(200).optional(),
});
export const listProductsSchema = z.object({
  search: z.string().trim().max(60).optional(),
  lowStock: z.enum(["true", "false"]).optional(),
});

type CreateProduct = z.infer<typeof createProductSchema>;
type UpdateProduct = z.infer<typeof updateProductSchema>;
type StockAdjustment = z.infer<typeof stockAdjustmentSchema>;
type ListProducts = z.infer<typeof listProductsSchema>;

@Injectable()
export class ProductsService {
  constructor(
    private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  list(auth: AuthContext, q: ListProducts) {
    return this.db.withTenant(auth.businessId, (tx) => {
      const conditions = [eq(products.businessId, auth.businessId), eq(products.active, true)];
      if (q.search) {
        const pattern = `%${q.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        conditions.push(or(ilike(products.name, pattern), ilike(products.sku, pattern))!);
      }
      if (q.lowStock === "true") conditions.push(lte(products.stock, products.lowStockAt));
      return tx
        .select()
        .from(products)
        .where(and(...conditions))
        .orderBy(asc(products.name))
        .limit(500);
    });
  }

  async create(auth: AuthContext, input: CreateProduct, ip?: string) {
    try {
      return await this.db.withTenant(auth.businessId, async (tx) => {
        const [product] = await tx
          .insert(products)
          .values({ ...input, businessId: auth.businessId })
          .returning();
        await this.audit.record(tx, {
          businessId: auth.businessId,
          actorUserId: auth.userId,
          action: "product.created",
          entity: "product",
          entityId: product!.id,
          details: { sku: input.sku, priceCents: input.priceCents, stock: input.stock },
          ip,
        });
        return product!;
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException(`SKU ${input.sku} is already in use`);
      throw err;
    }
  }

  update(auth: AuthContext, id: string, input: UpdateProduct, ip?: string) {
    return this.db.withTenant(auth.businessId, async (tx) => {
      const [before] = await tx.select().from(products).where(eq(products.id, id)).for("update");
      if (!before) throw new NotFoundException("Product not found");
      const [after] = await tx
        .update(products)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(products.id, id))
        .returning();
      const changes = Object.fromEntries(
        Object.keys(input).map((k) => [k, { from: before[k as keyof typeof before], to: after![k as keyof typeof after] }]),
      );
      await this.audit.record(tx, {
        businessId: auth.businessId,
        actorUserId: auth.userId,
        action: "product.updated",
        entity: "product",
        entityId: id,
        details: changes,
        ip,
      });
      return after!;
    });
  }

  adjustStock(auth: AuthContext, id: string, input: StockAdjustment, ip?: string) {
    return this.db.withTenant(auth.businessId, async (tx) => {
      const [before] = await tx.select().from(products).where(eq(products.id, id)).for("update");
      if (!before) throw new NotFoundException("Product not found");
      if (before.stock + input.delta < 0) {
        throw new UnprocessableEntityException(`Only ${before.stock} in stock`);
      }
      const [after] = await tx
        .update(products)
        .set({ stock: sql`${products.stock} + ${input.delta}`, updatedAt: new Date() })
        .where(eq(products.id, id))
        .returning();
      await this.audit.record(tx, {
        businessId: auth.businessId,
        actorUserId: auth.userId,
        action: "stock.adjusted",
        entity: "product",
        entityId: id,
        details: { delta: input.delta, reason: input.reason, note: input.note, from: before.stock, to: after!.stock },
        ip,
      });
      return after!;
    });
  }
}

@Controller("v1/products")
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  list(@Auth() auth: AuthContext, @Query(new ZodPipe(listProductsSchema)) q: ListProducts) {
    return this.products.list(auth, q);
  }

  @Post()
  @Roles("manager")
  create(@Auth() auth: AuthContext, @Body(new ZodPipe(createProductSchema)) body: CreateProduct, @ClientIp() ip?: string) {
    return this.products.create(auth, body, ip);
  }

  @Patch(":id")
  @Roles("manager")
  update(
    @Auth() auth: AuthContext,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(new ZodPipe(updateProductSchema)) body: UpdateProduct,
    @ClientIp() ip?: string,
  ) {
    return this.products.update(auth, id, body, ip);
  }

  @Post(":id/stock-adjustments")
  @Roles("manager")
  adjust(
    @Auth() auth: AuthContext,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(new ZodPipe(stockAdjustmentSchema)) body: StockAdjustment,
    @ClientIp() ip?: string,
  ) {
    return this.products.adjustStock(auth, id, body, ip);
  }
}
