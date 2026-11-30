# Battle Arena — AWS Backend Deployment Checkpoint

**Last updated:** 2026-11-30 · **Next checkpoint:** CP-04 (pending — not started)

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
| CP-03 | Laravel Redis, PostgreSQL and runtime secrets integration | **completed + corrective review, committed, pushed** (not merged) | CP-02 |
| CP-04 | Node.js Realtime Lambda production readiness | **pending (next)** | CP-00 |
| CP-05 | Production Redis ACLs and compatibility testing | pending | CP-03, CP-04 |
| CP-06 | Production artifact builds and validation | pending | CP-02, CP-03, CP-04 |
| CP-07 | AWS deployment and CI/CD | pending | CP-05, CP-06 |
| CP-08 | CloudFront API integration | pending | CP-07 |
| CP-09 | Production end-to-end validation | pending | CP-08 |

## 3. Established context and decisions

### Repositories

| Repository | Role | Baseline (`main`) |
|---|---|---|
| `battle-arena-api` | Laravel 13, authoritative for rules and battles | `733f2ba` (CP-02 merged) |
| `battle-arena-realtime` | WebSocket transport only; no game logic | `fead45c` |
| `battle-arena-web` | React client; static hosting already deployed (S3 + CloudFront, manual GitHub Actions workflow, `docs/AWS_DEPLOYMENT.md`) | touched only for CP-08/09 |
| `battle-arena-mobile` | Expo client | not in scope |
| `battle-arena-infra` | **Docker Compose and documentation only** | `effd40f` (CP-02 merged); no provisioning code |

### Architecture (settled)

- Region `us-east-1`. Laravel on Lambda with Bref v3 behind API Gateway HTTP API; scheduler/artisan as a separate console function.
- Realtime: Node 22 Lambda behind API Gateway WebSocket API, using the existing adapter `src/lambda/`. Laravel invokes it asynchronously (`PVP_REALTIME_DRIVER=lambda`). No Redis Pub/Sub subscriber in production.
- Neon PostgreSQL 16 (Free): pooled connection for the app (`DB_OMIT_SEARCH_PATH=true`), direct connection for migrations only, separate app and migrator users.
- Upstash Redis (Free) over TLS (`rediss://`), one logical database (`REDIS_DB=0`, `REDIS_CACHE_DB=0`), Predis client, prefixes `REDIS_PREFIX=battle-arena:laravel:` and `CACHE_PREFIX=cache:` (Audit §4).
- Secrets in Parameter Store (`SecureString`), loaded at cold start via `bref-ssm:`: APP_KEY, app DB URL, migrator DB URL, API Redis URL, Resend API key (plus realtime Redis URL for CP-04).
- S3 avatars via `PROFILES_DISK=profiles` and the Lambda execution role (no access keys, no custom endpoint in production).
- Mail: Resend in production (D4); Mailpit SMTP locally.
- Deployment definitions and CI/CD live in the **application** repositories.
- Queues stay `sync`. No SQS, DynamoDB, NAT gateway, ElastiCache, RDS or provisioned concurrency.
- Cost target: as close to zero as possible.

### Constraints

- The local environment (`docker compose up -d --build`) must keep working; changes are configuration-driven.
- The persistent WebSocket server (`battle-arena-realtime/src/index.ts`) must remain functional locally.
- PvP must not be enabled in production: leave `GAME_FEATURE_PVP` unset or `false`.
- Decided (D1): `game.features.pvp` master switch; closed → HTTP 403 `PVP_DISABLED`.
- Decided (D4): Resend Free Tier in production; Mailpit locally.
- Decided (D6): AWS SAM with Bref v3, defined only in `battle-arena-api`; no paid deployment platform.
- Decided (D7): API docs on locally, off by default in production (`API_DOCS_ENABLED`).

### Owner decisions

