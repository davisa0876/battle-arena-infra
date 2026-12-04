# Admin & Dynamic Rules — Implementation Checkpoint (authoritative, cross-repository)

**Last updated:** 2026-12-03
**Initiative:** Battle Arena administration platform inside `76techs-portfolio` + versioned PostgreSQL JSONB gameplay rulesets in `battle-arena-api`.
**Specification:** `docs/BATTLE_ARENA_ADMIN_AND_DYNAMIC_RULES_SPEC_EN.md` (cited below as "spec §N").
**Relationship to other checkpoints:** separate from `docs/aws/AWS_DEPLOYMENT_CHECKPOINT.md` (production operational source of truth). `76techs-portfolio/docs/DEVELOPMENT_CHECKPOINT.md` only references this file.

> Never store secrets, account IDs, bucket/distribution IDs, connection URLs or parameter values here.

## 1. Session protocol

1. Read `76techs-portfolio/AGENTS.md` and, for API work, `battle-arena-api/CLAUDE.md` + `.cursor/rules/`.
2. Read this file; identify the single **approved** checkpoint. Read only the spec sections it cites.
3. Check `git status` / branch in every repository the checkpoint touches; preserve unrelated changes.
4. Execute one checkpoint. Do not repeat ADM-00 audit findings (§4) — verify only what the checkpoint changes.
5. Before stopping: update status table, results, **actually executed** tests, blockers, exact next action, date.
6. No commit, push, merge, deploy, production migration or AWS change without explicit owner approval.

**Statuses:** `pending` · `in progress` · `blocked` · `completed`

## 2. Status overview

| ID | Checkpoint | Status | Depends on | Repos |
|---|---|---|---|---|
| ADM-00 | Read-only audit and implementation plan | **completed** (plan approved 2026-12-03) | — | all (read-only) |
| ADM-01 | Foundation and agent rules | **in progress** — Cursor PASS, Claude Code workspace PASS (2026-12-03); direct repository-level Claude Code check + commit left | ADM-00 | portfolio |
| ADM-02 | Admin auth, MFA, RBAC, session isolation, audit base | **completed** (owner accepted 2026-12-03; committed locally, §10) | ADM-00, D-01..D-04 | api |
| ADM-03 | Ruleset storage and baseline migration | **completed** (owner accepted 2026-12-03; committed locally, §10) | ADM-00, D-05 | api |
| ADM-04 | Provider cutover and snapshots | **implemented locally, pushed on feature branches** — release A `d9ee2b8` (`feat/adm-04-release-a`), release B `d9c6877` (`feat/admin-auth`); CI not run (no PR yet), production blocked by O1 and deploy order | ADM-03 | api |
| ADM-05 | Admin frontend shell and read-only rules API | pending | ADM-01, ADM-02, ADM-03 | portfolio, api |
| ADM-06 | Draft validation, publication, rollback, audit UI | pending | ADM-04, ADM-05 | api, portfolio |
| ADM-07 | End-to-end security and deployment readiness | pending | ADM-06 | all |
| ADM-08 | Owner-approved staged release | pending | ADM-07 + explicit deploy approval | all |
| ADM-09 | Optional later product operations | pending | ADM-08, separate approval each | api, portfolio |

## 3. Repository baseline (recorded 2026-12-03, ADM-00)

| Repo | Branch | HEAD | Local changes |
|---|---|---|---|
| `battle-arena-api` | `fix/halve-trainer-xp-curve` (2 commits ahead of `main`, unmerged) | `cf626e1` | clean |
| `battle-arena-infra` | `feat/http-errors-avatar-limits` | `ec41660` | 4 untracked docs (spec, web infra doc, `docs/aws/CURRENT_STATE.md`, `HANDOFF.md`) + this file |
| `battle-arena-web` | `feat/http-errors-avatar-limits` | `4ab4096` | clean |
| `76techs-portfolio` | `main` | `57a50cc` | untracked `AGENTS.md`, `CLAUDE.md`, `.cursor/`, `docs/` (CP-00, not committed) |

Re-verify before each checkpoint; record drift here.

