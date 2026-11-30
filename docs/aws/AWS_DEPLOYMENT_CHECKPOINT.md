# Battle Arena — AWS Backend Deployment Checkpoint

**Last updated:** 2026-11-30 · **Next checkpoint:** CP-05 (pending — not started)

This file is the resume point for every agent session working on the AWS backend deployment.

## 1. Session protocol

1. Execute **one** checkpoint per session, then stop.
2. Read this file before starting any implementation.
3. Execute **only** the checkpoint the owner explicitly requested. If none is requested, do not start implementation.
4. Read only the source files relevant to the current checkpoint.
5. Do not repeat the audit or rediscover the decisions in §3. Open the audit only for the sections a checkpoint cites.
6. Follow the rules in each repository's `.cursor/rules/` and the workspace rule `.cursor/rules/aws-deployment-checkpoint.mdc`.
7. Before finishing, update the checkpoint (status, summary, tests, issues, next action), the table in §2 and the date above.
8. Keep entries concise but sufficient for a new session to resume.
9. Never write credentials or sensitive infrastructure identifiers here (this repository is public): no tokens, connection URLs, account IDs, ARNs, resource names or IDs, or parameter values.
10. Do not commit, push or deploy without the owner's explicit approval.

**Statuses:** `pending` · `in progress` · `blocked` · `completed`.

**Primary reference ("Audit"):** `BATTLE_ARENA_REDIS_ACL_AWS_READINESS_AUDIT.md`, stored **outside the repositories** at `../../../audits/` relative to this file (local `games/audits/`). It is not in git; if it is missing, ask the owner. `§n` below means a section of the Audit.

## 2. Status overview

| ID | Checkpoint | Status | Depends on |
|---|---|---|---|
| CP-00 | Technical audit | **completed** | — |
| CP-01 | PvP feature gate enforcement | **completed, merged** | CP-00 |
| CP-02 | Laravel Bref and serverless configuration | **completed, merged** (includes CP-01) | CP-01 |
| CP-03 | Laravel Redis, PostgreSQL and runtime secrets integration | **completed, merged** | CP-02 |
| CP-04 | Node.js Realtime Lambda production readiness | **completed** (not committed) | CP-00 |
| CP-05 | Production Redis ACLs and compatibility testing | pending | CP-03, CP-04 |
| CP-06 | Production artifact builds and validation | pending | CP-02, CP-03, CP-04 |
| CP-07 | AWS deployment and CI/CD | pending | CP-05, CP-06 |
| CP-08 | CloudFront API integration | pending | CP-07 |
| CP-09 | Production end-to-end validation | pending | CP-08 |

## 3. Established context and decisions

### Repositories

| Repository | Role | Baseline (`main`) |
|---|---|---|
| `battle-arena-api` | Laravel 13, authoritative for rules and battles | `de5db88` (CP-03 merged) |
| `battle-arena-realtime` | WebSocket transport only; no game logic | `fead45c` + local `feat/cp-04-realtime-lambda` (uncommitted) |
| `battle-arena-web` | React client; static hosting already deployed (S3 + CloudFront, manual GitHub Actions workflow, `docs/AWS_DEPLOYMENT.md`) | touched only for CP-08/09 |
| `battle-arena-mobile` | Expo client | not in scope |
| `battle-arena-infra` | **Docker Compose and documentation only** | `24b482b` (CP-03 merged) + local `feat/cp-04-realtime-lambda` (uncommitted) |

### Architecture (settled)

