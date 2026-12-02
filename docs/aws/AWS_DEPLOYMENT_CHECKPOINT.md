# Battle Arena — AWS Backend Deployment Checkpoint

**Last updated:** 2026-12-02 · **Next checkpoint:** owner reviews Redis/docs branch `fix/pokeapi-array-cache-isolation`, approve commit/PR/deploy, purge legacy `pokeapi:*`, resume catalog init; then CP-08 CloudFront smoke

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
| CP-04 | Node.js Realtime Lambda production readiness | **completed + deployed** (realtime stack CREATE_COMPLETE) | CP-00 |
| CP-05 | Production Redis ACLs and compatibility testing | **completed** (2026-12-01; live PASS within Smoke A scope) | CP-03, CP-04 |
| CP-06 | Production artifact builds and validation | **completed** (merged via API/realtime PRs) | CP-02, CP-03, CP-04 |
| CP-07 | AWS deployment and CI/CD | **partially deployed** (realtime CREATE_COMPLETE; API Lambdas invoked for migrate/init; catalog init **blocked** on Redis quota; Redis fix **not** on `main`/prod yet) | CP-05, CP-06 |
| CP-08 | CloudFront API integration | **prepared** (docs + SAM cookie env; owner console wiring + smoke **not** done) | CP-07 |
| CP-09 | Production end-to-end validation | **prepared** (local prod-smoke PASS; live prod smoke **not** done) | CP-08 |

## 3. Established context and decisions

### Repositories

| Repository | Role | Baseline (`main`) |
|---|---|---|
| `battle-arena-api` | Laravel 13, authoritative for rules and battles | `main` includes ConsoleFunction env PR #13; Redis/PokéAPI array-cache + docs on `fix/pokeapi-array-cache-isolation` (**not merged**). API migrate/console were **invoked in production**; treat full CP-07 acceptance as open until post-fix redeploy + catalog COMPLETE + smokes |
| `battle-arena-realtime` | WebSocket transport only; no game logic | Production stack **CREATE_COMPLETE** |
| `battle-arena-web` | React client; static hosting deployed (S3 + CloudFront) | CloudFront `/api*` + `/sanctum*` path routing still **owner console** + smoke pending |
| `battle-arena-mobile` | Expo client | not in scope |
| `battle-arena-infra` | **Docker Compose and documentation only** | Checkpoint/checklist updates on docs branch; no cloud provisioning code |

### Architecture (settled)

- Region `us-east-1`. Laravel on Lambda with Bref v3 behind API Gateway HTTP API; scheduler/artisan as a separate console function.
- Realtime: Node 22 Lambda behind API Gateway WebSocket API, using the existing adapter `src/lambda/`. Laravel invokes it asynchronously (`PVP_REALTIME_DRIVER=lambda`). No Redis Pub/Sub subscriber in production.
- Neon PostgreSQL 16 (Free): pooled connection for the app (`DB_OMIT_SEARCH_PATH=true`), direct connection for migrations only, separate app and migrator users.
- Upstash Redis (Free) over TLS (`rediss://`), one logical database (`REDIS_DB=0`, `REDIS_CACHE_DB=0`), Predis client, prefixes `REDIS_PREFIX=battle-arena:laravel:` and `CACHE_PREFIX=cache:` (Audit §4). Free-tier storage observed at **~250 MB**; bulk PokéAPI HTTP JSON must **not** use Redis (`POKEAPI_CACHE_STORE=array`).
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
- Decided (D7): API docs on locally; production docs require **owner approval** (`API_DOCS_ENABLED`). SAM currently ships `true` after an approved enablement branch — do not flip without approval. Prefer Try-it-out against HTTP API execute-api origin (`OPENAPI_SERVER_URL`), not CloudFront, until CP-08 is verified.

### Owner decisions

