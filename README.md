# NetBounce Control Center

Centralised Website Access Control System enabling **Process Analyst** and **Man Patel** to independently switch registered company applications (hosted on **Vercel** and **AWS**) **ON** or **OFF** while preserving original public URLs.

## Monorepo Layout

- `packages/shared/` — Domain types, Zod validation schemas, URL normalization, HMAC-SHA256 & Ed25519 cryptographic utilities.
- `supabase/migrations/` — PostgreSQL DDL (`admin_users`, `software_registry`, `control_operations`, `software_activity_logs`, `software_health_checks`, `control_settings`), append-only audit log triggers, and RLS policies.
- `apps/api/` — Independent Node.js + TypeScript Control Backend (RBAC + AAL2 MFA verification, idempotent two-phase ON/OFF orchestration, origin anti-bypass verification, health monitoring).
- `apps/gateway-worker/` — Cloudflare Worker + SQLite-backed Durable Objects (per-hostname real-time request control, generic `503` unavailable responses, HMAC internal admin API, out-of-band Ed25519 break-glass recovery).
- `apps/web/` — React + TypeScript + Tailwind CSS administrative dashboard.
- `tools/emergency-cli/` — Out-of-band break-glass recovery CLI (`keygen`, `toggle`, `status`).

## Local Setup

1. Install dependencies from root:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` inside `apps/api/` and `apps/web/`, and configure `apps/gateway-worker/.dev.vars`.
3. Apply SQL migrations in `supabase/migrations/` to your Supabase PostgreSQL project.
4. Run typecheck and tests:
   ```bash
   npm run typecheck
   npm test
   ```
5. Start services locally:
   ```bash
   npm run dev:api
   npm run dev:web
   npm run dev:worker
   ```
