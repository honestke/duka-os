# 0003: PGlite for tests and local development

**Status:** accepted

## Context

The security of this system depends on PostgreSQL features: row-level security, roles, grants, triggers and `SELECT … FOR UPDATE`. Mocks or SQLite would not test any of them, and requiring Docker for every test run slows contributors down.

## Decision

Tests and the zero-config local mode use PGlite, the real PostgreSQL engine compiled to WebAssembly and running in-process. Migrations run as the superuser, then the session switches to `duka_app` so policies apply exactly as in production.

CI also runs the full suite against a real PostgreSQL 17 server (`TEST_DATABASE_URL`), to catch any difference between the two.

## Consequences

- `npm test` needs nothing installed beyond Node, and the 67 tests run in about 30 seconds.
- PGlite has a single connection, so true concurrency (two tills at once) is only exercised against real Postgres. The row locks are still taken in both.