| # | Decision | Status | Needed by |
|---|---|---|---|
| D1 | `game.features.pvp` master switch; closed → HTTP 403 `PVP_DISABLED` | **decided** | CP-01 |
| D2 | Persistent server: Compose currently runs the **Lambda adapter**. Is running the persistent server outside Compose enough? | open | CP-04 |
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
| Realtime | in `../battle-arena-realtime`: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` | 45 passed (2026-11-27) |
| End to end | `node scripts/e2e-smoke.mjs` | 26/27, 1 known issue (2026-11-30, CP-03 corrective) |
| Composer audit | `composer audit` (in API) | **0 advisories** (2026-11-30, CP-03 corrective) |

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

- **Status:** **completed + corrective review, committed, pushed** (2026-11-30). Branches: `feat/cp-03-runtime-config` in `battle-arena-api` and `battle-arena-infra`. **Not merged. Not deployed.**
- **Commits:** `battle-arena-api` `d118ebf` — `feat(serverless): integrate Neon, Redis, Resend and runtime secrets`; corrective `4d29cb5` — `fix(serverless): harden ProductionRuntimeGuard for Lambda credentials`. `battle-arena-infra` `f373723` / `b0d7a11` (CP-03 base); corrective `9f7afdb` — `docs(aws): record CP-03 ProductionRuntimeGuard corrective review`.
- **Objective and scope:** correct production configuration for Upstash, Neon, secrets, S3 and Resend. No access to production values. No AWS resources created.
- **Repository and files:**
  - `battle-arena-api` new: `app/Application/Config/ProductionRuntimeGuard.php`, `tests/Unit/Config/ProductionRuntimeGuardTest.php`.
  - `battle-arena-api` changed: `config/database.php`, `config/filesystems.php`, `app/Providers/AppServiceProvider.php`, `template.yaml`, `scripts/build-lambda.sh`, `docs/AWS_SERVERLESS.md`, `.env.example`, `composer.json`, `composer.lock`, `tests/Unit/Config/SamTemplateTest.php`, `tests/Unit/Config/LambdaReadinessConfigTest.php`.
  - `battle-arena-api` dependency: `resend/resend-php`; Symfony security bumps (`http-kernel` → 8.1.13, `mailer` → 8.1.12, `routing` → 8.1.12; related transitive updates only).
  - `battle-arena-infra` changed: `compose.yaml` (ACL-aligned Redis/cache prefixes), `docker/api/Dockerfile` (no `config.php` in image; build disables runtime guard), `docs/aws/AWS_DEPLOYMENT_CHECKPOINT.md`.
  - Preserved untracked: `docs/AWS_WEB_INFRASTRUCTURE_AND_CICD_EN.md`.
- **Technical decisions:**
  - Neon: app/console use pooled `DB_URL` + `DB_OMIT_SEARCH_PATH=true` + `DB_SSLMODE=require`; migrate uses direct migrator URL only, keeps `search_path`.
  - Redis: Predis, DB 0/0, prefixes `battle-arena:laravel:` / `cache:`, sessions + cache on Redis, `QUEUE_CONNECTION=sync`, `PVP_REALTIME_DRIVER=lambda`.
  - Secrets: `bref-ssm:` for APP_KEY, DB_URL, REDIS_URL, RESEND_API_KEY; never `${ssm:…}` at deploy time; **no `config:cache`** in build (refuses packaged `config.php`). Guard rejects missing, empty and unresolved `bref-ssm:` secrets.
  - S3: `PROFILES_DISK=profiles`, bucket name only; no custom endpoint. Disk config omits key/secret/token unless `AWS_ENDPOINT` is set (local RustFS); production uses the AWS SDK default credential chain (Lambda execution role, including temporary session token).
  - Mail: `MAIL_MAILER=resend` in production template; Compose keeps Mailpit SMTP.
  - Fail-fast: `ProductionRuntimeGuard` on Lambda production boot (skipped when `PRODUCTION_RUNTIME_GUARD=false` during image/package builds). Migration runtime selected by `BATTLE_ARENA_RUNTIME=migrate` (not inferred from array cache/session). DB/Redis TLS checked after URL parsing.
- **Implementation summary:** SAM Globals encode safe production defaults; migrate sets `BATTLE_ARENA_RUNTIME=migrate`, array cache/session, and excludes Redis/Resend/S3 secrets; Compose sets the same Redis prefixes for local ACL parity.
- **Corrective review (2026-11-30):** fixed production boot risk where Lambda-injected `AWS_ACCESS_KEY_*` / `AWS_SESSION_TOKEN` were treated as forbidden static disk credentials; tightened secret emptiness checks; explicit migrate designation; TLS after URL parse. Modified: `ProductionRuntimeGuard.php`, `config/filesystems.php`, `template.yaml`, guard/Lambda/SAM tests, `docs/AWS_SERVERLESS.md`.
- **Tests and results:**

  | Check | CP-02 baseline | CP-03 | CP-03 corrective |
  |---|---|---|---|
  | API tests | 633 passed | 638 passed | **645 passed** |
  | PHPStan | clean | clean | clean |
  | E2E | 26/27, 1 known issue | 26/27, same | **26/27, same, 0 failed** |
  | `composer audit` | 5 Symfony advisories | 0 advisories | **0 advisories** |

- **Owner manual Parameter Store setup (before CP-07 deploy)** — create SecureString parameters in `us-east-1`. Pass only the **parameter names** into SAM (`*ParameterName`). Do **not** record values here.

  | Purpose | What the value must be (description only) | Used by |
  |---|---|---|
  | Application key | Laravel `APP_KEY` (`base64:…`) | api, console |
  | App database URL | Neon **pooled** URL, app role, `sslmode=require` | api, console |
  | Migrator database URL | Neon **direct** (non-pooler) URL, migrator role, `sslmode=require` | migrate only |
  | API Redis URL | Upstash `rediss://…` for the API ACL user | api, console |
  | Resend API key | Resend secret for transactional mail | api, console |

  Also create a Resend account / verified From address and pass non-secret `MailFromAddress` at deploy time. Realtime Redis URL parameter remains a CP-04 owner action.

