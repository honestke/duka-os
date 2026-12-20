# Architecture

## Components

| Component | Tech | Responsibility |
|---|---|---|
| `apps/web` | Next.js 16, React 19 | Screens for the till, products, sales, staff and the day's report. Holds the session in httpOnly cookies and calls the API from the server. |
| `apps/api` | NestJS 12, Drizzle ORM, zod | Business rules, authentication, roles, M-Pesa, audit. Stateless, so it scales horizontally. |
| PostgreSQL 17 | | Storage, constraints, row-level security, the append-only audit log. |
| Safaricom Daraja | | STK push and payment callbacks. |

## Request flow: an M-Pesa sale

1. The cashier taps **Send M-Pesa request**. A server action calls `POST /v1/sales` with the cashier's access token.
2. One database transaction locks the products, checks stock, records the sale as `pending_payment`, reduces stock, and creates an `mpesa_payments` row with a hashed random callback secret.
3. After the transaction commits, the API sends the STK push. The callback URL contains `business id . payment id . secret`. If Daraja refuses, a second transaction cancels the sale and puts the stock back.
4. The customer enters their PIN. Safaricom calls the callback URL. The API scopes to the business from the URL, checks the secret, the checkout request id and the amount, then marks the sale paid, or failed with the stock returned.
5. The till polls the sale every 3 seconds and shows the result.

The STK push is deliberately outside the stock transaction, so a slow network never holds row locks.

## Tenant isolation

```sql
CREATE POLICY tenant_isolation ON products
  USING (business_id = current_business_id())
  WITH CHECK (business_id = current_business_id());
```

`Database.withTenant(businessId, fn)` opens a transaction, runs `set_config('app.business_id', $1, true)` (scoped to that transaction only, so it cannot leak to the next user of a pooled connection) and passes the transaction to `fn`. There is no other way to reach the database from the services.

Sign-in is the one place where the business is not yet known. There, `withAuthEmail` declares the e-mail being signed in, which the `users` policy allows to be read, and switches to the user's business before any write.

## Data model

```
businesses 1─* users 1─* refresh_tokens
businesses 1─* products
businesses 1─* sales 1─* sale_lines *─1 products
                 sales 1─0..1 mpesa_payments
businesses 1─* audit_log
```

Money is stored in integer cents. M-Pesa amounts are whole shillings, rounded up from the sale total.

## Decisions

- [0001: Row-level security for multi-tenancy](decisions/0001-row-level-security.md)
- [0002: Tokens on the server, not in the browser](decisions/0002-server-held-tokens.md)
- [0003: PGlite for tests and local development](decisions/0003-pglite-for-tests.md)