- Region `us-east-1`. Laravel on Lambda with Bref v3 behind API Gateway HTTP API; scheduler/artisan as a separate console function.
- Realtime: Node 22 Lambda behind API Gateway WebSocket API, using the existing adapter `src/lambda/`. Laravel invokes it asynchronously (`PVP_REALTIME_DRIVER=lambda`). No Redis Pub/Sub subscriber in production.
- Neon PostgreSQL 16 (Free): pooled connection for the app (`DB_OMIT_SEARCH_PATH=true`), direct connection for migrations only, separate app and migrator users.
- Upstash Redis (Free) over TLS (`rediss://`), one logical database (`REDIS_DB=0`, `REDIS_CACHE_DB=0`), Predis client, prefixes `REDIS_PREFIX=battle-arena:laravel:` and `CACHE_PREFIX=cache:` (Audit §4).
- Secrets in Parameter Store (`SecureString`), loaded at cold start: APP_KEY, app DB URL, migrator DB URL, API Redis URL, Resend API key, realtime Redis URL (CP-04).
- S3 avatars via `PROFILES_DISK=profiles` and the Lambda execution role (no access keys, no custom endpoint in production).
- Mail: Resend in production (D4); Mailpit SMTP locally.
- Deployment definitions and CI/CD live in the **application** repositories.
- Queues stay `sync`. No SQS, DynamoDB, NAT gateway, ElastiCache, RDS or provisioned concurrency.
- Cost target: as close to zero as possible.

### Constraints

- The local environment (`docker compose up -d --build`) must keep working; changes are configuration-driven.
- The persistent WebSocket server (`battle-arena-realtime/src/index.ts`) must remain functional locally (standalone / repository Dockerfile).
- PvP must not be enabled in production: leave `GAME_FEATURE_PVP` unset or `false`.
- Decided (D1): `game.features.pvp` master switch; closed → HTTP 403 `PVP_DISABLED`.
- Decided (D2): Compose keeps the **Lambda adapter + Gateway Emulator** as the single default Docker environment; persistent server remains for standalone execution and tests; no parallel Docker environments; Laravel remains authoritative.
- Decided (D4): Resend Free Tier in production; Mailpit locally.
- Decided (D6): AWS SAM with Bref v3, defined only in `battle-arena-api`; no paid deployment platform. Realtime has its own SAM template in `battle-arena-realtime` (CP-04).
- Decided (D7): API docs on locally, off by default in production (`API_DOCS_ENABLED`).

### Owner decisions

| # | Decision | Status | Needed by |
|---|---|---|---|
| D1 | `game.features.pvp` master switch; closed → HTTP 403 `PVP_DISABLED` | **decided** | CP-01 |
| D2 | Compose: Lambda adapter only; persistent server standalone/tests; no parallel Docker envs | **decided** | CP-04 |
| D3 | API routing: `/api/*` and `/sanctum/*` through the existing CloudFront distribution (no new cost; recommended) or custom domains | open | CP-07 / CP-08 |
| D4 | Production mail: **Resend Free Tier**; **Mailpit** locally | **decided** | CP-03 |
| D5 | Container image or zip packaging | open | CP-06 |
| D6 | AWS SAM with Bref v3 in `battle-arena-api` only | **decided** | CP-02 |
| D7 | API docs on locally; off by default in production (`API_DOCS_ENABLED`) | **decided** | CP-02 |

### Standard test commands (from `battle-arena-infra`, Docker running)

