# Security

## Reporting a vulnerability

Please report security problems privately through GitHub's **Report a vulnerability** button on this repository, not in a public issue. You will get an acknowledgement within 3 working days and a fix or plan within 14 days for confirmed issues.

## Supported versions

Only the latest release on `main` receives security fixes.

## How Duka OS protects shop data

| Area | Control |
|---|---|
| **Tenant isolation** | PostgreSQL row-level security on every business table. The API connects as a role that is bound by the policies and owns nothing, and every query runs in a transaction scoped to one business. |
| **Passwords** | argon2id (19 MiB, 2 passes). Minimum 10 characters with letters and numbers. |
| **Brute force** | 5 failed sign-ins lock the account for 15 minutes. 10 auth requests a minute per IP, 300 requests a minute overall. Unknown e-mails take the same time and get the same answer as wrong passwords. |
| **Sessions** | 15-minute HS256 access tokens with issuer, audience and algorithm pinned. 30-day refresh tokens stored as SHA-256 hashes and rotated on every use. Replaying a used refresh token revokes the whole session family. |
| **Browser** | Tokens are kept in httpOnly, SameSite=Lax, Secure cookies by the web server, never in page scripts. Strict CSP, HSTS, `frame-ancestors 'none'`, no `X-Powered-By`. |
| **Authorisation** | A global guard denies by default. Roles are ranked owner > manager > cashier, and managers cannot create managers. |
| **Input** | Every body, query and path parameter is validated with zod or Nest pipes. 100 kB body limit. Search input escapes SQL `LIKE` wildcards. Prices always come from the database. |
| **Payments** | Each M-Pesa payment has its own random callback secret, stored hashed and compared in constant time. The callback must match the checkout request and the exact amount. Duplicates are ignored. An optional allow-list limits callbacks to Safaricom's IPs. |
| **Integrity** | Money is integer cents with `CHECK` constraints. Sales are never deleted, only voided, and the app role has no `DELETE` right on them. The audit log is append-only by trigger. |
| **Errors and logs** | Unexpected errors return a generic message with a request id. Logs are structured JSON with authorisation headers, cookies and passwords redacted. |
| **Supply chain** | Lockfiles committed, `npm audit` in CI, Dependabot for npm, Docker and Actions. Containers run as a non-root user, the API filesystem is read-only, and `no-new-privileges` is set. |

The full threat model, with the test that proves each control, is in [docs/threat-model.md](docs/threat-model.md).

## Operator checklist

- Set a random `JWT_SECRET` of at least 32 characters, and different database passwords for the owner and API roles.
- Serve both apps over HTTPS only. Set `TRUST_PROXY=true` only behind your own reverse proxy.
- Set `MPESA_ALLOWED_IPS` to Safaricom's published callback addresses in production.
- Back up the database daily and test a restore.