| # | Decision | Status | Needed by |
|---|---|---|---|
| D1 | `game.features.pvp` master switch; closed → HTTP 403 `PVP_DISABLED` | **decided** | CP-01 |
| D2 | Compose: Lambda adapter only; persistent server standalone/tests; no parallel Docker envs | **decided** | CP-04 |
| D3 | API routing: `/api/*` and `/sanctum/*` through the existing CloudFront distribution (no new cost; recommended) or custom domains | **decided (path routing on existing distribution)** | CP-07 / CP-08 |
| D4 | Production mail: **Resend Free Tier**; **Mailpit** locally | **decided** | CP-03 |
| D5 | Container image or zip packaging | **decided: zip** (Bref layers + measured `--no-dev` sizes) | CP-06 |
| D6 | AWS SAM with Bref v3 in `battle-arena-api` only | **decided** | CP-02 |
| D7 | API docs on locally; production exposure only with owner approval (`API_DOCS_ENABLED`) | **decided** (template currently enabled — revisit before public launch) | CP-02 |
| D8 | PokéAPI bulk HTTP cache isolated from Upstash (`array` store + targeted purge) | **decided** (code on Redis fix branch; prod redeploy pending) | catalog init |

### Standard test commands (from `battle-arena-infra`, Docker running)

| Check | Command | Last known result |
|---|---|---|
| API tests | `docker compose exec api php artisan test` | **645 passed** (2026-11-30, CP-04 corrective) |
| API static analysis | `docker compose exec api vendor/bin/phpstan analyse --memory-limit=1G` | clean (2026-11-30, CP-04 corrective) |
| Realtime | in `../battle-arena-realtime`: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` | **61 passed**; lint/typecheck/build clean (2026-11-30, CP-04 corrective) |
| End to end | `node scripts/e2e-smoke.mjs` | **27/27** (2026-11-30, CP-04 corrective) |
| Composer audit | `composer audit` (in API) | **0 advisories** (2026-11-30, CP-03 corrective) |
| Realtime SAM | in `../battle-arena-realtime`: `sam validate --lint` | **pass** (2026-11-30, CP-04 corrective) |
| Realtime ACL smoke | `docker cp …/acl-smoke-local.sh` + `docker compose exec redis sh /tmp/acl-smoke.sh` | **OK** on local Redis 7.4 (2026-11-30); Upstash untouched |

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

- **Status:** **completed + corrective review** (2026-11-30). Corrective on realtime **committed and pushed** (`362b9c8`). API presence `f921c49` on branch. **Not merged. Not deployed.**
- **Commits (base):** realtime `d660bbf`; infra `4c891f8` / `06d1c30` / `df51304` / `391d5f7`.
- **Commits (corrective):** realtime `362b9c8`; API presence `f921c49`.
- **Objective and scope:** make the existing Lambda adapter deployable. No deployment. Audit §6.3. Decision D2 applied.
- **Implementation summary (base):** async SSM Redis URL + cache; TLS/timeouts; atomic Lua limits/presence; invitation `status`; SAM WebSocket + IAM + 7-day logs.
- **Corrective review (2026-11-30):**
  1. **SAM:** `IntegrationMethod: POST` on WebSocket Lambda proxy integration; regression test in `tests/unit/samTemplate.test.ts`.
  2. **ACL:** removed `HGET` from presence disconnect Lua (`HINCRBY` only); inventory in `docs/REDIS_ACL_CP04.md`; validated on disposable Compose Redis 7.4 (`scripts/acl-smoke-local.sh`) — Upstash untouched.
  3. **Lambda reliability:** SSM ≤3s + Redis connect ≤3s + ready ≤2s; `disableOfflineQueue`; destroy client on failed bootstrap; reconnect capped at 2.
  4. **Presence visibility:** Laravel reads expiry ZSET via `ZRANGEBYSCORE` (live scores only); logout `ZREM`s expiry. No polling. Laravel remains authoritative for eligibility/busy filtering.
- **Corrective files:** realtime `template.yaml`, handler/client/onlineStore, ACL docs/smoke, tests; api `config/pvp.php`, `PvpOnlineOpponentsService`, `PvpPresenceClearService`, tests; infra checkpoint.
- **ACL for CP-05** (`docs/REDIS_ACL_CP04.md`): realtime §4.2 + `+eval` + `~battle-arena:presence:expiry` (no `+hget`); API §4.1 + `~battle-arena:presence:expiry` + `+zrangebyscore` + `+zrem`.
- **Tests and results (corrective):**

  | Check | Result |
  |---|---|
  | Realtime lint/typecheck/build | clean |
  | Realtime tests | **61 passed** |
  | `sam validate --lint` | **pass** |
  | Local ACL smoke (Compose Redis) | **OK** |
  | API tests | **645 passed** |
  | PHPStan | clean |
  | E2E | **27/27** |

- **Remaining issues / blockers:** **not merged to `main`**. API/realtime/infra feature branches unmerged. Production heartbeat idle unverified; APP_KEY + Resend pending; no deploy.
- **Acceptance criteria:** met for implementation quality; **merge still outstanding**.
- **Next action:** owner merge when ready. CP-05 live smoke does not require merge or deploy.

## CP-05 — Production Redis ACLs and compatibility testing

- **Status:** **completed** (2026-12-01) within documented Smoke A scope. Committed + pushed on feature branches. **Not merged** to `main`.
- **Objective and scope:** prove Upstash ACL compatibility over TLS (Audit §10-A). Predis in existing API Compose container (PHP 8.4); Node on host via `createRedisHandle`.
- **Repository and files:** `REDIS_ACL_CP04.md`; `REDIS_ACL_CP05.md`; `acl-smoke-upstash.php`; `acl-smoke-upstash.mjs`; `acl-smoke-upstash-local-validate.ps1`; `acl-smoke-upstash-live.ps1`.
- **Technical decisions:** temporary `cp05` keys only; no live FLUSH*/KEYS; no shared presence mutation; presence Lua only under local `presence:cp05:*`; ticket key regex before GETDEL; Redis URL via container file + Process stdin (not docker argv); `Console.InputEncoding` UTF-8 without BOM under `powershell -File`.
- **CP-04 ACL additions (installed):** realtime — `+eval`, `~battle-arena:presence:expiry` (no `+hget`); API — `+zrangebyscore`, `+zrem`, `~battle-arena:presence:expiry`.
- **ACL installation (owner):** both final `ACL SETUSER` OK; passwords unchanged; Parameter Store Redis SecureStrings exist.
- **Implementation summary:** host PHP 8.3 vs Composer ≥8.4.1 → Predis executed in API container (PHP 8.4.28); prereqs before credentials; SecureString + cleanup preserved; local disposable validation **PASS**; owner live Upstash smoke **PASS** (2026-12-01).
- **Commits:** API `4127ceb` (URL-file + cleanup); realtime `526cbb5` (live runner, local validate, Node harden, docs); prior smoke/corrective API `01153b0` / realtime `444b9d4` / `362b9c8`; infra completion checkpoint on `feat/cp-04-realtime-lambda`.
- **Tests and results (owner-confirmed live, 2026-12-01):**
  - Local disposable validation: **PASS**
  - Live Predis (container PHP 8.4.28): **PASS**
  - Live Node (`createRedisHandle`): **PASS**
  - TLS + named ACL auth: **PASS**
  - HELLO/AUTH: **PASS**
  - Allowed commands + tested Lua: **PASS**
  - Forbidden command + key-pattern: **PASS**
  - MULTI/EXEC: **PASS**
  - Ticket SET → GETDEL handoff + second redeem nil: **PASS**
  - Overall live Upstash ACL smoke: **PASS**
- **Remaining issues / deferred:**
  - Shared production presence keys **intentionally not exercised**; presence Lua validated on disposable local Redis only.
  - CP-04 (+ CP-05) feature branches still **not merged** to `main`.
- **Acceptance criteria:** positive/negative live smokes pass with TLS; no unexpected denial. **Met** within Smoke A scope (presence coverage limitation documented).
- **Next action:** owner may merge CP-04/CP-05 branches when ready. **Do not start CP-06 until owner explicitly authorizes.**

## CP-06 — Production artifact builds and validation

- **Status:** **completed** (2026-12-01) for engineering validation. Committed/pushed on feature branches. **Not merged. Not deployed.**
- **Objective and scope:** reproducible production zip artifacts under Lambda size limits; no secrets in packages.
- **Technical decisions:** **D5 = zip** (not container/ECR). API `CodeUri: .aws-build/app`; realtime `CodeUri: .aws-build/realtime`.
- **Implementation summary:** hardened `scripts/build-lambda.sh` (+ API zip helper/Docker helper); realtime production staging with `npm ci --omit=dev`; CI `lambda-artifact` jobs; SAM docs updated.
- **Tests and results (2026-12-01):**
  - API package: ~**105–129 MB** unzipped, **~20.3 MB** zip; no `.env` / `tests` / cached `config.php`.
  - Realtime package: **23 MB** unzipped, **~5–6 MB** zip; handler present; no `src`/`tests`.
  - Realtime `samTemplate` unit tests: **3 passed**.
- **Acceptance criteria:** met for local/CI packaging. Deploy still later.
- **Next action:** commit/push when owner authorizes; CP-07 owner deploy after merge.

## CP-07 — AWS deployment and CI/CD

- **Status:** **partially deployed / not accepted** (2026-12-02). Realtime **CREATE_COMPLETE**. API stack has been used for migrate + catalog init workflows (Console/Migrate Lambdas invoked). National catalog init **did not complete**: Upstash Redis capacity quota exceeded from legacy `pokeapi:*` keys. ConsoleFunction guard env **merged** (API PR #13 → `main` `60bd79c`). Empty-DB migrate fixes merged (PR #11/#12). PokéAPI array-cache isolation + purge + docs on `fix/pokeapi-array-cache-isolation` (**not merged**, **not redeployed**).
- **Implementation summary:** OIDC deploy/migrate/init workflows; `CAPABILITY_IAM` + `CAPABILITY_AUTO_EXPAND`; ProductionRuntimeGuard on Api **and** Console; migrator Neon direct URL vs app pooled URL; catalog batches emit `BA_STATUS`; PokéAPI HTTP cache must use `array` store (ADR 2026-12-02).
- **Distinctions:** resources **deployed/invoked** ≠ CP-07 **accepted**. CloudFront API routing and cookie E2E remain unsmoked (CP-08/09). Do not invent paid infra.
- **Remaining blockers (owner):** merge/redeploy Redis fix; owner-approved `cache:purge-pokeapi`; resume init to `BA_STATUS=COMPLETE` + validate; confirm GitHub vars/SSM/OIDC remain correct; execute-api health/catalog smoke. Then CP-08.
- **Acceptance criteria:** not met until post-fix API redeploy, Redis under quota, catalog COMPLETE, execute-api smoke green.
- **Next action:** owner reviews Redis/docs branch; approve commit/PR/deploy/purge/init resume. **Do not deploy without explicit approval.**

## CP-08 — CloudFront API integration

- **Status:** **prepared** (2026-12-01). Console changes blocked on owner.
- **Technical decisions:** **D3 = path routing** on existing distribution; leave `VITE_API_BASE_URL` unset for same-origin.
- **Implementation summary:** `battle-arena-web/docs/CLOUDFRONT_API_INTEGRATION.md`; API SAM `SanctumStatefulDomains` / secure session env; web `AWS_DEPLOYMENT.md` updated.
- **Acceptance criteria:** not met until owner wires behaviours and validates cookie/bearer/SPA.
- **Next action:** owner checklist §4 after API deploy.

## CP-09 — Production end-to-end validation

- **Status:** **prepared** (2026-12-01). Safe local checks run; production URL checks blocked.
- **Implementation summary:** `battle-arena-infra/scripts/prod-smoke.mjs`; `e2e-smoke.mjs` accepts `EXPECT_WS_URL` / `E2E_REMOTE`; cost safeguards in owner checklist §5.
- **Tests and results:** local `prod-smoke.mjs` **PASS** (5/5) while Compose API was up; re-run failed later when Docker Desktop was down (environment, not product regression).
- **Acceptance criteria:** Audit §11 pending live week + production smokes after CP-07/08.
- **Next action:** after deploy + CloudFront, run `API_BASE=https://… node scripts/prod-smoke.mjs` then full Smoke C–E.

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
| 2026-11-30 | CP-04 corrective | SAM `IntegrationMethod: POST`; presence Lua without HGET; local ACL smoke OK; Lambda init budget + offline-queue off; Laravel reads expiry ZSET. Realtime **61** tests; API **645**; PHPStan clean; ACL smoke OK; **E2E 27/27**. API `f921c49`; realtime corrective `362b9c8` pushed. |
| 2026-11-30 | CP-05 | Owner applied both final Upstash ACLs (OK). Initial smokes committed (`ebfac37` / `0d4824e`). |
| 2026-11-30 | CP-05 smoke corrective | Safety fixes (no live FLUSH*/KEYS/shared presence; unique ids; build-before-ticket; sanitized errors; key ACL tests; SecureString runbook). Local disposable validation **PASS**. Commits: API `01153b0`, realtime `444b9d4`. Live Upstash **not run**. CP-05 **not completed**. CP-06 not started. |
| 2026-12-01 | CP-05 final safety | Ticket-key regex before GETDEL; timeouts on negatives/cleanup; connect in try/finally; live runner `acl-smoke-upstash-live.ps1` (complete rediss:// SecureString). Local validation **PASS**. Uncommitted. Live **not run**. CP-05 **not completed**. |
| 2026-12-01 | CP-05 live attempt | Owner authorized SSM read + live smoke. Local validation re-**PASS**. **Blocked:** AWS CLI missing on agent host. No credentials retrieved. Live **not run**. CP-05 **not completed**. CP-06 not started. |
| 2026-12-01 | AWS CLI install | AWS CLI v2 User MSI installed (2.43.1). `sts get-caller-identity` → **NoCredentials**. Live still blocked pending owner auth (`aws login` / SSO). CP-05 **not completed**. |
| 2026-12-01 | CP-05 container runner | Host PHP 8.3 vs Composer ≥8.4.1 → Predis in API Compose container (PHP 8.4); URL via stdin file (no argv); BOM fix for `powershell -File`. Local disposable validation **PASS**. Live **not run** at that step. Uncommitted. |
| 2026-12-01 | CP-05 live PASS | Owner live Upstash smoke **PASS** (Predis container PHP 8.4.28 + host Node; TLS/ACL/HELLO/Lua/denials/MULTI/ticket handoff). Presence shared keys deferred (local-only). Checkpoint + `REDIS_ACL_CP05.md` marked **completed**. CP-06 **not started**. |
| 2026-12-01 | CP-05 commit/push | API `4127ceb`; realtime `526cbb5`; infra checkpoint commit on `feat/cp-04-realtime-lambda`. Pushed. Not merged/deployed. CP-06 **not started**. |
| 2026-12-01 | CP-06–09 prep | D5 zip decided; API/realtime artifacts measured under budget; CI artifact jobs + deploy workflows; CloudFront/Sanctum docs; prod-smoke local PASS. Owner checklist written. AWS resource creation blocked on owner. |
| 2026-12-01 | CP-06–09 commit/push | API `9d77293`; realtime `e7cc0a6`; web `b0a1c3a` (`feat/cp-08-cloudfront-api-docs`); infra checkpoint + checklist on `feat/cp-04-realtime-lambda`. Pushed. Not merged/deployed. |
| 2026-12-01 | PR consolidation | Owner authorized commit/push + PRs for CP-04–09. IAM roles Api/Realtime-Deploy **already exist** (verify only). Deploy workflows remain `workflow_dispatch` only. |
| 2026-12-01 | Realtime CREATE_COMPLETE | Owner reported realtime stack live. API production deploy prep (overrides validator, CAPABILITY_AUTO_EXPAND, guard + docs). **No commit/push/deploy** until owner approval. |
| 2026-12-01 | Empty-DB migrate fix | Fresh Postgres: `migrate:status` “Migration table not found” no longer fails pre-migrate. API PR **#11** (`bbdda2b`). Shared `migrate-aws-api` concurrency. Local tests blocked (PHP/Docker). Not merged/deployed. |
| 2026-12-02 | ConsoleFunction guard env | Catalog init failed: missing `PUBLIC_WS_URL` / realtime function on Console. Fix `fb25e63` adds SAM refs + effective-env tests. **Not deployed.** |
| 2026-12-02 | Upstash Redis quota on catalog init | Root cause: `PokeApiClient` wrote bulky JSON to Redis (`pokeapi:*`, TTL 3600). Fix committed/pushed on `fix/pokeapi-array-cache-isolation` (`b10fb3a` + enums `066df14`). **Not merged; no prod purge/redeploy.** |
| 2026-12-02 | Cross-repo docs sync | Updated API deploy/migrate/serverless/README/ADR/Cursor rules + infra checkpoint/checklist + web CloudFront notes for real architecture, Redis 250 MB, troubleshooting, Swagger. On API Redis branch + infra docs branch. **No commit/push/deploy** until owner approval. |