| Check | Command | Last known result |
|---|---|---|
| API tests | `docker compose exec api php artisan test` | **645 passed** (2026-11-30, CP-03 corrective) |
| API static analysis | `docker compose exec api vendor/bin/phpstan analyse --memory-limit=1G` | clean (2026-11-30, CP-03 corrective) |
| Realtime | in `../battle-arena-realtime`: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` | **57 passed**; lint/typecheck/build clean (2026-11-30, CP-04) |
| End to end | `node scripts/e2e-smoke.mjs` | **27/27** (2026-11-30, CP-04) |
| Composer audit | `composer audit` (in API) | **0 advisories** (2026-11-30, CP-03 corrective) |
| Realtime SAM | in `../battle-arena-realtime`: `sam validate --lint` | **pass** (2026-11-30, CP-04) |

---

## CP-00 — Technical audit

- **Status:** completed (2026-11-30).
- **Objective and scope:** read-only audit of Redis usage, ACLs, Upstash and AWS serverless readiness for the API and realtime repositories.
- **Repository and files:** Audit document (location in §1). No repository changed.
- **Technical decisions:** see §3.
- **Implementation summary:** command and key inventory (§2–3), proposed least-privilege ACLs (§4), compatibility findings (§5–6), cost analysis (§7), required changes (§8), sequence (§9), smoke tests (§10), acceptance criteria (§11).
- **Tests and results:** proposed ACLs passed every exercised API and realtime Lambda path on a throwaway local Redis 7; only `client|setinfo` was denied (ignored by both clients). PvE/PvP combat, avatar upload and password-reset completion were not exercised.
- **Remaining issues:** nothing verified against Upstash, TLS, Neon or AWS. Blockers B1–B6 (Audit §0) are assigned below: B1 → CP-01; B2, B6 (API) → CP-02; B4, B5 → CP-03; B3, B6 (realtime) → CP-04.
- **Acceptance criteria:** report delivered for owner review. Met.
- **Next action:** CP-01.

## CP-01 — PvP feature gate enforcement

- **Status:** completed and **merged** into `main` (PR #3 with CP-02, 2026-11-30).
- **Commits:** `battle-arena-api` `91f4a67`; `battle-arena-infra` `b3946ab`.
- **Objective and scope:** make PvP unreachable when its flag is off. Default off; local environment on.
- **Summary:** middleware + service gate; Compose defaults on; PHPUnit off with `EnablesPvp` opt-in. See prior session for full file list.
- **Tests (at completion):** 618 API tests; PHPStan clean; E2E 26/27.
- **Next action:** none (superseded by CP-02 merge).

## CP-02 — Laravel Bref and serverless configuration

- **Status:** completed and **merged** into `main` (API PR #3 → `733f2ba`; infra PR #3 → `effd40f`, 2026-11-30). **Not deployed.**
- **Commits:** `battle-arena-api` `3a8f5b5`; `battle-arena-infra` `be32252` / tip `e12778c` before merge.
- **Objective and scope:** make the API deployable as Lambda functions. No deployment.
- **Summary:** Bref + SAM template (api/console/migrate), trusted proxy, docs switch, local image installs from lock file. Details in `battle-arena-api/docs/AWS_SERVERLESS.md`.
- **Tests (at completion):** **633** API tests; PHPStan clean; E2E 26/27; `sam validate --lint` pass.
- **Next action:** CP-03 (done below).

## CP-03 — Laravel Redis, PostgreSQL and runtime secrets integration

- **Status:** **completed and merged** into `main` (API PR #5 → `de5db88`; infra PR #5 → `24b482b`, 2026-11-30). **Not deployed.**
- **Commits:** `battle-arena-api` `d118ebf` / corrective `4d29cb5`; `battle-arena-infra` `f373723` / `b0d7a11` / corrective `9f7afdb` / tip docs `623b5ac`.
- **Objective and scope:** correct production configuration for Upstash, Neon, secrets, S3 and Resend. No access to production values. No AWS resources created.
- **Repository and files:** see prior CP-03 entry details (ProductionRuntimeGuard, SAM Globals, Compose Redis prefixes, Resend, Symfony advisories).
- **Technical decisions:** Neon pooled/direct; Redis Predis DB 0/0 with ACL-aligned prefixes; `bref-ssm:` cold-start secrets; S3 role credentials; Resend in production; fail-fast ProductionRuntimeGuard.
- **Owner Parameter Store inventory (corrected 2026-11-30):**

  | Purpose | Status | Used by |
  |---|---|---|
  | Application key (`APP_KEY`) | **pending** (owner) | api, console |
  | App database URL (Neon pooled) | **exists** (SecureString) | api, console |
  | Migrator database URL (Neon direct) | **exists** (SecureString) | migrate only |
  | API Redis URL (Upstash `rediss://`) | **exists** (SecureString) | api, console |
  | Realtime Redis URL (Upstash `rediss://`) | **exists** (SecureString) | realtime (CP-04) |
  | Resend API key | **pending** (owner) | api, console |

  Only **APP_KEY** and **Resend API key** remain to create before CP-07. Pass only parameter **names** into SAM. Do not record values here.

