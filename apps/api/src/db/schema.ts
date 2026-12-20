// Drizzle table definitions. These mirror migrations/*.sql, which is the
// source of truth: constraints, row-level security and grants live there.

import { bigserial, boolean, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export type Role = "owner" | "manager" | "cashier";
export type PaymentMethod = "cash" | "mpesa";
export type SaleStatus = "pending_payment" | "paid" | "failed" | "voided";
export type MpesaStatus = "initiating" | "pending" | "completed" | "failed";

export const businesses = pgTable("businesses", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  businessId: uuid("business_id").notNull(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").$type<Role>().notNull(),
  active: boolean("active").notNull().default(true),
  failedLogins: integer("failed_logins").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  createdAt: createdAt(),
});

export const refreshTokens = pgTable("refresh_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  businessId: uuid("business_id").notNull(),
  userId: uuid("user_id").notNull(),
  familyId: uuid("family_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const products = pgTable("products", {
  id: uuid("id").primaryKey().defaultRandom(),
  businessId: uuid("business_id").notNull(),
  sku: text("sku").notNull(),
  name: text("name").notNull(),
  priceCents: integer("price_cents").notNull(),
  stock: integer("stock").notNull().default(0),
  lowStockAt: integer("low_stock_at").notNull().default(5),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const sales = pgTable("sales", {
  id: uuid("id").primaryKey().defaultRandom(),
  businessId: uuid("business_id").notNull(),
  cashierId: uuid("cashier_id").notNull(),
  totalCents: integer("total_cents").notNull(),
  paymentMethod: text("payment_method").$type<PaymentMethod>().notNull(),
  status: text("status").$type<SaleStatus>().notNull(),
  customerPhone: text("customer_phone"),
  createdAt: createdAt(),
  paidAt: timestamp("paid_at", { withTimezone: true }),
});

export const saleLines = pgTable("sale_lines", {
  id: uuid("id").primaryKey().defaultRandom(),
  businessId: uuid("business_id").notNull(),
  saleId: uuid("sale_id").notNull(),
  productId: uuid("product_id").notNull(),
  quantity: integer("quantity").notNull(),
  unitPriceCents: integer("unit_price_cents").notNull(),
  lineTotalCents: integer("line_total_cents").notNull(),
});

export const mpesaPayments = pgTable("mpesa_payments", {
  id: uuid("id").primaryKey(),
  businessId: uuid("business_id").notNull(),
  saleId: uuid("sale_id").notNull(),
  phone: text("phone").notNull(),
  amountKes: integer("amount_kes").notNull(),
  callbackSecretHash: text("callback_secret_hash").notNull(),
  checkoutRequestId: text("checkout_request_id"),
  merchantRequestId: text("merchant_request_id"),
  status: text("status").$type<MpesaStatus>().notNull(),
  receiptNumber: text("receipt_number"),
  resultCode: integer("result_code"),
  resultDesc: text("result_desc"),
  createdAt: createdAt(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
});

export const auditLog = pgTable("audit_log", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  businessId: uuid("business_id").notNull(),
  actorUserId: uuid("actor_user_id"),
  action: text("action").notNull(),
  entity: text("entity").notNull(),
  entityId: text("entity_id"),
  details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
  ip: text("ip"),
  createdAt: createdAt(),
});

export const schema = {
  businesses,
  users,
  refreshTokens,
  products,
  sales,
  saleLines,
  mpesaPayments,
  auditLog,
};
