# Battle Arena — AWS Backend Deployment Checkpoint

**Last updated:** 2026-11-30 · **Next checkpoint:** CP-03 (pending)

This file is the resume point for every Claude Code session working on the AWS backend deployment.

## 1. Session protocol

1. Execute **one** checkpoint per session, then stop.
2. Read this file before starting any implementation.
3. Read only the source files relevant to the current checkpoint.
4. Do not repeat the audit or rediscover the decisions in §3. Open the audit only for the sections a checkpoint cites.
5. Follow the rules in each repository's `.cursor/rules/`.
6. Before finishing, update the checkpoint (status, summary, tests, issues, next action), the table in §2 and the date above.
7. Keep entries concise but sufficient for a new session to resume.
8. Never write credentials or sensitive infrastructure identifiers here (this repository is public): no tokens, connection URLs, account IDs, ARNs, resource names or IDs, or parameter values.
9. Do not commit, push or deploy without the owner's explicit approval.

**Statuses:** `pending` · `in progress` · `blocked` · `completed`.

**Primary reference ("Audit"):** `BATTLE_ARENA_REDIS_ACL_AWS_READINESS_AUDIT.md`, stored **outside the repositories** at `../../../audits/` relative to this file (local `games/audits/`). It is not in git; if it is missing, ask the owner. `§n` below means a section of the Audit.

## 2. Status overview

| ID | Checkpoint | Status | Depends on |
|---|---|---|---|
| CP-00 | Technical audit | **completed** | — |
| CP-01 | PvP feature gate enforcement | **completed and committed** | CP-00 |
| CP-02 | Laravel Bref and serverless configuration | **completed and committed** | CP-01 |
| CP-03 | Laravel Redis, PostgreSQL and runtime secrets integration | **pending (next)** | CP-02 |
| CP-04 | Node.js Realtime Lambda production readiness | pending | CP-00 |
| CP-05 | Production Redis ACLs and compatibility testing | pending | CP-03, CP-04 |
| CP-06 | Production artifact builds and validation | pending | CP-02, CP-03, CP-04 |
| CP-07 | AWS deployment and CI/CD | pending | CP-05, CP-06 |
| CP-08 | CloudFront API integration | pending | CP-07 |
| CP-09 | Production end-to-end validation | pending | CP-08 |

## 3. Established context and decisions

### Repositories

| Repository | Role | Baseline (`main`) |
|---|---|---|
| `battle-arena-api` | Laravel 13, authoritative for rules and battles | `e8c4c5d` |
| `battle-arena-realtime` | WebSocket transport only; no game logic | `fead45c` |
| `battle-arena-web` | React client; static hosting already deployed (S3 + CloudFront, manual GitHub Actions workflow, `docs/AWS_DEPLOYMENT.md`) | touched only for CP-08/09 |
| `battle-arena-mobile` | Expo client | not in scope |
| `battle-arena-infra` | **Docker Compose and documentation only** | no provisioning code |

### Architecture (settled)

- Region `us-east-1`. Laravel on Lambda with Bref v3 behind API Gateway HTTP API; scheduler/artisan as a separate console function.
- Realtime: Node 22 Lambda behind API Gateway WebSocket API, using the existing adapter `src/lambda/`. Laravel invokes it asynchronously (`PVP_REALTIME_DRIVER=lambda`). No Redis Pub/Sub subscriber in production.
- Neon PostgreSQL 16 (Free): pooled connection for the app, direct connection for migrations only, separate app and migrator users.
- Upstash Redis (Free) over TLS, one logical database, with a separate least-privilege ACL user for the API and for realtime (names kept out of this public document).
- Secrets in Parameter Store (`SecureString`): database app URL, database migrator URL, API Redis URL, realtime Redis URL.
- Deployment definitions and CI/CD live in the **application** repositories.
- Queues stay `sync`. No SQS, DynamoDB, NAT gateway, ElastiCache, RDS or provisioned concurrency.
- Cost target: as close to zero as possible.

### Constraints