- **Remaining issues / blockers:**
  - APP_KEY and Resend API key parameters not created yet (owner).
  - Neon app-role grants on migrator-created objects unverified (Smoke B at CP-07).
  - `bref-ssm:` resolution and IAM untested without AWS.
  - Redis ACLs not applied (CP-05).
- **Acceptance criteria:** met.
- **State:** merged to `main`. **Not deployed.**
- **Next action:** CP-04 (done below).

## CP-04 — Node.js Realtime Lambda production readiness

- **Status:** **completed, committed, pushed** (2026-11-30). Branches: `feat/cp-04-realtime-lambda` in `battle-arena-realtime` and `battle-arena-infra`. **Not merged. Not deployed.**
- **Commits:** `battle-arena-realtime` `d660bbf` — `feat(serverless): harden realtime Lambda for production readiness`; `battle-arena-infra` `4c891f8` — `docs(aws): record CP-04 realtime Lambda readiness`.
- **Objective and scope:** make the existing Lambda adapter deployable. No deployment. Audit §6.3. Decision D2 applied.
- **Pre-flight:** verified CP-03 merged on both remotes (`de5db88` / `24b482b`); fast-forwarded local `main`; preserved unrelated locals (`NUL` in API, untracked web infra doc in infra); created CP-04 branches from synced tips.
- **Repository and files:**
  - `battle-arena-realtime` new: `src/lambda/secrets.ts`, `template.yaml`, `samconfig.toml`, `.samignore`, `docs/AWS_SERVERLESS.md`, tests for secrets / invitation schema / redis URL / SAM template.
  - `battle-arena-realtime` changed: `src/lambda/{handler,core,registry,config}.ts`, `src/redis/client.ts`, `src/presence/onlineStore.ts`, `src/protocol/schemas.ts`, `src/config/env.ts`, `src/app.ts`, `package.json` / lock (AWS SDK clients → `dependencies`, added `@aws-sdk/client-ssm`), `.env.example`, `README.md`, `.cursor/rules/80-private-rooms-and-fanout.mdc`, `tests/unit/{lambdaCore,onlineStore}.test.ts`.
  - `battle-arena-infra` changed: `docker/realtime/Dockerfile` (prune only; SDKs now production deps), `compose.yaml` (presence expiry keys), `scripts/e2e-smoke.mjs` (decline-hint is a real check), `docs/aws/AWS_DEPLOYMENT_CHECKPOINT.md`.
- **Technical decisions (D2):**
  - Compose remains Lambda adapter + Gateway Emulator only; no second Docker realtime environment.
  - Persistent server kept via repository `Dockerfile` / `npm run dev` for standalone use.
  - Laravel remains authoritative; Node stays transport-only (no shared orchestration extract — deferred P2).
- **Implementation summary:**
  - Async Redis URL resolution: env `REDIS_URL` (local) or SSM `GetParameter` via `REDIS_URL_PARAMETER_NAME` (AWS); cached per execution environment; no localhost fallback when both are missing.
  - Production (no local `LAMBDA_ENDPOINT`) requires `rediss://`; connect timeout 5s; reconnect capped at 5 attempts in Lambda.
  - Atomic connection limits via Lua `tryRegister` (EVAL).
  - Presence: Lua connect/disconnect; expiry ZSET + TTL; stale purge on next mutation (no polling); disconnect idempotent when already absent.
  - `$disconnect` / ready / 410 cleanup remain single-winner via registry `DEL` claim.
  - Invitation schema accepts optional Laravel `status` (strict otherwise).
  - SAM: WebSocket API + explicit routes/integration, least-privilege IAM (`ssm:GetParameter`, `execute-api:ManageConnections`, self `lambda:InvokeFunction`, log write), 7-day log retention, no access logs.
