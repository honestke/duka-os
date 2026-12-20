import { Controller, Get, Injectable, Query } from "@nestjs/common";
import { and, desc, eq, gte, lt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { AuditService } from "../audit/audit.service.js";
import { Auth, Roles, ZodPipe, type AuthContext } from "../common/http.js";
import { Database } from "../db/database.js";
import { products, saleLines, sales } from "../db/schema.js";

const EAT_OFFSET_MS = 3 * 3_600_000;

/** Today's date in Nairobi as YYYY-MM-DD. */
export function nairobiToday(now = new Date()): string {
  return new Date(now.getTime() + EAT_OFFSET_MS).toISOString().slice(0, 10);
}

/** Start (inclusive) and end (exclusive) of a calendar day in Nairobi. */
export function nairobiDayRange(date = nairobiToday()): { start: Date; end: Date } {
  const start = new Date(`${date}T00:00:00+03:00`);
  if (Number.isNaN(start.getTime())) throw new RangeError(`Invalid date ${date}`);
  return { start, end: new Date(start.getTime() + 86_400_000) };
}

const dailySchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

@Injectable()
export class ReportsService {
  constructor(private readonly db: Database) {}

  daily(auth: AuthContext, date = nairobiToday()) {
    const { start, end } = nairobiDayRange(date);
    const inDay = and(
      eq(sales.businessId, auth.businessId),
      eq(sales.status, "paid"),
      gte(sales.paidAt, start),
      lt(sales.paidAt, end),
    );

    return this.db.withTenant(auth.businessId, async (tx) => {
      const byMethod = await tx
        .select({
          method: sales.paymentMethod,
          count: sql<number>`count(*)::int`,
          totalCents: sql<number>`coalesce(sum(${sales.totalCents}), 0)::int`,
        })
        .from(sales)
        .where(inDay)
        .groupBy(sales.paymentMethod);

      const topProducts = await tx
        .select({
          productId: saleLines.productId,
          name: products.name,
          quantity: sql<number>`sum(${saleLines.quantity})::int`,
          revenueCents: sql<number>`sum(${saleLines.lineTotalCents})::int`,
        })
        .from(saleLines)
        .innerJoin(sales, eq(sales.id, saleLines.saleId))
        .innerJoin(products, eq(products.id, saleLines.productId))
        .where(inDay)
        .groupBy(saleLines.productId, products.name)
        .orderBy(desc(sql`sum(${saleLines.lineTotalCents})`))
        .limit(5);

      const lowStock = await tx
        .select({
          id: products.id,
          name: products.name,
          sku: products.sku,
          stock: products.stock,
          lowStockAt: products.lowStockAt,
        })
        .from(products)
        .where(and(eq(products.businessId, auth.businessId), eq(products.active, true), lte(products.stock, products.lowStockAt)))
        .orderBy(products.stock)
        .limit(20);

      const totals = byMethod.reduce((acc, r) => ({ count: acc.count + r.count, totalCents: acc.totalCents + r.totalCents }), {
        count: 0,
        totalCents: 0,
      });
      return { date, ...totals, byMethod, topProducts, lowStock };
    });
  }
}

@Controller("v1")
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly audit: AuditService,
  ) {}

  @Get("reports/daily")
  @Roles("manager")
  daily(@Auth() auth: AuthContext, @Query(new ZodPipe(dailySchema)) q: { date?: string }) {
    return this.reports.daily(auth, q.date);
  }

  @Get("audit")
  @Roles("owner")
  auditLog(@Auth() auth: AuthContext) {
    return this.audit.list(auth.businessId);
  }
}