**Drift 2026-12-03 (ADM-03):** `origin/main` is `732837d` (PRs #15–#20, including the XP curve and request-ID work). Local `main` is still the stale `d62b966`. `feat/admin-auth` was moved from `d62b966` to `732837d` (it had no commits; one conflict in `bootstrap/app.php`, resolved keeping both sides; `AssignRequestId` also added to the `admin` group). `fix/halve-trainer-xp-curve` (local and remote) has **no commits missing from `origin/main`**: it is obsolete and was not deleted.

## 4. ADM-00 audit findings (do not rediscover)

### 4.1 API auth and routing
- Laravel 11-style `bootstrap/app.php`: single `routes/api.php` (133 lines, flat, no `player/` split), `statefulApi()` (Sanctum SPA cookies), `HandleCors` + `SetLocale` prepended to `api` group, JSON 401 for `api/*`.
- One guard `web` (session driver, `users` provider); Sanctum `guard => ['web']`, `expiration => null`. Session: driver `database` (env), cookie/domain/secure/same_site from env, default `lax`, path `/`.
- CORS: `paths ['api/*','sanctum/csrf-cookie']`, `supports_credentials: true`, origins from env allowlist.
- Player routes: public catalog/rules/players/avatars; throttled auth; `auth:sanctum` group; PvP behind `EnsurePvpEnabled`.
- Packages: `laravel/sanctum ^4`. **No MFA/TOTP or RBAC package installed** (no fortify/google2fa/spatie).
- Implication: admin needs its own guard + provider (`admin_users`), **distinct session cookie name**, and must not be reachable via `auth:sanctum` (Sanctum checks guard `web` only — keep it that way). `/sanctum/csrf-cookie` is shared; admin CSRF bootstrap must be decided (D-02).

### 4.2 Gameplay configuration inventory (`config/game.php` top-level keys)
`rules_version`, `progression`, `selection`, `battle`, `pve`, `starters`, `features`, `avatar`, `frontend`, `rate_limits`.
- **Candidate ruleset (mutable game design):** `progression`, `selection`, `battle` (eligibility, rewards, combat), `pve` (difficulties, opponents, combat values), `starters`.
- **Stays in env/config (operational):** `features` (incl. PvP master gate), `avatar`, `frontend`, `rate_limits`, `pve.mvp_move_slugs` import control (audit in ADM-03).
- Readers (21 files): `PveRulesProvider`, `GameRulesService`, `BattleRewardPolicy`, `BattleEligibilityPolicy`, `CreatureSelectionPolicy`, `TrainerProgressionService`, `CreatureAcquisitionService`, `CatalogSelectionPresenter`, `CreatureCombatPreviewService`, `PvpCombatService` (direct `config('game.battle.pvp_min_trainer_level')`), `PvpLobbyException`, `PvpFeatureGate`, `SeedCombatDataService`, `SelectStarterRequest`, `OwnedCreatureResource`, plus operational-only readers (`AppServiceProvider`, avatar, email, `ProductionRuntimeGuard`).
- Most services receive `Illuminate\Contracts\Config\Repository` by DI → a typed `GameRulesProvider` can replace it with low call-site churn. Direct `config()` calls in `PvpCombatService`, `PvpLobbyException`, `SelectStarterRequest`, `OwnedCreatureResource` must be migrated explicitly.

### 4.3 Snapshot and fairness gaps (high priority for ADM-04)
| Area | Current state | Gap |
|---|---|---|
| PvE combat rules | `pve_battles.rules_version` + nullable `rules_snapshot` (added later) | Legacy rows with `NULL` snapshot need explicit baseline mapping |
| PvE rewards | No reward snapshot; `BattleRewardService` → `BattleRewardPolicy::xpFor()` reads **live config at settlement** | A publish between start and finish changes the reward. Must add pinned reward snapshot/ruleset ID |
| PvP combat | `rules_version`, `rules_snapshot` (not null) | OK |
| PvP rewards | `reward_snapshot` stored at start but **never read**; `PvpBattleTerminalService` settles through live `xpFor()` | Settlement must use the snapshot |
| Type chart | `type_effectiveness` keyed by `ruleset` string = `rules_version` (`pve-0.2`); `SeedCombatDataService` upserts rows in place | Not immutable; `chart()` reloads by version string, not frozen per match |
| Progression | Curve derived live from config | Curve changes retro-affect levels (spec §9.3) — keep read-only |

### 4.4 Baseline values
- Spec §3 values (`rules_version 4.2.0`, `xp_increment_per_level 50`) match the **unmerged** branch `fix/halve-trainer-xp-curve`; `main` still has `4.1.0` / `100`. The ruleset baseline is blocked on which one is production truth (D-05).
- Known hazard (spec §3): `BattleRules::defaults()` vs effective config (random damage min 0.9 vs 1.0) and key renames in `PveRulesProvider` (`success_chance`→`dodge_chance`, `per_ten_power`→`per_step`).

### 4.5 Tests and quality gates (inventory only — not executed in ADM-00)
- API: 88 `*Test.php` (Feature + Unit), `phpstan.neon.dist`, PHPUnit on **SQLite in memory**. JSONB, row-locking and concurrent-publish tests need a real PostgreSQL test path (compose `postgres`) — new test setup to approve in ADM-03.
- Existing relevant tests: `tests/Feature/CorsAndSanctumConfigTest.php`, `Game/`, `Pve/`, `Pvp/`, `Progression/`, `OpenApi/`.
- Commands (spec §13): `docker compose exec api php artisan test`, `docker compose exec api vendor/bin/phpstan analyse --memory-limit=1G`, `node scripts/e2e-smoke.mjs`.
- Portfolio: no test runner, no linter; gate is `npm run build` (vue-tsc + vite + prerender).

### 4.6 Portfolio integration points
- `src/router/index.ts`: all views imported eagerly; `createWebHistory`; no guards. Admin tree must be a lazy `() => import()` child tree with its own layout.
- `src/main.ts`: `vue-gtag` `pageTracker: { router }` tracks every route → must exclude `/admin/**`; global meta/canonical setter → admin must set `noindex`.
- `scripts/prerender.mjs`: explicit `staticPages` list + blog posts → admin is excluded by default; keep it so and add an assertion.
- `public/sitemap.xml` static; `public/robots.txt` → add `Disallow: /admin` (discovery only).
- AdSense script + GA on the same origin = third-party script in admin origin → CSP and shared-origin risk review (D-01).
- Deploy: `deploy.yml` syncs `dist/` to S3 and uploads extensionless HTML copies of each prerendered `index.html`; CloudFront distribution behaviours, SPA fallback/error responses and response headers are **not in any repo** → owner console verification needed (D-03).

### 4.7 Local environment
`battle-arena-infra/compose.yaml`: postgres `:5432`, redis, minio, mailpit, api (Bref), console, realtime, gateway `:8000`, web `:3000`. Admin local dev: portfolio `vite` dev server with a same-origin proxy (`/api/admin` → `http://127.0.0.1:8000`) in `vite.config.ts` — no compose change needed.

### 4.8 Cost
No new AWS resource is required by the plan. Added load: small admin request volume on existing Lambda/API GW; a few small PostgreSQL tables; one CloudFront behaviour on the existing portfolio distribution (no extra cost class). No Redis rules cache initially.

## 5. Architectural decisions

Approved (spec §2, owner-confirmed): ADM-D01..D10 — admin module in `76techs-portfolio` at `/admin`; Laravel modular monolith; `/api/admin/*` dedicated stack; PostgreSQL JSONB rulesets; PHP authoritative; immutable published rulesets pinned per match; dedicated admin identity/MFA/RBAC/audit; reuse hosting; preserve compose; single `AGENTS.md`.

Proposed in ADM-00 (need owner approval):
| ID | Proposal |
|---|---|
| P-01 | Admin guard `admin` (session driver) + `admin_users` provider; separate session cookie (e.g. `ba_admin_session`) via an admin-only middleware group that swaps session config **before** `StartSession`; admin routes **not** in the `statefulApi` Sanctum path. |
| P-02 | MFA: TOTP via a maintained package (candidate `pragmarx/google2fa` + encrypted secret, hashed one-time recovery codes). New dependency → approval. |
| P-03 | RBAC: own small tables (`admin_roles`, `admin_permissions`, pivots) + Gates/Policies, deny by default; no spatie package unless preferred. |
| P-04 | Rules provider: `GameRulesProvider` interface with `ConfigGameRulesProvider` (current behaviour) and `DatabaseGameRulesProvider`; request-scoped memo; switch via env flag during parity, removed after cutover. |
| P-05 | Rewards pinned at match start for **both** modes; settlement reads the pinned snapshot; legacy rows without snapshot use an explicit baseline-version map. |
| P-06 | Type chart: rows become immutable per chart version (`ruleset` value never re-upserted after publication); new chart = new version string. |
| P-07 | Portfolio admin as lazy route tree under `src/admin/**` (spec §10.1 layout), own fetch-based client with `credentials: 'include'`, CSRF header, `AbortController`; no Pinia/Axios. |
| P-08 | API tests needing JSONB/locks run against compose PostgreSQL via a separate PHPUnit group/config; default suite stays SQLite. |

## 6. Open owner decisions (blocking where noted)

| # | Decision | Blocks |
|---|---|---|
| D-01 | Accept same-origin `76techs.com/admin` with GA/AdSense present on public pages (admin pages load neither; CSP added for `/admin`)? Or plan `admin.76techs.com` later. | ADM-02 cookie design, ADM-07 |
| D-02 | Admin CSRF bootstrap: dedicated `GET /api/admin/csrf-cookie` with admin session (recommended) vs shared Sanctum endpoint. | ADM-02 |
| D-03 | Owner provides (privately, not in Git) the current portfolio CloudFront behaviours/error responses/response-headers policy, so the `/api/admin/*` and `/admin/*` routing can be designed. | ADM-07 |
| D-04 | Approve new dependencies: TOTP package (P-02); optionally RBAC package (P-03). | ADM-02 |
| D-05 | Is `fix/halve-trainer-xp-curve` (4.2.0, increment 50) to be merged/deployed before the baseline is captured? | ADM-03 |
| D-06 | Initial role set (Super Admin / Game Designer / Support per spec §7.3) and English-first admin UI with i18n keys. | ADM-02, ADM-05 |
| D-07 | Add Vitest + Vue Test Utils to the portfolio for admin unit/component tests (and optionally Playwright for E2E). | ADM-05 |

**Resolved 2026-12-03 (owner):** D-01 same-origin `/admin`; D-02 dedicated `GET /api/admin/csrf-cookie`; D-04 `pragmarx/google2fa` only, RBAC in-house; D-06 three roles (Super Admin, Game Designer, Support), English-first UI with i18n keys. Still open at that time: D-03, D-07.

**D-05 resolved 2026-12-03 (owner):** current `main` is the authoritative baseline for the initial PostgreSQL ruleset; do not merge the old branch to capture it; preserve main's effective gameplay, no balance changes, no XP/level recalculation, existing battle snapshots preserved, parity regression tests required. Verified: baseline = `origin/main` `732837d` (rules `4.2.0`, combat `pve-0.2`, XP increment 50). §4.4 describes the stale local `main` and is superseded.

**D-03 resolved 2026-12-03 (owner):** reuse the existing 76techs CloudFront distribution; route `/api/admin/*` to the existing Laravel API with caching disabled and secure forwarding of session and CSRF data. Documentation only: `docs/ADMIN_CLOUDFRONT_ROUTING_PLAN.md`. No AWS change.
**D-07 resolved 2026-12-03 (owner):** Vitest + Vue Test Utils approved for `76techs-portfolio`; choose versions compatible with the current Vue/Vite/TypeScript stack and install only in the frontend checkpoint (ADM-05). Nothing installed yet. All decisions D-01..D-07 are now resolved.

## 7. Checkpoint definitions

### ADM-00 — Read-only audit and implementation plan
- **Status:** completed 2026-12-03. Owner approved the plan (§5 proposals P-01..P-08 accepted as the working design). Decisions D-01..D-07 remain open and are resolved at the checkpoint they block (§8).
- **Scope:** audit §4, plan §5–§7, this file, portfolio checkpoint reference. No code, migrations, installs or AWS changes.
- **Acceptance:** repos/branches recorded; routes/auth, rule inventory, snapshot gaps, test baseline, edge options, cost risks documented; owner approves plan and answers D-01..D-07 (or defers non-blocking ones).
- **Files:** this file; `76techs-portfolio/docs/DEVELOPMENT_CHECKPOINT.md`.
- **Tests:** none (documentation only).

### ADM-01 — Foundation and agent rules
- **Done by portfolio CP-00:** `AGENTS.md`, `CLAUDE.md` (`@AGENTS.md`), `.cursor/rules/00-agents.mdc`.
- **Remaining:** add admin-module section to `AGENTS.md` (layout P-07, API/infra spec pointers, real commands); verify loading in fresh Claude Code (`/memory`) and Cursor sessions; owner commits.
- **Acceptance:** both tools load the rules; admin layout approved; no new repo.
- **Result (2026-12-03):** `AGENTS.md` gained §11 Commands (real `npm` scripts; API compose commands) and §12 Battle Arena administration module (P-07 layout under `src/admin/`, lazy routes, single `fetch` client, in-memory auth state, prerender/sitemap/robots/analytics/AdSense exclusions, required UI states, `admin.*` i18n keys, dev-only Vite proxy, multi-repo workspace note). Layout approved with the ADM-00 plan (P-07).
- **Files modified:** `76techs-portfolio/AGENTS.md`, `76techs-portfolio/docs/DEVELOPMENT_CHECKPOINT.md`, this file. No source code changed.
- **Checks executed:** static only — `@AGENTS.md` import present in `CLAUDE.md` and `.cursor/rules/00-agents.mdc` (`alwaysApply: true`); every path referenced in §12 exists; no secrets/identifiers in instruction or checkpoint files. `npm run build` not run (no source change).
- **Not verifiable by the agent:** no `claude` or `cursor-agent` CLI on PATH, so a fresh-session load could not be run. Owner check: (1) open Claude Code in `76techs-portfolio`, run `/memory` — `CLAUDE.md` and imported `AGENTS.md` must be listed; (2) open the folder in Cursor, Settings → Rules — `00-agents` (Always) and `AGENTS.md` must appear; ask either tool "what is §12 of AGENTS.md about?".
- **Verification attempt (2026-12-03):** not satisfied. A session started in the parent workspace and continued from a summary had auto-loaded only the agent memory index; no `AGENTS.md` or `CLAUDE.md`. The check still needs a new session opened in `76techs-portfolio`, and Cursor.
- **Workspace routing (2026-12-03, owner decision):** each repository stays autonomous. The parent folder got a routing-only `AGENTS.md` (+ `CLAUDE.md` import), unversioned because the parent is not a git repository; no repository file changed. ADM-01 remains pending until loading is verified in a fresh session opened directly in `76techs-portfolio` (that session may also load the parent routing file).
- **Verification results (2026-12-03, owner-run fresh sessions):**
  - Cursor, opened in `76techs-portfolio`: **PASS** — `00-agents.mdc` applied automatically; `AGENTS.md` loaded as the canonical engineering instructions; stack, checkpoint protocol and Git/deployment restrictions recognized.
  - Claude Code, workspace level (`C:\FREELANCE\games`): **PASS** — parent `CLAUDE.md` and imported routing `AGENTS.md` loaded automatically. (A first attempt earlier the same day failed because the parent files did not exist yet.)
  - Claude Code, opened directly in `76techs-portfolio`: **pending** — the only check left, then owner commit.
- **Observation:** the parent workspace `C:\FREELANCE\games\.cursor/rules/aws-deployment-checkpoint.mdc` is always-applied when Cursor opens the parent folder and points to the AWS checkpoint only; left unchanged (outside the portfolio repo). `AGENTS.md` §12 tells agents which checkpoint governs admin work.

### ADM-02 — Admin auth, MFA, RBAC and session isolation (api)
- **Status:** completed. Owner accepted 2026-12-03 after re-verification on current main (see below). The test results first listed here were taken on the stale base.
- **Branch:** `battle-arena-api` `feat/admin-auth`, created from `main`, now based on `origin/main` `732837d` (see §3 drift note). Uncommitted.
- **Delivered:** `admin` guard/provider; `admin` middleware group for `/api/admin/*` outside `api` (config swap before `StartSession`, cookie `ba_admin_session`, path `/api/admin`, HttpOnly, SameSite=Strict; strict CSRF header, token in JSON; `no-store`); two-step login with TOTP enrolment, replay protection, one-time hashed recovery codes; idle 30 min / absolute 8 h; revocation via `session_version`; RBAC (3 roles, 9 permissions, `admin.permission:*`); append-only redacted audit; `admin:create`, `admin:disable`, `admin:reset-mfa`; 5 locales; `ADMIN_ENABLED` gate (default false). Contract and operations: `battle-arena-api/docs/ADR_2026_12_03_ADMIN_AUTH.md`.
- **Dependency (D-04):** `pragmarx/google2fa ^9.1` (+ `paragonie/constant_time_encoding`). `composer.lock` diff is larger than the addition because the local Composer dropped `published-time` fields; no existing package version changed in the lines inspected. Local `api` and `console` images rebuilt.
- **Modified:** `.env.example`, `composer.json`, `composer.lock`, `bootstrap/app.php`, `config/auth.php`, `app/Providers/AppServiceProvider.php`.
- **Added:** `config/admin.php`, `routes/admin/auth.php`, `app/Domain/Admin/**`, `app/Application/Admin/**`, `app/Http/{Controllers/Api/Admin,Middleware/Admin,Requests/Admin,Resources/Admin}/**`, `app/Console/Commands/Admin*Command.php`, `database/migrations/2026_12_03_100000_create_admin_identity_tables.php`, `lang/*/admin.php`, `tests/Feature/Admin/**`, `tests/Support/ActsAsAdminBrowser.php`, the ADR.
- **Tests executed (Docker `api`, PHP 8.4):**
  - Full `php artisan test`: 696 passed, 4 failed, 2 warnings. Failures: `PokeApiCachePurgeServiceTest` (1, TypeError: Mockery double vs Redis `Connection` type) and `RunAwsMigrationsScriptTest` (3, wrapper script missing under `storage/framework/testing`; probably the read-only container). Not run against `main` to confirm they pre-exist.
  - After adding a logout-independence test: `tests/Feature/Admin` + `CorsAndSanctumConfigTest` + `LangParityTest`: 31 passed. Full suite not rerun after that test-only addition.
  - PHPStan: 7 errors, all outside admin code (catalog batch commands' nullsafe notices; one unmatched ignore pattern for `CombatMovesImportService`).
  - Pint `--test` on admin and touched files: clean after fixing 2 files.
  - Disposable PostgreSQL database: migrate, rollback of the admin migration, re-migrate succeeded; database dropped. The developer database was **not** migrated.
  - `route:list --path=api/admin`: exactly 5 routes. `e2e-smoke.mjs` not run.
- **Re-verified 2026-12-03 on `732837d`:** PHPStan reports no errors; the earlier 7 errors and the Redis purge test failure came from the stale base. The remaining script/workflow test failures are local-container mounts only (see ADM-03 results).
- **Open items:** step-up re-auth (ADM-06); non-interactive production provisioning path for the first admin (ADM-07); mass-assignment/IDOR tests apply once ID-based admin endpoints exist (ADM-05/06).
- **Files:** `bootstrap/app.php`, `config/auth.php`, `config/session.php` (or admin session config), `routes/api.php` (+ `routes/admin/*.php`), `app/Http/Controllers/Api/Admin/Auth/*`, `app/Http/Requests/Admin/*`, `app/Http/Resources/Admin/*`, `app/Http/Middleware/Admin*`, `app/Application/Admin/Auth/*`, `app/Application/Admin/Audit/*`, `app/Models/AdminUser.php` (or domain equivalent), migrations `admin_users`, roles/permissions, `admin_audit_logs`, Artisan `admin:create` (interactive secret input), `lang/*/admin.php`.
- **Acceptance:** login → MFA → `me` → logout; pre-MFA denied on privileged routes; throttling; separate cookie; disabled admin revoked; audit with redaction; last-super-admin protection; `route:list` shows no unintended public admin route.
- **Tests:** player session/token cannot reach `/api/admin/*`; admin session cannot reach player routes; CSRF required; session fixation/rotation; logout independence; RBAC deny-by-default; mass assignment/IDOR; existing `CorsAndSanctumConfigTest` and full suite + PHPStan green.

### ADM-03 — Ruleset storage and baseline migration (api)
- **Files:** migrations `game_rulesets`, `game_ruleset_active`; `app/Domain/GameRules/*` (typed `GameRuleset` DTO, schema v1, validator); idempotent baseline seeder/command that never overwrites an existing active pointer; PostgreSQL test config (P-08).
- **Acceptance:** baseline payload equals effective `config/game.php` values (all candidate keys, nulls included, key mapping documented); public vs combat vs schema vs revision versions distinct; fresh + upgrade + re-run safe.
- **Tests:** parity test config → payload → typed object; immutability of published rows; unique active pointer; re-run idempotency.

- **Result (2026-12-03):** in `battle-arena-api` `feat/admin-auth` (uncommitted, on top of ADM-02; ruleset actor columns reference `admin_users` and the seeder writes to the admin audit log). Gameplay still reads `config/game.php`; no route, balance, player or battle change.
- **Delivered:** additive migration `2026_12_03_200000_create_game_ruleset_tables.php` (JSONB `game_rulesets`, one `game_ruleset_active` pointer per scope, pgsql + sqlite immutability triggers); `app/Domain/GameRules/**` (typed `GameRuleset`, schema v1 validator, models, enums); `app/Application/GameRules/**` (idempotent `BaselineRulesetSeeder`, verified reader); `game-rules:seed-baseline [--check]`; audit action `rules.baseline_published`. Mapping and operations: `battle-arena-api/docs/ADR_2026_12_03_GAME_RULESETS.md`.
- **Mapping decision:** `pve.version_group`, `pve.learn_methods`, `pve.mvp_move_slugs` stay in config (import controls); `rules_version` and `pve.rules_version` are columns.
- **Tests added:** `tests/Feature/GameRules/{BaselineRulesetTest,RulesetImmutabilityTest}.php`, `tests/Postgres/GameRulesetPostgresTest.php`, `tests/Support/AssertsRulesetParity.php`.
- **Tests executed (Docker, PHP 8.4):**
  - Full `php artisan test` with `scripts/` and `.github/` mounted: 734 passed, 3 failed, 2 warnings. The 3 failures (`RunAwsMigrationsScriptTest`) need a writable `storage/framework/testing`; that file rerun with it mounted: 4/4 passed. Without those mounts (plain `docker compose exec`) 4 tests fail for missing files.
  - `vendor/bin/phpunit tests/Postgres` against a disposable database: 3 tests, 37 assertions passed (JSONB parity, fresh install, upgrade of populated tables including a null legacy snapshot, rerun, triggers); database dropped. Not in the default suite or CI.
  - PHPStan: no errors. Pint `--test` on ADM-03 files and `bootstrap/app.php`: passed.
  - `e2e-smoke.mjs` not run. Developer database **not** migrated or seeded.
- **Carried to ADM-04:** run `game-rules:seed-baseline --check` before cutover; type chart not yet immutable and chart/creature references not validated; concurrent publication belongs to ADM-06.
### ADM-04 — Provider cutover and snapshots (api)
- **Files:** `GameRulesProvider` + implementations, `PveRulesProvider`, `GameRulesService`, `BattleRewardPolicy`, `BattleRewardService`, `BattleEligibilityPolicy`, `CreatureSelectionPolicy`, `TrainerProgressionService`, `CreatureAcquisitionService`, `CatalogSelectionPresenter`, `CreatureCombatPreviewService`, `PvpCombatService`, `PvpBattleTerminalService`, `StartPveBattleService`, `CompletePveBattleService`, `AbandonPveBattleService`, `SeedCombatDataService`, `SelectStarterRequest`, `OwnedCreatureResource`, `PvpLobbyException`; additive migration for PvE reward snapshot / ruleset id on `pve_battles` and `pvp_battles`.
- **Acceptance:** `GET /api/game/rules` byte-compatible; rewards settled from pinned snapshot in both modes; legacy null snapshots mapped explicitly; chart pinned; progression unchanged; fail-closed on invalid active rules for new matches.
- **Tests:** config-vs-DB parity both modes; publish between start and finish does not change outcome/reward; legacy rows; OpenAPI contract; deterministic combat tests unchanged.
- **Plan (approved by the owner 2026-12-03; release A implemented locally, results in its §13):** `ADM_04_PLAN.md`; recommendations accepted for O1–O8. Pending owner input for O1: read-only count of production `type_effectiveness` rows per `ruleset`.
- **Release A validation (2026-12-03, later session):** on `feat/admin-auth` (HEAD `0fc2726`, release A uncommitted). Executed: full suite 751 passed / 4 warnings / 0 failed; PostgreSQL tests 5/5 with `--fail-on-skipped` (disposable database, dropped); PHPStan clean; Pint: one pre-existing finding in unchanged lines; local coverage (O8) Domain+Application 93.11% ≥ 92%. Not executed: CI, `e2e-smoke.mjs`, any deploy or migration of the developer or production database. Details in `ADM_04_PLAN.md` §13.

### ADM-05 — Admin frontend shell and read-only API (portfolio + api)
- **Files (portfolio):** `src/router/index.ts` (lazy `/admin` tree), `src/main.ts` (exclude admin from gtag, noindex), `src/admin/**` (layout, auth, services/adminApi.ts, products/battle-arena/{dashboard,game-rules}), `src/locales/{en,pt}.json` (admin keys), `public/robots.txt`, `vite.config.ts` (dev proxy only), `scripts/prerender.mjs` (assert no `/admin`).
- **Files (api):** `GET /api/admin/dashboard`, `GET /api/admin/game-rules`, `GET /api/admin/game-rules/{id}` + resources.
- **Acceptance:** login/MFA/logout via local proxy; list/detail of versions; public build/prerender output unchanged except robots; admin chunk not loaded on public pages; no GA hit on admin routes.
- **Tests:** `npm run build`; prerender output diff; admin unit tests if D-07 approved; API feature tests for permissions.

### ADM-06 — Draft, validation, publication, rollback, audit (api + portfolio)
- **Acceptance:** typed editor (no raw JSON as normal flow); optimistic concurrency (409); validate endpoint; publish with reason + MFA step-up, atomic pointer switch, audit; rollback = new revision; progression fields read-only; bounded patch payloads (WAF body limit).
- **Tests:** invalid values rejected; concurrent publish; duplicate publish idempotency; rollback diff; audit content without secrets; UI states (conflict, expired session, forbidden).

### ADM-07 — Security and deployment readiness
- **Acceptance:** full API suite + PHPStan + e2e smoke; portfolio build; CloudFront change plan (`/api/admin/*` no-cache to existing API origin, `/admin/*` SPA fallback scoped, `no-store`); CSP for admin; backup/restore + rollback runbook; cost delta documented; owner production checklist.

**Mandatory production-readiness requirements (owner, 2026-12-03).** ADM-07 cannot be completed while any is open. Background: `ADMIN_CLOUDFRONT_ROUTING_PLAN.md`.

| # | Requirement | Status |
|---|---|---|
| R1 | Prevent or securely control direct administrative API Gateway access that bypasses the CloudFront WAF. | implemented locally (§13); AWS verification pending |
| R2 | Validate trusted proxy configuration and reliable client IP identification without trusting spoofable headers. | implemented locally (§13); AWS verification pending |
| R3 | Preserve API 403 and 404 responses without SPA HTML rewriting. | edge function and plan ready; distribution error pages unverified (release blocker) |
| R4 | Keep `ADMIN_ENABLED` disabled in production until explicitly approved by the owner. | standing |
| R5 | Verify the existing 92% Domain+Application coverage requirement. | met locally: 93.35% lines (§13) |
| R6 | Verify that the PostgreSQL integration CI job runs successfully with no skipped tests. | met: `postgres-rulesets` (`--fail-on-skipped`) passed on PRs #22 and #21 (§15) |
| R7 | Investigate and document the five test warnings (three script test files). | addressed in release A (§11) |
| R8 | Validate administrative session isolation, CSRF, MFA and RBAC through the production-equivalent request path. | covered by tests of the simulated edge path; real CloudFront path pending |
| R9 | Document secure first-administrator provisioning compatible with AWS Lambda. | implemented and documented (§13) |

### ADM-08 — Staged release (explicit deploy approval only)
- Schema → backend (admin gated) → static frontend → read-only admin smoke → controlled publish smoke if approved. Player smoke at each step.

### ADM-09 — Later operations
- Catalog, moves, players, battles, events, metrics — each separately scoped and approved.

## 8. Blockers

- ADM-01: Cursor and workspace-level Claude Code passed; a fresh Claude Code session opened directly in `76techs-portfolio` is still unverified.
- ADM-05 depends on ADM-01.
- ADM-07: requirements R1–R9 in §7.
- Push, merge and deploy are not approved.

## 9. Exact next action

Owner reviews ADM-04 release A and decides whether to commit it. Owner supplies the read-only production `type_effectiveness` count per `ruleset` (O1) before any release. Release B (`ADM_04_PLAN.md` 04.2 onwards) must not be merged before release A is deployed and migrated. No push, merge, deploy or production migration. ADM-01: only a fresh Claude Code session opened directly in `76techs-portfolio` remains, then the owner commits.

## 10. Consolidation of ADM-02 + ADM-03 (2026-12-03)

**Changes**
- `RunAwsMigrationsScriptTest` writes to the system temp directory (the local container's code tree is read-only).
- `battle-arena-infra/compose.yaml` mounts the API `scripts/` and `.github/` read-only, so the standard test command sees current files.
- `battle-arena-api/.github/workflows/ci.yml`: new `postgres-rulesets` job (`tests/Postgres --fail-on-skipped`, throwaway service database); guarded by `tests/Unit/Workflows/CiRulesetPostgresJobTest.php`. `deploy-aws.yml` runs only after CI succeeds, so this job also gates deploys.
- `composer.lock` rebuilt as `HEAD` plus `pragmarx/google2fa` and `paragonie/constant_time_encoding` (and the content hash); the earlier removal of `published-time` fields and plugin API downgrade are gone. Images rebuilt from it.

**Review:** `origin/main` `732837d` is the branch HEAD (0 ahead, 0 behind; all work uncommitted). Pattern scan of changed files found no credentials; `.env` is ignored; `.env.example` adds only the admin switches; `config/game.php` is unchanged.

**Verification executed**
- `docker compose exec api php artisan test`: exit 0, 735 passed, 5 flagged with warnings, 0 failed (warnings come from error-suppressed calls in three script tests).
- ADM-02-only file set in an isolated copy: 709 passed, 5 warnings, 1 failure caused by `.github` missing from the exported copy; that workflow test passed once it was added. PHPStan not run on the subset.
- `tests/Postgres --fail-on-skipped`: 3 passed (disposable database, dropped). PHPStan: no errors. Pint on 65 changed PHP files: passed. The new CI job has not run on GitHub.
- Local development database (`host=postgres`, backed up first): applied `catalog_import_checkpoints`, admin and ruleset migrations; `--check` before seeding failed as expected, seed created revision 1 (4.2.0 / `pve-0.2`), `--check` passed, reseed changed nothing. Fingerprints of users, progress, XP events, owned creatures, PvE/PvP battles and type chart unchanged; `GET /api/game/rules` byte-identical; admin surface still 404; no admin account created.
- `node scripts/e2e-smoke.mjs`: 27/27 passed (creates throwaway `e2e` accounts in the local database). `--turn-timeout` scenario not run.

**Local commits (2026-12-03, owner authorized; nothing pushed)**

| # | Repository | Branch (base) | Hash | Message |
|---|---|---|---|---|
| 1 | `battle-arena-api` | `feat/admin-auth` (`origin/main` `732837d`) | `b8e17aa` | `test: write migration script test files to the system temp directory` |
| 2 | `battle-arena-api` | `feat/admin-auth` | `5035532` | `feat(admin): add administrator authentication, MFA, roles and audit log (ADM-02)` |
| 3 | `battle-arena-api` | `feat/admin-auth` | `53b0be7` | `feat(rules): add versioned gameplay ruleset storage and baseline seeding (ADM-03)` |
| 4 | `battle-arena-api` | `feat/admin-auth` | `0fc2726` | `ci: run PostgreSQL ruleset integration tests` |
| 5 | `battle-arena-infra` | `feat/admin-platform-infra` (`origin/main` `c064018`) | `91363ca` | `chore(compose): mount API scripts and workflows for tests` |
| 6 | `battle-arena-infra` | `feat/admin-platform-infra` | `d7c982c` (recorded after the commit; this line is the only uncommitted edit) | `docs(admin): add admin specification, checkpoint and CloudFront routing plan` |
| 7 | `76techs-portfolio` | `feat/admin-platform` (`main` `57a50cc`) | `4cbe127` | `docs: add engineering rules and development checkpoint` |

`feat/admin-platform-infra` starts at `origin/main`, whose tree equals the earlier `feat/http-errors-avatar-limits` head (already merged), so no unmerged HTTP error or avatar work is carried. Not committed, left in place: `docs/AWS_WEB_INFRASTRUCTURE_AND_CICD_EN.md`, `docs/aws/CURRENT_STATE.md`, `docs/aws/HANDOFF.md`. The obsolete `fix/halve-trainer-xp-curve` branch is kept. No suite was rerun for committing; the committed files are those verified above.

## 11. Autonomous session 2026-12-03 (owner authorization: local work, feature branches, no merge/deploy/production)

### ADM-01
Cursor PASS and Claude Code workspace-level PASS recorded in §7 (ADM-01). The direct `76techs-portfolio` Claude Code check cannot be run from inside a session of this tool; **manual verification outstanding** (open Claude Code in `76techs-portfolio`, run `/memory`). It blocks nothing.

### ADM-04 release A — completed and validated
- Local development database backed up (`pg_dump -Fc`, kept outside the repositories), migrated; row fingerprints of users, XP events, owned creatures, progress, PvE/PvP battles and type chart identical before and after. `game-rules:seed-baseline --check` passes. `GET /api/game/rules` unchanged.
- Rehearsed on a restored copy: sealing (`pve-0.1` and `neutral`), importer insert-only and idempotent (`pve-0.2` sealed on first run, 120 rows, second run writes nothing), UPDATE/DELETE/INSERT refused on sealed charts, version rows immutable.
- **Defect found and fixed:** `TRUNCATE type_effectiveness` bypassed the row triggers. Added statement-level `BEFORE TRUNCATE` guards on both tables (migration, `down()` and PostgreSQL test updated); local database re-migrated.
- Warnings: the four warnings came from `@`-suppressed probes in two script tests (`proc_open` of Windows-only bash paths, `unlink` of a missing file). Fixed in the tests; warnings are gone. The remaining warning seen once in the full suite did not recur (to be watched; the GD avatar test skips where GD is missing).
- Pint: files touched by ADM-04 are clean except pre-existing debt (`CombatMovesImportService` closure captures, `CombatLogBuilder`, `StartPveBattleService`/`PvpCombatService` FQN style, `config/*`); CI keeps Pint `continue-on-error`.
- `node scripts/e2e-smoke.mjs`: 27/27 on release A, and 27/27 again with release B and `GAME_RULES_SOURCE=database`.

### ADM-04 release B — implemented locally
- **Design decision (replaces the per-consumer conversion in `ADM_04_PLAN.md` 04.2–04.3):** `GameRulesProvider` resolves the active ruleset once per request (one joined query on pointer and ruleset, checksum verified, progression required equal to the locked shipped curve) and lays it over `game.*` in the config repository. Every consumer already reads gameplay values from config, so all see one revision with no per-consumer change and no mixed-revision reads. Operational keys, `game_rules.source` and PvP master gate are never replaced. Middleware `ApplyGameRules` on catalog, `/game/rules`, public player and the whole authenticated group; auth/health/ready are untouched. `GAME_RULES_SOURCE=config|database`, default `config`; unknown value or no usable ruleset: `503 game_rules_unavailable` (5 locales, cause logged without payload), no match row, no XP, no fallback.
- **Pinning:** `game_ruleset_id`, `reward_snapshot` (PvE), `type_chart_version` set at start (PvP in `ready()`); the chart a turn uses is the pinned one (`neutral` when the combat version has no sealed chart; this settles the O1 "keep neutral" question for the code). Settlement pays the pinned reward and no longer re-checks eligibility against live rules (F3). Matches without a pin: PvE 10/5, PvP from its snapshot or 20/10 (`LegacyBattleRewards`). Reward minimum is 1 in schema v1. Migration `2026_12_03_400000` (idempotent, data only) pins matches started between the two releases (chart sealed at or before match creation, else neutral).
- **Tests added:** `DatabaseSourceTest` (golden body under poisoned config, publication served next request, fail-closed 503 with no rows, unknown source, locked progression, one ruleset read per request, pinned reward across a publication with the next match refused by the new minimum, legacy reward under both sources), database-source twins of the PvE and PvP golden replays (identical events, damage, RNG, rewards), PostgreSQL provider test. Concurrency: published rows are immutable and the pointer is a single row read, so a start sees exactly one revision; verified by the single-read test, not by a two-connection race test.
- **Results:** full suite 768 passed (7381 assertions), PHPStan no errors, PostgreSQL tests 6/6 `--fail-on-skipped`.

### Commits and branches (`battle-arena-api`, pushed; no PR, no merge, no deploy)
| Branch | Head | Content |
|---|---|---|
| `feat/adm-04-release-a` | `d9ee2b8` | ADM-02, ADM-03 and release A (open this PR first; deploy and migrate it before release B) |
| `feat/admin-auth` | `d9c6877` | the above plus release B |

### O1 — production type chart count
No AWS credentials exist in this environment, so the read-only production count was **not run**; O1 stays a **production deployment blocker** for release A (decides whether production seals `pve-0.2` or stays neutral). Owner query (read-only):
```sql
BEGIN READ ONLY;
SELECT ruleset, count(*) FROM type_effectiveness GROUP BY ruleset ORDER BY ruleset;
COMMIT;
```
If `pve-0.2` has 0 rows, do not run a combat import or seed in production before the owner announces the chart as a rules change.

### CI
GitHub CLI is not authenticated here (`gh auth status`), and CI runs only on pull requests to `main` or pushes to `main`, so **no CI run exists** for these branches. Owner: `gh auth login` (or open the two pull requests from the pushed branches in order A then B); pull requests do not trigger deploys (`deploy-aws.yml` requires a `push` CI run on `main`).

## 12. ADM-05 / ADM-06 — Vue admin module (2026-12-03)

**Status:** implemented locally, committed and pushed on `76techs-portfolio` branch `feat/admin-platform` (commit `812597b`). No PR opened, nothing merged or deployed.

**Delivered:** lazy `src/admin/` module: login with password, TOTP and first-time enrolment (recovery codes shown once); in-memory session (no web storage); route guard by permission (UX only, the API decides); dashboard; rules history, detail, comparison and impact preview; typed draft editor (progression locked read-only); publish and rollback with reason plus TOTP re-auth dialog and conflict/validation states; audit log. Single fetch client with CSRF header on mutations. i18n `admin.*` in en/pt.

**Public site preserved:** gtag and AdSense skipped on `/admin`, `noindex,nofollow` and no canonical on admin pages, `robots.txt` `Disallow: /admin`, prerender script fails if an admin page would be prerendered.

**Real results:** `vue-tsc -b` clean; Vitest 33/33 (api client, session, guard, rule fields, publish dialog, login flow); `npm run build` OK with 22 public pages prerendered and none for admin. Public pages differ from the baseline only by asset hashes and the AdSense loader guard. Lint was not run (ESLint undecided).

**Not done / blockers:**
- ADM-07 R1–R9 (CloudFront routing, API Gateway bypass protection, trusted proxy and client IP, 403/404 preservation, first-admin provisioning, flags, runbook) have **not** been worked on; they need AWS-side decisions in `ADMIN_CLOUDFRONT_ROUTING_PLAN.md`. Production admin and PvP remain disabled.
- No browser/manual run of the admin UI against the local API yet.
- No CI run (see §11). O1 production chart count still blocked (no credentials).
- Deploy order unchanged: Release A, then Release B.

## 13. ADM-07 — production readiness, local work (2026-12-03)

**Status:** local work done; nothing applied to AWS, merged or deployed. This replaces the ADM-07 "not done" line in §12.

**Decisions:** admin requests in production need a 32+ character `X-Origin-Verify` secret added by CloudFront, otherwise 404; `CloudFront-Viewer-Address` is trusted only after that check and `X-Forwarded-For` is never read; the first super admin is bootstrapped with `admin:create --password-hash` (bcrypt, empty installation only) so no clear-text password reaches AWS; `AdminEnabled` template parameter defaults to `false`; `/admin` navigation is served by `admin-shell.html` through a CloudFront Function on the static behaviour.

**Commits (pushed, no PR):** API `feat/admin-auth` `3e4d5da`; portfolio `feat/admin-platform` `d334135` (shell, duplicated prerender assertion removed); infra: `cloudfront/admin-spa-rewrite.js` + test, routing plan with controls and release runbook.

**Real results:** API PHPUnit 786 tests OK (console container; import order fixed afterwards); PHPStan no errors; Pint clean on `app/Providers` after the fix, other touched paths clean before it. Domain+Application line coverage 93.35% (5541/5936), same config as the CI gate, throwaway PCOV container without network; that run reported 786 tests with 1 skipped (not identified). Portfolio build prerenders 22 pages, Vitest 33/33. CloudFront function `node --test` 2/2. PostgreSQL suite not rerun (no schema change); SAM template not validated with `sam validate`.

**Blockers / prerequisites for release (owner):** open PRs (API release A, then B, then admin) to obtain CI including the PostgreSQL job (R6); O1 production chart count; verify CloudFront plan limits, distribution error pages and any existing viewer-request function; create the SSM origin secret; add the two parameter overrides to `deploy-aws.yml` in the enabling release; manual browser run of the admin UI against the local API; direct Claude Code ADM-01 check.

**Next actions:** owner opens the PRs; then ADM-08 following the runbook in `ADMIN_CLOUDFRONT_ROUTING_PLAN.md` §7.

## 14. ADM-05 addendum — portfolio in the local Compose environment (2026-12-03)

**Status:** implemented and validated locally (owner requirement). Nothing deployed.

**Delivered:** service `76techs-portfolio` on 127.0.0.1:3002 (`docker/portfolio/`): production build behind Nginx, prerendered pages preserved, `/admin` served the empty shell with `noindex`, `/api/admin/*` proxied to `gateway` with only the admin cookie forwarded, other `/api/*` 404, health check. No new backend or database container; existing services, networks and volumes kept. Compose sets `ADMIN_ENABLED` (default `true` locally; template default stays `false`) and optional `ADMIN_ORIGIN_SECRET`. Portfolio Vite proxy default corrected to `http://localhost:8000`; duplicated `test` script key removed. Test: `scripts/portfolio-smoke.mjs`.

**Real results:** `docker compose up -d --build` exit 0, container healthy; portfolio smoke 12/12 (public pages, SEO files, admin shell, cookie isolation, 401/403/404/419 as JSON, MFA enrolment, RBAC, player/admin independence, logout); `e2e-smoke.mjs` 27/27; API PHPUnit 786 OK with the new Compose environment; Vitest 33/33. Browser run: password, MFA enrolment, recovery codes, dashboard, rules history, sign out, public home page.

**Not verified:** draft editing and publication in the browser; a run with `ADMIN_ORIGIN_SECRET` set through Nginx; second sign-in with an existing authenticator in the browser. Throwaway `e2e-*` accounts remain in the local database (administrators disabled).

## 15. Pull requests and first CI run (2026-12-03)

The owner opened `battle-arena-api` PR #22 (release A, `d9ee2b8`) and PR #21 (`feat/admin-auth`, `3e4d5da`: A, B, admin) and `battle-arena-infra` PR #10. Both API heads passed all 7 CI jobs (unit, feature, unit-coverage, postgres-rulesets, phpstan, pint, lambda-artifact; Pint is `continue-on-error`). Both were open and mergeable, nothing merged. This replaces the "no CI run" blocker in §11 and §13. The portfolio repository could not be read without sign-in.

**Order:** O1 count, merge and deploy #22, migrate; only then merge #21. `game-rules:seed-baseline` and the first administrator are manual one-time steps.

## 16. O1 resolved — production type chart count (2026-12-03)

Result reported by the owner from the read-only query in §11: `pve-0.1` 120 rows, `pve-0.2` 120 rows. O1 no longer blocks release A (replaces the O1 blocker in §11, §12, §13). The release A migration is expected to seal `pve-0.1` 120, `pve-0.2` 120 and `neutral` 0. Row counts only; chart contents were not compared.

## 17. Production deploy and migration (2026-12-04 UTC)

The owner merged `battle-arena-api` PR #21 (release A, B and admin together; #22 marked merged), `main` = `8a4bc50`. `deploy-aws.yml` succeeded at 01:46 with migrations skipped, so production ran the new code without the new schema (owner saw `type_chart_versions` missing). With owner approval, `migrate-aws.yml` run 47246413900 applied the four `2026_12_03_*` migrations (batch 2) successfully at 01:47. The planned A-then-B production order was not followed; all four ran together.

**Verified (owner query):** `type_chart_versions` has `neutral` 0, `pve-0.1` 120, `pve-0.2` 120, as expected. **Not yet verified:** a PvE battle in production. **Pending:** `game-rules:seed-baseline` and `--check` on the console function. Admin enablement (ADM-08) not performed; `AdminEnabled` was not set by this session.

## 18. Admin enablement preparation (2026-12-04 UTC)

Owner asked for all enablement steps. Done: `battle-arena-api` PR #23 (deploy validator accepts the optional admin parameters; local script/config tests 41 passed) and `76tech` PR #17 as **draft** (do not merge before routing). Neither merged. Not done: CloudFront inspection and routing, SSM secret, repository variable, first production administrator, enabling admin. This machine has no AWS credentials (`aws sts` reports none).

## 19. Manual production configuration (2026-12-04)

**Decision (owner):** no direct AWS access for Claude Code. The owner performs AWS and GitHub-settings changes; Claude Code keeps code, tests, workflows, pull requests and documentation, requests no credentials or secrets, merges and deploys nothing without explicit approval. `AdminEnabled` stays `false` until all prerequisites are verified.

**Procedure:** `ADMIN_PRODUCTION_MANUAL_SETUP.md` (11 steps: navigation, values, security, cost, validation, rollback). It replaces the runbook in the routing plan.

**Fix:** the earlier runbook passed the bcrypt hash unquoted; the Bref console runs commands through a shell. Verified locally: single-quoted hash preserved, unquoted corrupted. The local hashing command was verified with a dummy value (bcrypt, cost 12); the PowerShell `Read-Host` form itself was not run (interactive).

**State:** PR #23 open, all 7 CI checks passed. PR #17 draft. No AWS change made. **Current step: 1 (read-only CloudFront inspection), waiting for the owner's notes.**

## 20. Routing revised for the CloudFront Free plan (2026-12-04)

**Inspection (owner, done):** Free flat-rate plan, WAF core protections, one S3 origin, only `Default (*)`, 403 -> `/index.html` 200, function `redirect-apex-to-www`. AWS docs checked: Free allows managed origin request policies and CloudFront Functions, five behaviours; no custom origin request policy.

**Decisions:** managed `AllViewerExceptHostHeader` + `CachingDisabled` for `/api/admin/*` with `76techs-admin-edge` (overwrites `X-Admin-Viewer-IP`, keeps only the admin cookie, drops `Authorization`); API requires that header in production and no longer reads `CloudFront-Viewer-Address`; `76techs-static-router` replaces `redirect-apex-to-www` on the default behaviour (identical redirect, trailing slash/case/old pagination, admin shell); the 403 error response is removed afterwards. Accepted limit: unknown URLs answer S3 403 XML.

**Found:** `/privacy-animalkidsquiz` was not prerendered and depended on the 403 mapping (now prerendered, with a test); the router guard was registered twice (fixed).

**Commits:** API PR #23 `fc95156`; portfolio PR #17 `75f1a0a`; infra: functions, tests, local Nginx parity, `admin-production-db-check.sql`, rewritten guide (13 steps). `admin-spa-rewrite.js` replaced.

**Real results:** edge function tests 8/8; API PHPUnit 793 OK, PHPStan clean; portfolio Vitest 34/34, build 23 pages; local container smoke all checks passed; DB check SQL executed on the local database (syntax and privileges query; local data differs from production by design). CloudFront behaviour itself is untested until applied; removal of the cookie by a function is verified only in unit tests.

**State:** nothing merged, deployed or changed in AWS. Production type charts verified (§17); PvE battle in production and baseline seed still pending. **Next:** guide step 2.

**Owner decision (2026-12-04):** accepted that unknown public URLs answer S3's plain 403 after guide step 9. This is not approval to merge or deploy.