- **ACL deltas for CP-05** (in addition to Audit §4.2 `battle_arena_realtime`):
  - Commands: **`+eval`** (atomic register + presence Lua).
  - Key pattern: **`~battle-arena:presence:expiry`** (or broaden to `~battle-arena:presence:*`).
  - Existing §4.2 patterns/commands otherwise still required; no Pub/Sub in production.
- **Tests and results:**

  | Check | Result |
  |---|---|
  | `npm run lint` | clean |
  | `npm run typecheck` | clean |
  | `npm test` | **57 passed** |
  | `npm run build` | clean |
  | `sam validate --lint` | **pass** |
  | E2E `node scripts/e2e-smoke.mjs` | **27/27**, 0 known, 0 failed |

- **Remaining issues / blockers:**
  - CP-04 not committed (owner approval required).
  - Client heartbeat within API Gateway 10-minute idle limit still unverified in production (Audit §6.3).
  - Redis ACLs not applied (CP-05); must include `+eval` and presence expiry key.
  - APP_KEY + Resend SecureStrings still pending (owner).
  - No AWS deploy (CP-07).
- **Acceptance criteria:** met (lint/typecheck/tests/build/SAM/e2e; Compose Lambda path works; persistent server tests still pass via integration suite).
- **State:** CP-04 **committed and pushed** on `feat/cp-04-realtime-lambda`. **Not merged. Not deployed.**
- **Next action:** owner merge when ready; then CP-05 when explicitly requested.

## CP-05 — Production Redis ACLs and compatibility testing

- **Status:** pending.
- **Objective and scope:** apply the proposed ACLs and prove compatibility with Upstash over TLS.
- **Repository and files:** Audit §4 (ACL commands) and §10-A (smoke tests); results recorded here. Scripts, if any, belong in an application repository.
- **Technical decisions:** use the `resetkeys resetchannels -@all` form so existing tokens remain valid; no subcommand rules; production excludes Pub/Sub.
- **CP-04 ACL additions to apply with §4.2:** `+eval`; `~battle-arena:presence:expiry` (or `~battle-arena:presence:*`).
- **Implementation summary:** —
- **Tests and results:** —
- **Remaining issues:** `HELLO` with a username on Upstash is unconfirmed and critical; per-command billing for Lua and transactions unknown.
- **Acceptance criteria:** previous rules recorded privately for rollback; positive and negative smoke tests pass; both clients connect with TLS; no unexpected denial.
- **Next action:** after CP-03 and CP-04. **The owner applies the ACLs or explicitly approves it.**

## CP-06 — Production artifact builds and validation

- **Status:** pending.
- **Objective and scope:** reproducible production artifacts, validated locally.
- **Repository and files:** both application repositories (build configuration and CI); `battle-arena-infra/docker/` for local validation only.
- **Technical decisions:** API built with `--no-dev` and optimized autoload (D5 open).
- **Implementation summary:** —
- **Tests and results:** —
- **Remaining issues:** local image with dev packages has 274 MB of code, so measure the production size; verify Telescope-free boot and migrations; trim the AWS SDK if needed.
- **Acceptance criteria:** both artifacts build in CI without secrets; sizes within Lambda limits; production-mode smoke test passes locally; no `.env`, tests or credentials inside.
- **Next action:** after CP-02 to CP-04.

## CP-07 — AWS deployment and CI/CD

- **Status:** pending.
- **Objective and scope:** deploy API, console, migration path and realtime, with GitHub Actions using OIDC.
- **Repository and files:** deployment definitions and `.github/workflows/` in `battle-arena-api` and `battle-arena-realtime`. Reference pattern: the web repository's deploy workflow.
- **Technical decisions:** temporary credentials only; deploy from `main`; least-privilege IAM (Audit §6.3); manual trigger first.
- **Implementation summary:** —
- **Tests and results:** —
- **Remaining issues:** these repositories may need OIDC subjects in GitHub's immutable format (owner/repository IDs), as the web repository did; check the account's concurrency quota and free-plan type; log retention; schedule left disabled.
- **Acceptance criteria:** health and readiness pass; migrations run only with the migrator user; Smoke B–D pass (Audit §10); rollback documented.
- **Next action:** after CP-05 and CP-06. **Requires explicit owner approval to deploy.**

