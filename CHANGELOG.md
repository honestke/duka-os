# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-20

### Added

- Multi-tenant API with PostgreSQL row-level security.
- Shop registration, sign-in with lockout, rotating refresh tokens with reuse detection.
- Owner, manager and cashier roles, and staff management.
- Products, stock adjustments with reasons, low-stock warnings.
- Cash and M-Pesa (Daraja STK push) sales, with stock held until payment and returned on failure.
- Daily report in Nairobi time.
- Append-only audit log.
- Web app: till, today's summary, products, sales and staff.
- Docker images, docker compose stack, CI and Dependabot.