- **Remaining issues / blockers:**
  - Parameter Store values and Resend account not created yet (owner).
  - Neon app-role grants on migrator-created objects unverified (Smoke B at CP-07).
  - `bref-ssm:` resolution and IAM untested without AWS.
  - Redis ACLs not applied (CP-05).
  - Invitation hint schema known issue (CP-04).
- **Acceptance criteria:** met (unsafe production settings fail tests; no secret values in repo/template; local Compose works; Symfony advisories cleared; Lambda role env no longer falsely rejected).
- **State:** CP-03 + corrective review **committed and pushed** on `feat/cp-03-runtime-config`. **Not merged. Not deployed.**
- **Next action:** owner merge when ready; then CP-04 when explicitly requested.

## CP-04 — Node.js Realtime Lambda production readiness

- **Status:** pending (next).
- **Objective and scope:** make the existing Lambda adapter deployable. No deployment.
- **Repository and files:** `battle-arena-realtime`: `src/lambda/{handler,config,core,registry}.ts`, `src/config/env.ts`, `src/redis/client.ts`, `src/presence/onlineStore.ts`, `src/protocol/schemas.ts`, `package.json`, new deployment definition, `tests/`. `battle-arena-infra`: `docker/realtime/Dockerfile`.
- **Technical decisions:** no game logic in Node; secrets loaded during async initialisation and cached; fail if the Redis URL is missing in Lambda (D2 open). Ref: Audit §6.3.
- **Implementation summary:** —
- **Tests and results:** —
- **Remaining issues:** AWS SDK clients are dev dependencies; Redis connect timeout; presence entries never expire; connection limits are not atomic; invitation hint schema rejects `status`; client heartbeat within the 10-minute idle limit is unverified; IAM definitions; optional shared connection orchestration (can be deferred).
- **Acceptance criteria:** lint, typecheck, tests and build pass; persistent server still starts and passes its tests; artifact runs in the local environment; e2e passes.
- **Next action:** when the owner explicitly requests CP-04.

## CP-05 — Production Redis ACLs and compatibility testing

- **Status:** pending.
- **Objective and scope:** apply the proposed ACLs and prove compatibility with Upstash over TLS.
- **Repository and files:** Audit §4 (ACL commands) and §10-A (smoke tests); results recorded here. Scripts, if any, belong in an application repository.
- **Technical decisions:** use the `resetkeys resetchannels -@all` form so existing tokens remain valid; no subcommand rules; production excludes Pub/Sub.
- **Implementation summary:** —
- **Tests and results:** —
- **Remaining issues:** `HELLO` with a username on Upstash is unconfirmed and critical; per-command billing for Lua and transactions unknown. Re-check the command lists if CP-01 to CP-04 add Redis usage.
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