## CP-08 — CloudFront API integration

- **Status:** pending.
- **Objective and scope:** connect the deployed web app to the API and WebSocket endpoints.
- **Repository and files:** `battle-arena-web` (`docs/AWS_DEPLOYMENT.md`, `.github/workflows/deploy-aws.yml`, repository variable `VITE_API_BASE_URL`); API CORS and Sanctum settings; CloudFront configured by the owner.
- **Technical decisions:** D3. With path routing, replace the CloudFront 403/404 SPA error mapping with a viewer-request rewrite, or API errors will return `index.html`.
- **Implementation summary:** —
- **Tests and results:** —
- **Remaining issues:** the web build currently rejects non-`https` values and expects an absolute URL; same-origin routing may need that check reviewed. Secure cookies, `PUBLIC_WS_URL` and allowed origins.
- **Acceptance criteria:** cookie login works in the browser; mobile bearer login works; API errors keep their status codes; SPA routes still load.
- **Next action:** after CP-07.

## CP-09 — Production end-to-end validation

- **Status:** pending.
- **Objective and scope:** validate production behaviour and cost.
- **Repository and files:** `battle-arena-infra/scripts/e2e-smoke.mjs` assumes local Compose and needs configurable targets.
- **Technical decisions:** PvP stays off in production; test PvP hints only in a non-production stage if one exists.
- **Implementation summary:** —
- **Tests and results:** —
- **Remaining issues:** —
- **Acceptance criteria:** Audit §11, including one week within 500K Redis commands and 100 Neon compute hours, log retention set and budget alerts active.
- **Next action:** after CP-08.

---

## Session log

| Date | Checkpoint | Outcome |
|---|---|---|
| 2026-11-30 | CP-00 | Audit completed; this checkpoint document created. Nothing committed. |
| 2026-11-30 | CP-01 | PvP gate implemented and verified; committed and pushed on `feat/cp-01-pvp-gate`. Nothing deployed. |
| 2026-11-30 | CP-02 | Bref packages, SAM definition, docs switch, proxy and CORS settings. Validated locally; committed and pushed on `feat/cp-02-serverless`. Not deployed. |
| 2026-11-30 | Housekeeping | Superseded `feat/pvp-feature-gate` branches deleted; no open PRs for that name. |
| 2026-11-30 | Merge | CP-01+CP-02 merged to `main` (API and infra PR #3). |
| 2026-11-30 | Handover | Cursor takeover; workspace checkpoint rule added; D4 decided; CP-03 not started. |
| 2026-11-30 | CP-03 | Runtime config (Neon/Redis/S3/Resend/SSM guard), Symfony advisories cleared, local Compose preserved. **638** tests, PHPStan clean, E2E 26/27. Committed and pushed on `feat/cp-03-runtime-config` (API `d118ebf`, infra `f373723`). Not merged/deployed. CP-04 not started. |
| 2026-11-30 | CP-03 corrective | ProductionRuntimeGuard: SDK default S3 credential chain (keep RustFS keys), reject empty secrets, `BATTLE_ARENA_RUNTIME=migrate`, TLS after URL parse. **645** tests, PHPStan clean, composer audit 0, E2E 26/27. API `4d29cb5`, infra `9f7afdb` committed and pushed. Not merged/deployed. CP-04 not started. |
| 2026-11-30 | Merge | CP-03 merged to `main` (API and infra PR #5 → `de5db88` / `24b482b`). |
| 2026-11-30 | CP-04 | Realtime Lambda production readiness (SSM Redis secret, TLS/timeouts, atomic limits/presence, invitation `status`, SAM). D2 decided. **57** realtime tests; SAM validate pass; **E2E 27/27**. Committed and pushed on `feat/cp-04-realtime-lambda` (realtime `d660bbf`, infra `4c891f8`). Not merged/deployed. CP-05 not started. |
