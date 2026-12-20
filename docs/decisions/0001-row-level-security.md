# 0001: Row-level security for multi-tenancy

**Status:** accepted

## Context

Many shops share one database. The usual approach, adding `WHERE business_id = ?` to every query, fails silently: one missed filter in one new endpoint exposes every shop's sales.

## Options

1. **A filter in application code.** Simple, but nothing catches mistakes.
2. **A schema or database per shop.** Strong isolation, but migrations, pooling and reporting get much harder as shops are added.
3. **PostgreSQL row-level security** with the tenant set per transaction.

## Decision

Option 3. The API connects as `duka_app`, which owns no tables and so cannot bypass the policies. Each request opens a transaction with `set_config('app.business_id', …, true)`. Services also filter by `business_id` explicitly, as a second layer and to help the query planner.

## Consequences

- A forgotten filter returns nothing instead of leaking data. This is tested in `tenancy.test.ts`.
- Every database call needs a transaction. The `Database` class makes that the only way in.
- Sign-in needs a narrow exception (`app.auth_email`) because the business is not known yet.
- Cross-shop reporting for the platform operator must use a separate, audited role.