- The local environment (`docker compose up -d --build`) must keep working; changes are configuration-driven.
- The persistent WebSocket server (`battle-arena-realtime/src/index.ts`) must remain functional locally.
- PvP must not be enabled in production: leave `GAME_FEATURE_PVP` unset or `false`.
- Decided (D6): AWS SAM with Bref v3, defined only in `battle-arena-api`; no paid deployment platform.
- Decided (D7): API docs on locally, off by default in production (`API_DOCS_ENABLED`).
- Decided (D1): `game.features.pvp` is the master PvP switch; closed responses are HTTP 403 `PVP_DISABLED`.

### Owner decisions still open

| # | Decision | Needed by |
|---|---|---|
| D2 | Persistent server: Compose currently runs the **Lambda adapter**. Is running the persistent server outside Compose enough? | CP-04 |
| D3 | API routing: `/api/*` and `/sanctum/*` through the existing CloudFront distribution (no new cost; recommended) or custom domains | CP-07 / CP-08 |
| D4 | Production mail provider | CP-03 |
| D5 | Container image or zip packaging | CP-06 |

### Standard test commands (from `battle-arena-infra`, Docker running)

| Check | Command | Last known result |
|---|---|---|
| API tests | `docker compose exec api php artisan test` | 633 passed (2026-11-30, CP-02) |
| API static analysis | `docker compose exec api vendor/bin/phpstan analyse --memory-limit=1G` | clean (2026-11-30) |
| Realtime | in `../battle-arena-realtime`: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` | 45 passed (2026-11-27) |
| End to end | `node scripts/e2e-smoke.mjs` | 26/27, 1 known issue (2026-11-30) |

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

- **Status:** completed and committed (2026-11-30). Branch `feat/cp-01-pvp-gate` in both repositories; merge to `main` pending.
- **Commits:** `battle-arena-api` `91f4a67` — `feat(pvp): enforce server-side PvP feature gate`; `battle-arena-infra`: the commit that contains this update. The superseded `feat/pvp-feature-gate` branches were deleted (2026-11-30) after confirming nothing was lost.
- **Objective and scope:** make PvP unreachable when its flag is off. Default off; local environment on. No game-rule changes.
- **Repository and files:**
  - `battle-arena-api` new: `app/Application/Pvp/PvpFeatureGate.php`, `app/Http/Middleware/EnsurePvpEnabled.php`, `tests/Feature/Pvp/PvpFeatureGateTest.php`, `tests/Support/EnablesPvp.php`.
  - `battle-arena-api` changed: `config/{game,pvp}.php`, `routes/api.php`, PvP services in `app/Application/Pvp/`, `BattleRewardService`, `AdjudicatePvpActionDeadlinesCommand`, `PvpPreviewTrainersSeeder`, `lang/*/api.php`, `.env.example`, `README.md`, `phpunit.xml`, `phpunit.unit-coverage.xml`, seven existing tests (opt-in trait only).
  - `battle-arena-infra` changed: `compose.yaml`, `.env.example`, `scripts/e2e-smoke.mjs`, `README.md`.
- **Technical decisions:**
  - Switch: `GAME_FEATURE_PVP` → `game.features.pvp`, default `false`, parsed as a boolean; the gate accepts only strict `true`. Compose defaults it to `true`.
  - `pvp.public_enabled` and `pvp.preview_enabled` stay as release markers (documented intent, still unused). Neither can open the gate.
  - Public game rules report the real value, so locally `features.pvp` is now `true`.
  - PHPUnit forces it off; PvP tests opt in with `EnablesPvp`.
- **Implementation summary (gated entry points):**
  - All 17 `/api/pvp/*` routes: middleware runs after authentication and before throttling, validation and lookups.
  - Services: every public method of lobby, combat, grant, online list and terminal services; PvP branch of XP rewards.
  - Deadline adjudication (scheduler and lazy paths) and its command: no-op.
  - Realtime publisher: sends nothing (all its callers are PvP).
  - PvP preview seeder: refuses to run.
  - Deliberately **not** gated: realtime tickets, PvE, logout presence cleanup, trainer-level unlock rules, Node transport (it can only subscribe rooms with Laravel-issued grants).
- **Tests and results:**

  | Check | Baseline (before) | After |
  |---|---|---|
  | API tests | 607 passed | **618 passed** (11 new) |
  | PHPStan | clean | clean |
  | E2E | 26/27, 1 known issue (2026-11-27) | **26/27, same known issue, 0 failed** |
  | Pint | pre-existing findings in 18 files | same list; new files pass |
  | Live check with the switch off | — | PvP routes 403 localized; tickets 201, `/api/me` 200, PvE flag true; command no-op |

  Existing failure (not a regression): accept/decline/cancel invitation hints rejected by the realtime schema (assigned to CP-04). No regressions found. Realtime tests not run (repository unchanged).

  Note: on 2026-11-30 a leftover `ba-audit` Compose stack held the local ports. With owner approval its containers were stopped (not deleted). An earlier e2e attempt ran against it (invalid result, 15/27) and left test accounts in its database.
- **Remaining issues:**
  - Web and mobile sources have no reference to `features.pvp` (text search): level 6+ users may still see PvP screens and receive 403 in production. Client change needed (separate task; check before CP-08).
  - If turn timeouts are enabled after a closed period, overdue battles would be adjudicated at once.
  - OpenAPI fragments do not document the 403 response; some descriptions still say `features.pvp remains false`.
- **Acceptance criteria:** met (closed: 403 envelope on every PvP route; unrelated features unaffected; open locally: tests and e2e pass; default off).
- **Next action:** merge the `feat/cp-01-pvp-gate` pull requests (API and infra together); then CP-02.

## CP-02 — Laravel Bref and serverless configuration

- **Status:** completed and committed (2026-11-30). Branch `feat/cp-02-serverless` in both repositories, built on `feat/cp-01-pvp-gate` (CP-01 was not yet merged); merge to `main` pending.
- **Commits:** `battle-arena-api` `3a8f5b5` — `feat(serverless): add Bref and AWS SAM deployment definition`; `battle-arena-infra`: the commit that contains this update.
- **Objective and scope:** make the API deployable as Lambda functions. No deployment.
- **Repository and files:**
  - `battle-arena-api` new: `template.yaml`, `samconfig.toml`, `scripts/build-lambda.sh`, `php/conf.d/battle-arena.ini`, `config/{bref,trustedproxy}.php`, `app/Http/Middleware/{UseLambdaSourceIp,EnsureApiDocsEnabled}.php`, `docs/AWS_SERVERLESS.md`, `tests/Unit/Config/SamTemplateTest.php`, `tests/Feature/ServerlessHttpTest.php`.
  - `battle-arena-api` changed: `composer.json`, `composer.lock`, `bootstrap/app.php`, `config/{app,cors,l5-swagger}.php`, `routes/swagger.php`, `.env.example`, `.gitignore`.
  - `battle-arena-infra`: `docker/api/Dockerfile`, `compose.yaml`, `README.md`; removed `docker/api/php/conf.d/battle-arena.ini` (now in the API repository).
- **Technical decisions:**
  - Locked: `bref/bref` 3.0.17, `bref/laravel-bridge` 3.1.8, `bref/secrets-loader` 1.3.0 (18 packages added, none changed). PHP 8.4, Laravel 13.
  - Zip package with Bref `php-84` and GD layers, x86_64. This is a provisional answer to D5; confirm in CP-06.
  - Three functions: `api` (28 s), `console`, `migrate`; one explicit least-privilege role each; migrator URL reachable only by `migrate`.
  - Secrets: SSM parameter names are template parameters (no values or names committed), resolved by `bref-ssm:`.
  - 7-day log groups; HTTP API throttling 10 req/s, burst 20; no access logs; no schedule.
  - Client IP from the API Gateway request context. Without `config/trustedproxy.php` the Bref bridge would trust every address (spoofable rate limiting).
  - Bridge route `/signed-upload-url` disabled. CORS stays in Laravel; `CORS_MAX_AGE` 7200 in the template.
- **Implementation summary:** details in `battle-arena-api/docs/AWS_SERVERLESS.md`. The local image now installs Bref from the lock file.
- **Tests and results:**

  | Check | CP-01 baseline | CP-02 |
  |---|---|---|
  | API tests | 618 passed | **633 passed** (15 new) |
  | PHPStan | clean | clean |
  | E2E | 26/27, 1 known issue | **26/27, same issue, 0 failed** |
  | `sam validate --lint` (SAM CLI 1.174.1) and `cfn-lint` | — | pass, no credentials |
  | Package (`--no-dev`) on a read-only Lambda image with the runtime emulator | — | migrations run (SQLite stand-in); health and rules 200; docs, Telescope and upload route 404; about 140 MB unzipped |
  | Build guard with a planted `.env` file | — | build refused |

  No regressions. Existing failure: invitation hint schema (CP-04). `composer audit` reports 5 advisories in existing `symfony/http-kernel`, `symfony/mailer` and `symfony/routing` (not introduced here, not updated).
- **Remaining issues / blockers:**
  - The template is not deployable end to end: Redis, cache, session, database, storage and mail settings belong to CP-03.
  - Update the three Symfony packages before any deployment (owner approval; run the tests).
  - GD layer version was read from the public list, not tested against that exact layer.
  - `bref-ssm:` resolution and IAM policies are untested without AWS.
  - Behind CloudFront the client IP is the edge address (CP-08).
- **Acceptance criteria:** met (packages locked; local image builds from `composer.json`; template validates without credentials; tests and e2e pass).
- **Next action:** merge the `feat/cp-02-serverless` pull requests (they include CP-01); then CP-03.

## CP-03 — Laravel Redis, PostgreSQL and runtime secrets integration

- **Status:** pending.
- **Objective and scope:** correct production configuration for Upstash, Neon and secrets. No access to production values.
- **Repository and files:** `battle-arena-api`: `config/database.php`, `config/cache.php`, `config/session.php`, `config/queue.php`, `config/pvp.php`, `config/filesystems.php`, `config/mail.php`, deployment definition, `tests/Unit/Config/`.
- **Technical decisions:** environment table in Audit §6.1; secrets loaded at cold start with `bref-ssm:`; `REDIS_DB=0` and `REDIS_CACHE_DB=0`; explicit `REDIS_PREFIX`/`CACHE_PREFIX` matching the ACL (Audit §4); `QUEUE_CONNECTION=sync`; `REDIS_CLIENT=predis`.
- **Implementation summary:** —
- **Tests and results:** —
- **Remaining issues:** `APP_KEY` and mail secrets are not yet in Parameter Store (owner action, D4); `search_path` on pooled connections; migrator URL only on the migration path; app-role grants; avatar disk on S3 with role credentials.
- **Acceptance criteria:** a test fails on unsafe production settings (publish driver, database index, missing prefixes); no secret in the repository or function definition; local environment unchanged.
- **Next action:** after CP-02.

## CP-04 — Node.js Realtime Lambda production readiness

- **Status:** pending.
- **Objective and scope:** make the existing Lambda adapter deployable. No deployment.
- **Repository and files:** `battle-arena-realtime`: `src/lambda/{handler,config,core,registry}.ts`, `src/config/env.ts`, `src/redis/client.ts`, `src/presence/onlineStore.ts`, `src/protocol/schemas.ts`, `package.json`, new deployment definition, `tests/`. `battle-arena-infra`: `docker/realtime/Dockerfile`.
- **Technical decisions:** no game logic in Node; secrets loaded during async initialisation and cached; fail if the Redis URL is missing in Lambda (D2 open). Ref: Audit §6.3.
- **Implementation summary:** —
- **Tests and results:** —
- **Remaining issues:** AWS SDK clients are dev dependencies; Redis connect timeout; presence entries never expire; connection limits are not atomic; invitation hint schema rejects `status`; client heartbeat within the 10-minute idle limit is unverified; IAM definitions; optional shared connection orchestration (can be deferred).
- **Acceptance criteria:** lint, typecheck, tests and build pass; persistent server still starts and passes its tests; artifact runs in the local environment; e2e passes.
- **Next action:** may follow CP-03 or run independently.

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
| 2026-11-30 | Housekeeping | Superseded `feat/pvp-feature-gate` branches deleted locally and on GitHub; no pull requests were open. Current branches and history scanned: no production credentials or private identifiers found. |
