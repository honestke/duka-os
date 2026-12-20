# Threat model

Method: STRIDE per trust boundary. Each threat lists its control and the test that checks it (`apps/api/test/…`).

## Assets

1. Each shop's sales, stock and customer phone numbers.
2. Money: M-Pesa payments and the cash totals staff are accountable for.
3. Staff accounts and sessions.
4. The audit trail, which settles disputes between owners and staff.

## Trust boundaries

```
[Browser] ─1─▶ [Next.js server] ─2─▶ [API] ─3─▶ [PostgreSQL]
                                      ▲
                                      └─4── [Safaricom Daraja callback]
```

## Threats and controls

| # | Threat | STRIDE | Control | Test |
|---|---|---|---|---|
| T1 | Shop B reads or edits shop A's data by guessing ids | Information disclosure, tampering | Row-level security scoped per transaction, explicit `business_id` filters, 404 for foreign ids | `tenancy.test.ts` |
| T2 | A developer forgets a tenant filter in a new query | Information disclosure | RLS returns nothing without a tenant, the app role cannot bypass it | `tenancy.test.ts` › "returns nothing for a query with no tenant filter" |
| T3 | Password guessing | Spoofing | argon2id, account lockout, per-IP rate limits | `auth.test.ts` › "locks the account…" |
| T4 | Account discovery through sign-in errors or timing | Information disclosure | Same message for every failure, dummy hash for unknown e-mails | `auth.test.ts` › "gives the same answer…" |
| T5 | A forged or modified JWT grants owner rights | Elevation of privilege | Signature, algorithm, issuer and audience checked, claims re-validated | `auth.test.ts` › "tampered", "another key" |
| T6 | A stolen refresh token is used long-term | Spoofing | Single-use rotation, reuse revokes the family, hashed at rest | `auth.test.ts` › "revoke the whole family…" |
| T7 | A cashier changes prices, adds staff or voids sales | Elevation of privilege | Deny-by-default guard with ranked roles | `sales.test.ts` › "roles" |
| T8 | A manager promotes someone to manager or owner | Elevation of privilege | Managers add cashiers only, no API creates owners | `sales.test.ts` › "managers can add cashiers…", "nobody can create another owner" |
| T9 | A client sends its own (lower) price | Tampering | The request has no price field, so prices are read from the database | `sales.test.ts` › "use the database price…" |
| T10 | Two tills sell the last item | Tampering | `SELECT … FOR UPDATE` in a consistent order, `CHECK (stock >= 0)` | `sales.test.ts` › "refuse to sell more than is in stock…" |
| T11 | A forged M-Pesa callback marks an unpaid sale as paid | Spoofing | Per-payment secret in the URL (hashed, constant-time compare), checkout id match, exact amount match, optional IP allow-list | `mpesa.test.ts` › "forged callback", "different checkout", "amount does not match", "allow-list" |
| T12 | Replayed callbacks flip a sale's status | Tampering | Payments in a final state ignore later callbacks | `mpesa.test.ts` › "ignores repeated callbacks" |
| T13 | M-Pesa outage leaves stock stuck as reserved | Denial of service | A failed STK push cancels the sale and returns stock | `mpesa.test.ts` › "cannot be reached" |
| T14 | Staff erase evidence of a void or price change | Repudiation | Append-only audit log (trigger), no `DELETE` grant on sales | `tenancy.test.ts` › "refuses to change or delete audit history", "does not let the app role delete sales" |
| T15 | XSS steals tokens | Information disclosure | Tokens only in httpOnly cookies, strict CSP, React escaping | build-time config (`apps/web/next.config.ts`) |
| T16 | CSRF on server actions | Tampering | Next.js checks the Origin header on server actions, SameSite=Lax cookies | framework behaviour |
| T17 | Large or malformed bodies exhaust the server | Denial of service | 100 kB body limit, zod validation, rate limits | `auth.test.ts` › "rejects weak passwords" (validation path) |
| T18 | Stack traces or SQL leak in errors | Information disclosure | Global error filter returns a generic message and request id | `common/http.ts` |
| T19 | Secrets leak through logs | Information disclosure | pino redaction of authorisation, cookies, passwords and tokens | `common/logger.ts` |
| T20 | Misconfiguration in production | Several | Config validated at start-up: https callback and a database required in production, 32+ character JWT secret | `units.test.ts` › "configuration" |

## Known gaps and next steps

- **Two-factor sign-in for owners** (TOTP) is not built yet.
- **M-Pesa reconciliation:** a scheduled job should query Daraja's transaction status for payments still pending after 2 minutes, for the rare case where Safaricom's callback never arrives.
- **Refunds** for M-Pesa sales are done in the M-Pesa portal, not in the app.
- **Rate limits** are kept in memory per API instance. With several instances behind a load balancer, move them to Redis.
- The CSP allows `'unsafe-inline'` scripts because Next.js needs it without per-request nonces. Moving to nonces would tighten it.
