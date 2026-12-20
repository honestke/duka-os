# Duka OS

Point of sale, stock control and M-Pesa payments for Kenyan shops: hardware stores, pharmacies, mini-marts and wholesalers. One deployment serves many shops, and each shop's data is walled off from every other shop by the database itself.

![CI](https://github.com/honestke/duka-os/actions/workflows/ci.yml/badge.svg)

## What it does

- **Till:** tap products to build a sale, then take cash or send an M-Pesa STK push to the customer's phone. The till waits for the payment and shows the result.
- **Stock:** every sale reduces stock in the same transaction that records it, so two tills can never sell the last item twice. Deliveries, damages and count corrections are logged with a reason.
- **M-Pesa (Daraja):** STK push with a unique, unguessable callback URL per payment. A sale is marked paid only when Safaricom confirms the exact amount. Failed or cancelled payments put the stock back automatically.
- **Today:** takings split by cash and M-Pesa, best sellers and products running low, in Nairobi time.
- **Staff and roles:** owner, manager and cashier, each with its own permissions.
- **Audit log:** an append-only record of sign-ins, price changes, stock adjustments, sales, voids and payments. Nobody, the database owner included, can edit or delete it.

## Architecture

```
apps/
  api/    NestJS + Drizzle ORM on PostgreSQL 17   →  REST API, port 4000
  web/    Next.js 16 (App Router, server actions) →  web app, port 3000
deploy/   Postgres bootstrap for docker compose
docs/     architecture, threat model, decisions
```

```
Browser ──▶ Next.js (server) ──▶ NestJS API ──▶ PostgreSQL (row-level security)
              httpOnly cookies      JWT + roles        tenant per transaction
                                        │
                                        └──▶ Safaricom Daraja (STK push) ──▶ callback
```

- The browser never holds a token. The Next.js server keeps the access and refresh tokens in httpOnly cookies and calls the API for the user.
- Every API query runs in a transaction scoped to one business with `set_config('app.business_id', …)`, and Postgres row-level security does the filtering. A forgotten `WHERE` clause cannot leak another shop's data. See [docs/architecture.md](docs/architecture.md).

## Security

Security is part of the design, not an add-on. The summary is in [SECURITY.md](SECURITY.md), and the full threat model with each control and its test is in [docs/threat-model.md](docs/threat-model.md).

## Run it

### Everything with Docker

```sh
cp .env.example .env      # then set JWT_SECRET, POSTGRES_PASSWORD and DUKA_API_PASSWORD
docker compose up --build
```

Open http://localhost:3000 and create a shop.

### For development (Node 22+)

```sh
npm run install:all
cp .env.example apps/api/.env     # set JWT_SECRET; leave DATABASE_URL empty for an in-memory database
npm run dev:api                    # http://localhost:4000
API_URL=http://localhost:4000 npm run dev:web    # http://localhost:3000
```

With `DATABASE_URL` empty the API runs on PGlite, a real Postgres compiled to WebAssembly, in memory. Nothing else needs to be installed, and data is lost on restart.

### M-Pesa

Create a sandbox app at [developer.safaricom.co.ke](https://developer.safaricom.co.ke), then set the `MPESA_*` values in `.env`. `MPESA_CALLBACK_BASE_URL` must be a public https address that Safaricom can reach, such as a tunnel in development. Without these values the till takes cash only.

## Tests

```sh
npm test                 # API: 67 tests on in-memory Postgres
npm run lint             # Biome lint and format check
```

The tests start the real HTTP app and cover sign-in and lockout, token rotation and theft detection, tenant isolation at the API and database level, roles, stock races, M-Pesa success, failure, forgery, replay and amount mismatch, and reports.

To run the same suite against a real Postgres server, as CI does:

```sh
TEST_DATABASE_URL=postgres://user:pass@localhost:5432/duka_test npm test --prefix apps/api
```

**CI** (GitHub Actions) runs lint, type-checks, both test modes, a production build of each app, `npm audit`, the Docker image builds, and a full `docker compose` start-up. Dependabot keeps dependencies current.

## API

All routes are under `/v1` and need `Authorization: Bearer <access token>` unless marked public.

| Method | Path | Who | What |
|---|---|---|---|
| POST | `/auth/register` | public | Create a shop and its owner |
| POST | `/auth/login` | public | Sign in |
| POST | `/auth/refresh` | public | Swap a refresh token for a new pair |
| POST | `/auth/logout` | public | Revoke a session |
| GET/POST | `/users` | manager+ | List and add staff |
| GET | `/products` | anyone | List, `?search=` and `?lowStock=true` |
| POST/PATCH | `/products`, `/products/:id` | manager+ | Add and edit products |
| POST | `/products/:id/stock-adjustments` | manager+ | Deliveries and corrections |
| POST/GET | `/sales`, `/sales/:id` | anyone | Ring up and view sales |
| POST | `/sales/:id/void` | manager+ | Void a cash sale |
| POST | `/mpesa/callback/:token` | Safaricom | Payment result |
| GET | `/reports/daily?date=` | manager+ | Day summary |
| GET | `/audit` | owner | Audit log |

Money is stored as integer cents, and every price comes from the database, never from the request.

## Licence

Proprietary. All rights reserved.
