# Battle Arena — 76Techs Administration & Data-Driven Game Rules

**Version:** 1.2 (owner-provided Vue 3 / Vite package manifest and shared agent rules)  
**Date:** 2026-12-03  
**Status:** Proposed architecture and implementation specification; owner review and checkpoint approval required.  
**Suggested location:** `battle-arena-infra/docs/BATTLE_ARENA_ADMIN_AND_DYNAMIC_RULES_SPEC_EN.md`  
**Audience:** Owner, software engineers, Cursor and Claude Code agents.  
**Related documents:** `../BATTLE_ARENA_AWS_INFRASTRUCTURE_SPEC_EN.md`, `AWS_MIGRATION_CHECKPOINT.md`, `aws/AWS_DEPLOYMENT_CHECKPOINT.md`, `aws/OWNER_MANUAL_AWS_CHECKLIST.md`, and application repository documentation.

> This document is a design baseline, not authorization to provision resources, deploy code, change live settings, run production migrations, or enable PvP. The actual deployed state and latest local branches must be verified before implementation. The production deployment checkpoint remains the operational source of truth; do not overwrite it with assumptions from this specification.

## 1. Executive summary

Create a web-only administration module inside the existing `76techs-portfolio` project, separated from both its public website and the Battle Arena player experience. The owner confirmed the local folder `C:\FREELANCE\games\76techs-portfolio`. Do not create a separate administrative repository, duplicate website, or new backend. The administration frontend communicates with a dedicated administrative HTTP surface of the existing Laravel API. Keep the Laravel domain and application services authoritative; move mutable gameplay **parameters**, not executable business logic, into immutable, versioned PostgreSQL rulesets. Reuse existing services where the use case and authorization context genuinely match.

The objective is professional product operations: controlled live game balancing, draft review, atomic publication, rollback, auditability and secure administration, without creating a second backend, new database engine or permanent server. Preserve the existing player Web and Expo clients, realtime transport, production safeguards and local AWS-parity Docker environment.

## 2. Architecture decisions (ADR summary)

| ID | Decision | Rationale / boundary |
|---|---|---|
| ADM-D01 | The existing `76techs-portfolio` hosts an isolated web-only administration module; no new repository. | Separate player and administrative experiences; potential future product modules. No admin feature in Expo. |
| ADM-D02 | Keep the existing Laravel API as a modular monolith. | Shared domain logic; no duplicate backend, no new microservice. |
| ADM-D03 | Dedicated `/api/admin/*` route group, controllers, requests, resources and authorization. | Explicit trust boundary and API contract; keep current player URLs unchanged. |
| ADM-D04 | PostgreSQL relational metadata + JSONB ruleset payloads. | Existing Neon/PostgreSQL supports structured documents and transactions. No MongoDB, DynamoDB or new DB. |
| ADM-D05 | PHP remains authoritative for algorithms, invariants, state transitions and reward settlement. | Typed, testable, deterministic behavior; no executable code from the database. |
| ADM-D06 | Published rulesets immutable, matches pinned to a version/snapshot. | Fairness, deterministic settlement, reproducibility and safe publication. |
| ADM-D07 | Dedicated administrator identity, authentication, session isolation, MFA, permissions and audit trail. | Player identity must never imply administrative access. |
| ADM-D08 | Reuse existing static hosting and API infrastructure wherever feasible. | Near-zero-cost objective; no new paid resource or plan upgrade without explicit approval. |
| ADM-D09 | Preserve local Docker Compose and existing production contracts. | No parallel full stack; new optional static frontend integration only when justified and approved. |
| ADM-D10 | One canonical root `AGENTS.md` in `76techs-portfolio` governs Cursor and Claude Code; `CLAUDE.md` imports it when needed. | Consistent constraints across AI agents; no unauthorized Git or AWS actions. |

Owner-confirmed decisions: implement inside the existing `76techs-portfolio` repository at `C:\FREELANCE\games\76techs-portfolio`, not a new repository. Use a single canonical `AGENTS.md` for development instructions and a minimal `CLAUDE.md` import for compatibility. The initial target is `/admin` on the existing 76Techs website to minimize infrastructure changes. The owner-provided package.json confirms Vue 3, TypeScript, Vue Router, Vue I18n, Tailwind CSS, Vite and a post-build prerender script. The installed dependency versions, actual source layout, prerender implementation, deployment workflow, session/CSRF implementation, security implications of a shared origin, production quotas, and exact rules schema still require inspection. If same-origin isolation is not sufficient, present an alternative origin for owner approval without changing the repository decision. Do not invent these facts or provision infrastructure.

## 3. Existing system and verified code baseline

The following is based on selected files inspected on the default branch of `battle-arena-api` and documentation inspected in `battle-arena-infra` on 2026-12-03. This is not an exhaustive audit or proof of what is deployed. Recheck local uncommitted changes, branch heads, open PRs and current infrastructure checkpoint.

| Existing component | Relevant observation |
|---|---|
| `config/game.php` | Overall public rules version `4.2.0`; PvE combat rules version `pve-0.2`; progression, selection, rewards, combat, starter configuration, operational flags, avatar and environment settings. |
| `app/Application/Battles/PveRulesProvider.php` | Reads configuration, maps it to `BattleRules`, restores rules from snapshots and loads persisted type effectiveness by ruleset. Its comment states PvP uses the same combat rules; type chart is reloaded rather than frozen in the match. |
| `app/Domain/Battle/BattleRules.php` | Typed domain representation, defaults and array serialization/deserialization. Distinguish its defaults from effective configuration. |
| `app/Domain/Battle/DamageCalculator.php` | Pure calculation accepts `BattleRules`; keep PHP formula and deterministic rounding. |
| `app/Domain/Battle/BattleEngine.php`, `app/Domain/Battle/Pvp/PvpTurnEngine.php` | Existing engine locations; inspect actual call paths, not just class names. |
| `app/Domain/Battle/BattleRewardPolicy.php` | Reads configured reward values by mode/outcome. |
| `app/Domain/Progression/TrainerProgressionService.php` | Calculates level from accumulated XP and configured curve; uses DB transactions, row locks and idempotent XP awards. Changing the curve can affect existing trainers. |
| `app/Application/Game/GameRulesService.php` | Builds public game rules and samples using config and existing policies. Maintain response contract. |
| `database/migrations/2026_11_25_030001_add_rules_and_reward_snapshots_to_pve_battles.php` | Adds `rules_snapshot` and trainer level gain metadata. Audit equivalent PvP fields, reward snapshots and legacy null snapshots. |
| `GET /api/game/rules` | Existing server-driven public rules endpoint; keep response compatible for Web and Mobile. |
| `app/Domain/Battle/Models/TypeEffectiveness.php` | Existing persisted type-chart data; maintain immutable versions referenced by battle rules. |

Examples of effective values in the inspected `config/game.php`: trainer max level 100; XP increment 50; PvP unlock level 6; PvE win/loss rewards +10/+5; PvP +20/+10; stamina 100; STAB 1.5; block stamina 10 and multiplier 0.5; dodge cost 20 and success chance 0.6; recover stamina 15; heal cost 25 and restore HP 20. These are **migration baseline observations**, not new balancing decisions. In particular, do not interpret positive PvE loss XP as a penalty or change it to a negative value. Confirm effective values, environment overrides, reward/abandon/forfeit behavior and formula semantics before generating initial rulesets.

Notable migration hazard: `BattleRules::defaults()` and effective configuration differ in at least random damage minimum (`0.9` versus configured `1.0`). Seed from resolved baseline semantics, not an unreviewed domain default. `PveRulesProvider` also maps different key names (e.g. `success_chance` to `dodge_chance`, `per_ten_power` to `per_step`). Preserve behavior through explicit mapping and parity tests.

## 4. Scope and repository responsibilities

| Repository | Responsibilities |
|---|---|
| `battle-arena-api` | Laravel: admin auth/authorization, administrative controllers/services, rules persistence, publication, audit, existing authoritative game domain. SAM/CI changes only if necessary. |
| `76techs-portfolio` (existing owner-confirmed local project) | Public website and an isolated `/admin` module in the same repository. Reuse the existing Vue 3, TypeScript and Vite stack; product navigation, forms, permission-aware UI, dedicated admin API client. Keep public content independent and prohibit direct database access. No separate admin repository. |
| `battle-arena-web` | Existing player application; preserve routes/auth, consume public rules endpoint. Only compatibility fixes justified by audit. |
| `battle-arena-mobile` | Existing Expo player client; no administrative module. Preserve contracts. |
| `battle-arena-realtime` (local folder; remote `battle-arena-realtime-websocket`) | Existing Node Lambda transport/presence only. No authority over rules, admin authentication or battle settlement. |
| `battle-arena-infra` | Specification, local orchestration, checkpoint/runbook updates. Existing application-owned SAM/CI boundaries remain. |

The admin is not a new game engine. Future products may have their own API modules; do not implement cross-product SSO, a generic workflow engine, tenant provisioning or multi-product data models now. Do not duplicate the site, initialize a new repository, or scaffold a separate admin project. Inspect the existing portfolio layout and integrate the module in place.

## 5. Target architecture and trust boundaries

```mermaid
flowchart TD
  P[Player Web / Expo] --> PA[Existing player API routes]
  A[76Techs Admin browser] --> CF[Approved 76Techs CloudFront origin / path]
  CF -->|Same-origin admin requests| AA[Dedicated admin API routes]
  PA --> PC[Player controllers and policies]
  AA --> AC[Admin controllers / isolated auth / RBAC / MFA]
  PC --> S[Application services and domain]
  AC --> S
  AC --> AS[Admin-only use cases and audit]
  AS --> S
  S --> PG[(Existing PostgreSQL / Neon)]
  AS --> PG
  S --> R[(Existing Redis: ephemeral only)]
  S --> RT[Existing Node realtime transport]
```

- The player site and administration frontend may have different build artifacts and deployment paths, but share Laravel business services only through explicit interfaces.
- Browsers never connect directly to PostgreSQL, Redis, SSM or AWS credentials. No privileged service keys or admin secrets in JS bundles.
- API Gateway origin remains untrusted from the perspective of business authorization: direct origin calls must not bypass admin guards, CSRF, permissions or rate limits. Domain name, CORS, a hidden URL or frontend route protection are not authorization.
- Existing player CloudFront routing and SPA behavior remain working. Avoid exposing admin routes through player-facing edge routing where practical, but always protect them in Laravel even if a direct or alternate path exists.

## 6. Administrative HTTP architecture

### 6.1 Routes and namespaces

Proposed structure; adapt to actual repository conventions and Laravel bootstrap registration after audit. Preserve all existing player HTTP methods, URLs, named routes (if depended on), response structures, and middleware ordering. Do not move all legacy controllers merely for folder symmetry.

```text
routes/
  api.php                    # registration and common groups
  player/                    # optionally split existing files without changing routes
    auth.php
    profile.php
    creatures.php
    battles.php
    progression.php
    pvp.php
  admin/
    auth.php
    dashboard.php
    game-rules.php
    creatures.php
    moves.php
    players.php
    battles.php
    audit.php
    administrators.php
app/Http/
  Controllers/Api/Admin/
  Requests/Admin/
  Resources/Admin/
  Middleware/                # dedicated admin identity, MFA, permission checks
app/Application/
  Admin/
    Auth/
    GameRules/
    Dashboard/
    Catalog/
    Players/
    Audit/
  Game/                     # shared provider/contracts
  Battles/                  # existing services and adapters
app/Domain/
  Battle/
  Progression/
  ...
```

Illustrative registration (not copy-paste implementation; confirm actual middleware and route prefix setup):

```php
Route::prefix('admin')->name('admin.')->group(function () {
    require __DIR__.'/admin/auth.php';

    Route::middleware(['auth:admin', 'admin.active', 'admin.mfa'])
        ->group(function () {
            require __DIR__.'/admin/dashboard.php';
            require __DIR__.'/admin/game-rules.php';
            require __DIR__.'/admin/audit.php';
        });
});
```

Register the intended session and CSRF stack explicitly for browser authentication; an `api.php` group is not necessarily stateful. Protect logout/current-user/MFA enrollment/verification with their correct session states. Pre-MFA sessions must not access privileged routes. Apply throttle and permission middleware by operation. Verify generated route list for collisions, duplicate prefixes and inadvertently public endpoints.

### 6.2 Proposed API surface

All endpoints under `/api/admin` except existing public API. Use existing response envelope and HTTP status conventions; specify precise request/response schemas during planning. Routes below are proposed, not existing.

| Method and route | Purpose | Phase |
|---|---|---|
| `GET /api/admin/csrf-cookie` | Admin CSRF bootstrap, if selected session design needs it | Auth |
| `POST /api/admin/login` | Primary authentication, rate limited | Auth |
| `POST /api/admin/mfa/verify` | Complete MFA challenge; no privileged access before success | Auth |
| `GET /api/admin/me` | Current admin identity and permissions | Auth |
| `POST /api/admin/logout` | Invalidate admin session only | Auth |
| `GET /api/admin/dashboard` | Small, permission-aware summary | UI |
| `GET /api/admin/game-rules` | List rulesets and active version | Rules |
| `POST /api/admin/game-rules` | Create draft from active/selected version | Rules |
| `GET /api/admin/game-rules/{id}` | Inspect version | Rules |
| `PATCH /api/admin/game-rules/{id}` | Update draft, optimistic concurrency | Rules |
| `POST /api/admin/game-rules/{id}/validate` | Schema, semantic, compatibility and impact validation | Rules |
| `POST /api/admin/game-rules/{id}/publish` | Publish valid draft atomically | Publish |
| `POST /api/admin/game-rules/{id}/rollback` | Create and publish a new revision from a historical version | Publish |
| `GET /api/admin/audit-logs` | Filtered/paginated audit | Publish |
| `GET /api/admin/creatures`, `/moves`, `/players`, `/battles` | Authorized read-only management views | Later |
| Restricted mutations | Separate explicit commands and policies, never generic unrestricted CRUD | Later |

No public admin registration. Password recovery and MFA recovery require a designed and tested secure procedure; they are not shortcuts around admin authorization. Administrative API documentation must be protected or local-only; do not broaden existing public Swagger exposure. Public OpenAPI remains player-focused.

### 6.3 Service reuse policy

Keep controllers thin: validate input through Form Requests, authorize actor/operation, invoke an application use case, serialize via an appropriate Resource/DTO. Reuse read services when scope, filtering, identity requirements and data visibility match. Reuse pure domain algorithms and invariant-enforcing services, not controllers or player-specific HTTP responses.

- Shared: catalog queries, type chart lookup, deterministic battle calculations, rules resolution, compatible progression computations.
- Admin-specific: draft editing, publishing, rollback, admin identity/MFA, player suspension, reward adjustments, audit, privileged exports, cross-player queries.
- Do not fake a player identity or pass a magic `isAdmin` flag to bypass player checks. Extract genuinely reusable core logic if necessary and invoke it through separate authorized use cases. Keep player-scoped data isolated and prevent mass assignment, IDOR and excessive serialization. Admin resources may include approved additional fields, never password hashes, MFA secrets, tokens or arbitrary sensitive user data.
- Require transactions and idempotency for privileged state changes where replay or retry is possible. Never modify battle outcomes or XP directly through a generic model update.

## 7. Admin identity, session and authorization design

### 7.1 Identity lifecycle

Proposed `admin_users` table and dedicated Laravel auth provider/guard. Admin identities are separate from player `users` even when email addresses match. No implicit account linking or role escalation. Include unique normalized identifier, password hash (existing secure Laravel hasher), active/disabled status, MFA enrollment metadata and timestamps. Store sensitive MFA secrets encrypted; recovery codes hashed, one-time and never logged. Prefer supported, maintained framework-compatible MFA mechanisms; no homegrown TOTP or cryptography.

First admin created through a secure, explicitly authorized Artisan workflow using interactive secret input or an approved secure provisioning method, never a hardcoded seeder, Git-tracked password, public registration or command-line secret printed to logs. Bootstrap local test admins with isolated test-only fixtures. Production recovery and account disablement must revoke relevant sessions. Require MFA for privileged access; step-up/re-auth for publication, rollback, account/role changes, and other high-impact operations. Design backup codes/recovery and lost-device procedures before production launch.

### 7.2 Session and edge security

- Prefer first-party stateful browser sessions with Secure, HttpOnly session cookies, host-only scope, appropriately restrictive SameSite, bounded idle/absolute lifetimes, and CSRF verification on mutations. Configure distinct admin and player session identifiers/cookie names and storage namespace/keys; Laravel guard separation alone is insufficient. Ensure CSRF token transport is separate where necessary, and the admin login/CSRF/MFA/logout routes use the correct session context. If cookie path scoping is used, test every bootstrap and API path; do not use a broad parent-domain cookie.
- Choose a same-origin frontend proxy to the existing Laravel API; configure trust of forwarded headers correctly. Avoid cross-origin credentials and wildcard CORS. If cross-origin is unavoidable, require explicit reviewed origin allowlist, credential and CSRF design; no CORS weakening. Browser CORS is not access control. Validate actual session regeneration at login, pre/post MFA separation, logout of one identity not affecting the other, disabled-account revocation, session fixation and replay protection.
- Never persist privileged bearer credentials in browser localStorage or source code. Use existing Redis DB 0 where necessary, with tightly scoped keys, short TTLs and verified ACL compatibility; no broad Redis flushes or new logical DB assumptions. Admin session traffic must fit existing capacity.
- Rate-limit login, MFA and recovery by appropriate identifiers/IP; use generic authentication errors, monitor abnormal access, avoid logging credentials or full sensitive request bodies. No anonymous admin reads. Production error responses must not disclose internals. Protect against XSS (safe Vue template rendering, CSP appropriate to hosting), CSRF, clickjacking, mass assignment and injection. Ensure API responses containing admin data are never cached by CloudFront or service workers; use appropriate `Cache-Control: no-store`.
- All admin permissions enforced in backend policies/gates. UI checks are UX only. Audit actor and permission scope; avoid any dependence on email, path visibility, user agent, custom host header or environment flag as a sole control. Consider trusted-edge controls only as defense in depth, not a substitute for auth.

### 7.3 Initial RBAC (least privilege)

| Permission | Super Admin | Game Designer | Support |
|---|---|---|---|
| Dashboard (authorized subset) | Yes | Yes | Yes |
| Read rules and version history | Yes | Yes | Optional, read-only |
| Create/edit/validate draft | Yes | Yes | No |
| Publish/rollback | Yes, step-up | No | No |
| Read catalog and combat data | Yes | Yes | Limited |
| Read/suspend players | Yes | No | Read/suspend only if explicitly granted |
| Manage admins and roles | Yes, step-up | No | No |
| Audit full history | Yes | Scoped own product activity if granted | No |

Implement named permissions and deny by default; exact role set to be approved. Protect against removing the last active super admin. Do not make a broad admin role the default or require a new paid identity provider.

## 8. Data-driven gameplay configuration

### 8.1 What moves to PostgreSQL

- Progression parameters, selection entitlements, gameplay eligibility, XP rewards, combat multipliers, stamina costs, dodge/recover/heal values, allowed difficulty settings, starter/opponent lists, and other **reviewed mutable game-design values**.
- Catalog move/creature/type data already in PostgreSQL remains relational. Maintain stable IDs and validated references. Type chart can be pinned via immutable version ID instead of copying its entire matrix per battle.
- Distinguish effective rules from technical catalog import controls: e.g. learn methods and version group affect import and gameplay, so audit dependencies before permitting dynamic changes. Do not accidentally trigger or alter production imports. Keep internal seed/import controls separate unless deliberately modeled.

### 8.2 What stays in PHP / environment

- Damage formulas, deterministic RNG, resource clamping, state transitions, policies, reward settlement, ownership, authorization, transactions and idempotency, validation and ruleset schema definitions.
- Technical environment settings, database/Redis/mail credentials, S3 disks, WAF/avatar infrastructure limits, API origins, operational kill switches and feature gates. `GAME_FEATURE_PVP` stays off in production unless the owner explicitly approves activation; no admin ruleset may override the master gate.
- Keep `config/game.php` as bootstrap/default and operational configuration as needed. After cutover, there must be one authoritative gameplay source, not silent competing defaults or arbitrary config fallbacks. Fail closed on unavailable/invalid active rules for new gameplay operations; use valid pinned snapshots for existing matches where possible. Make any migration fallback explicit, observable, time-bounded and tested.

### 8.3 Proposed relational schema

Use IDs/types consistent with existing Laravel schema. JSONB for structured parameter payload, relational columns for versioning, lookup, constraints and accountability. Exact names subject to audit.

| Table | Important fields / invariants |
|---|---|
| `admin_users` | ID, identity, hashed password, state, MFA metadata, timestamps; no shared player role. |
| `admin_roles`, `admin_permissions`, assignments | Named permissions and uniqueness; keep simple if existing safe implementation available. |
| `game_rulesets` | ID, unique revision/version, schema_version, status (draft/published/retired), rules JSONB, source/parent version, revision/checksum, creation/update/publication actors and timestamps, change reason. Published payload immutable; retired historical versions still resolvable. |
| `game_ruleset_active` | Singleton per supported rules scope (initially Battle Arena); foreign key to published ruleset; atomically updated pointer, concurrency guard. Alternative partial unique active index acceptable if equally safe. |
| `admin_audit_logs` | Append-only event ID, actor ID, action, target type/ID/version, sanitized before/after diff, reason, request ID, timestamp, outcome; indexed/paginated. No secrets. |
| Existing battle and progression records | Additive references/snapshot fields where missing; existing records retained and readable. No destructive migration. |

Use database constraints, foreign keys and transactions. Validate JSON shape and semantics in a typed PHP DTO/domain representation; DB constraints enforce structural essentials. Distinguish public rules version, combat rules version, schema version and immutable ruleset revision. Never assume `4.2.0` and `pve-0.2` are interchangeable. Keep historical version mappings; validate that type charts and catalog dependencies exist before publication. Do not run JSON expressions as code or use `eval`/dynamic SQL to execute gameplay formulas.

Illustrative payload (not a complete seed and not a new contract):

```json
{
  "schema_version": 1,
  "progression": {"starting_level": 1, "starting_xp": 0, "max_level": 100, "xp_increment_per_level": 50},
  "selection": {"stage_1": {"unlock_level": 1, "allowance_cap": 10}},
  "battle": {"pve_min_trainer_level": 1, "pvp_min_trainer_level": 6,
    "rewards": {"pve": {"win": 10, "loss": 5}, "pvp": {"win": 20, "loss": 10}}},
  "combat": {"stamina_max": 100, "stab": 1.5, "random_damage_min": 1.0, "random_damage_max": 1.0,
    "defense": {"block": {"stamina_cost": 10, "damage_multiplier": 0.5},
      "dodge": {"stamina_cost": 20, "success_chance": 0.6}}}
}
```

Prefer matching the existing effective config/schema keys and explicit adapters; the abbreviated example intentionally omits required fields. The initial migration must capture all audited effective values, including nullable values and version-specific semantics, not just these examples.

### 8.4 Provider and consistency

Introduce an interface such as `GameRulesRepository` plus a `GameRulesProvider` / typed `GameRuleset` resolver. Adapt existing `PveRulesProvider`, reward/eligibility/selection/progression policies and `GameRulesService` through dependency injection. Avoid repeated reads in loops; resolve once per request/use case, including battle creation/settlement, and pass a stable typed object. Laravel remains authoritative. Resolve historical matches by their pinned version or complete snapshot, not current active configuration.

Start with PostgreSQL and request-scoped memoization. No new persistent Redis rules cache initially given previous quota incident. If measured need justifies caching, cache only small immutable version-keyed payloads, bounded TTL/size, with explicit invalidation and version consistency; active pointer must be authoritative and atomic. No full cache flush, no bulk catalog cache. Avoid static/global warm-Lambda state for active versions and security context. Validate any caching with concurrent publish tests and cold/warm invocation behavior.

## 9. Ruleset lifecycle, battle fairness and progression

### 9.1 Draft → publish → rollback

```mermaid
stateDiagram-v2
  [*] --> Draft: clone active or historical version
  Draft --> Draft: edit with optimistic concurrency
  Draft --> Validated: validate payload and impact
  Validated --> Draft: edit invalidates validation
  Validated --> Published: authorized atomic publication
  Published --> Retired: newer revision becomes active
  Retired --> Draft: rollback creates new draft/revision
```

Validate required keys, numeric bounds and finite values, enums, valid catalog references, min/max relationships, supported schema and algorithm version, and cross-field invariants. Example: probability in [0,1], positive stamina max, nonnegative costs, valid recovery cap, positive reward values compatible with existing settlement, valid progression range. Derive formula display text from real implementation or update it accurately when parameters change. Unknown keys or incompatible schema should not silently become active. Use typed form controls, validation messages, and previews rather than arbitrary JSON editing as the normal workflow.

Publishing requires explicit confirmation, change reason, current admin permission and MFA step-up. Revalidate inside transaction, lock/compare current pointer and draft revision, persist immutable version, atomically switch pointer and append audit event. Reject conflicts with a clear status (e.g. 409); prevent duplicate publication via unique constraints/idempotency. Edits invalidate prior validation/checksum. Rollback is a **new** audited publication based on historical payload, with fresh revision and dependency validation. Do not edit or delete a published payload; retain versions used by matches. Audit failures separately where useful without leaking secrets. Publication should not require a deploy.

### 9.2 Match snapshots and catalog consistency

- At creation, resolve once and pin exact ruleset ID, combat parameters, reward parameters, RNG/state dependencies and stable catalog/type-chart revisions needed for reproducibility. Audit existing PvE and PvP snapshots and extend only where necessary. Do not change match behavior on deployment/publication or retries.
- Existing matches retain original rules (including rewards) through completion/abandon/forfeit; a newly started match uses the active version at its defined start boundary. Define behavior for PvP rooms/selection versus actual battle start. Type chart versions immutable; if existing chart rows are currently updated in place, introduce new revisions or snapshot as needed. Preserve existing move/creature snapshots; do not let catalog edits affect in-flight matches. Historical null/partial snapshots require explicit legacy baseline mapping, not fallback to latest active rules.
- Preserve idempotent XP/reward settlement, locks, legal transitions, deterministic RNG and event ordering. Verify simultaneous publication vs match start, two admins publishing, duplicate terminal action and retry behavior.
- Keep PvP disabled in production as configured. Realtime remains hint-only; no admin rule propagation by WebSocket necessary in first release.

### 9.3 Progression compatibility (high risk)

The current trainer service derives level from accumulated XP and current curve. Changing increment/max level can alter existing levels, unlocks, selection entitlements, progress displays or historical records. This is a product-policy decision, not a migration default.

Initial release: move baseline progression parameters without changing behavior; expose progression curve and eligibility as read-only or restricted until a separate owner-approved policy is designed. Produce impact analysis for proposed curve changes (affected players/levels/entitlements), define grandfathering versus explicit migration, audit XP ledger and selection invariants, and update public formula labels. Never silently lower levels, re-award XP, remove acquired creatures, reset progress or recompute history. Reward changes for new matches can be allowed after snapshot coverage is proven. Future XP events/boosts require separate design and conflict rules.

## 10. Administration frontend (76Techs)

### 10.1 Project organization

**Confirmed portfolio stack (owner-provided `package.json`, 2026-12-03):** The versions below are declared dependency ranges, not verified lockfile resolutions or recommendations to upgrade.

| Package | Declared version | Role |
|---|---|---|
| `vue` | `^3.5.25` | Existing frontend framework |
| `vue-router` | `^5.0.2` | Routing |
| `vue-i18n` | `^11.2.8` | Localization |
| `vue-gtag` | `^3.7.0` | Analytics integration |
| `lucide-vue-next` | `^0.563.0` | Icons |
| `typescript` | `~5.9.3` | Type checking |
| `vite` | `^5.4.11` | Build/dev server |
| `@vitejs/plugin-vue` | `^5.1.4` | Vue integration |
| `vue-tsc` | `^3.1.5` | Vue-aware type checking |
| `tailwindcss` | `^3.4.17` | Styling |
| `postcss` / `autoprefixer` | `^8.4.49` / `^10.4.20` | CSS processing |

Existing scripts: `dev` = `vite`; `build` = `vue-tsc -b && vite build && node scripts/prerender.mjs`; `prerender` = `node scripts/prerender.mjs`; `preview` = `vite preview`. Preserve these commands and the public site's build output. No lint or test scripts, Pinia, Axios, or dedicated test framework are declared in this manifest; inspect the repository and lockfile before assuming they exist. Add only justified tooling, as an explicitly approved foundation or testing change. Use the existing package manager.

**Vue-specific requirements:** Prefer Vue 3 Single File Components with `<script setup lang="ts">` and Composition API where consistent with current project conventions; use typed props/emits, composables for stateful behavior, computed values for derived state, and typed API DTOs. Use existing Vue Router with a lazy-loaded `/admin` route tree, separate admin layout and typed route metadata/guards for UX only. Backend authorization remains mandatory. Reuse Vue I18n with scoped admin translation keys and existing locale conventions; reuse Tailwind and Lucide Vue components rather than adding a new styling/UI/icon framework. Keep administrative auth state independent of public site state. Use a small dedicated API service with credentials, CSRF, cancellation and error handling; do not introduce Axios or Pinia merely for architectural fashion. Never use `v-html` with untrusted content. No React, Nuxt, framework migration or broad dependency upgrades in this initiative.

**Prerender, SEO and telemetry boundaries:** Inspect `scripts/prerender.mjs`, router configuration, sitemap generation, public metadata, analytics setup and deployment rewrites. The prerender process must explicitly exclude administrative routes (including login, nested paths and dynamic admin URLs), never fetch admin data or require credentials at build time, and preserve prerendered public pages and SEO. Ensure deep-link reloads under `/admin` work through scoped SPA fallback while retaining public HTML routes, static assets and real API error responses. Serve `noindex` for admin pages and exclude them from public sitemaps; these are discovery controls, not security. Disable analytics/page-view tracking for administrative routes and ensure `vue-gtag` does not collect admin identifiers, query strings, sensitive URLs, form values or audit data. Review shared public scripts, XSS and CSP before approving same-origin admin deployment. Test both public prerender output and direct navigation to admin routes locally before deployment.

Use the actual stack, design system, routing and build tools of the existing `76techs-portfolio` repository. The owner has chosen an internal administration module, not a standalone repository. The initial target is `/admin`, with a separate layout, login, route tree, API client and authentication state. Use lazy loading or an independently built entrypoint **within the same repository** only if supported and useful. Do not ship the administrative bundle unnecessarily on the public home page. Do not link admin from player UI/mobile. Preserve the public portfolio's existing design, paths, SEO and deployment pipeline. The folder tree below is illustrative; adapt it after inspecting the actual source structure, rather than imposing a new framework or reorganizing unrelated public pages.

```text
76techs-portfolio/             # existing repository; never recreate
  AGENTS.md                    # canonical development instructions for both agents
  CLAUDE.md                    # @AGENTS.md import; preserve existing unique instructions
  src/                         # actual source layout to be verified
    ...                        # existing public portfolio, unchanged
    admin/
      auth/
      layouts/
      routes/
      components/
      services/                # dedicated admin API client
      products/battle-arena/
        dashboard/
        game-rules/
        audit/
        catalog/               # later
        players/               # later
  docs/
```

MVP: secure login and MFA, admin shell, Battle Arena dashboard, active rules/history, typed draft editor, field validation/impact preview, publication/rollback and audit log. Later: player support, catalog/moves, battle history and events with dedicated permissions. Do not build generic CMS or multiple product backends now.

UI: distinguish active/draft/historical versions; show precise units (percent vs decimal, HP, XP), before/after diff, conflict handling, unsaved changes warning, confirmations and step-up for sensitive actions. Keep filters/pagination server-side and limit exports. Support loading, empty, validation, forbidden, expired session, network/HTML/unexpected response states; reuse existing HTTP conventions if compatible. Do not expose infrastructure internals. Use accessibility-friendly labels, keyboard interactions and responsive layouts. Administrative UI can start English-first if owner approves; use i18n-ready keys. Preserve existing five player languages (EN/PT/FR/IT/ES); no regression to player localization. No player UI redesign.

## 11. Hosting, deployment and cost controls

### 11.1 Production options (decision gate)

| Option | Benefits | Constraints |
|---|---|---|
| Existing `76techs.com/admin` | Reuse current site distribution/static origin where feasible, minimal new infrastructure. | Shared origin with public site; review XSS/CSP, path routing, cookie isolation, static base and SPA rewrite. |
| `admin.76techs.com` | Stronger browser origin isolation and potentially independent release boundary. | Verify existing distribution alias/TLS, DNS, host routing, storage and flat-rate plan constraints; may require additional distribution/resources. No provisioning before approval. |

The owner-confirmed initial implementation target is the existing portfolio at `/admin`, with explicitly reviewed same-origin security. A dedicated origin is a possible future security improvement, not a requirement or reason to create a new repository. Escalate shared-origin risks or additional cost to the owner before deployment. Do not claim either route is already deployed. Do not register aliases or purchase certificates/services before verifying existing ACM/DNS arrangement and pricing. Existing site repo/hosting details were not confirmed in the available GitHub connection; inspect local workspace and owner console before choosing.

### 11.2 Edge and API routing

- Reuse existing API Gateway HTTP API and Laravel Bref Lambda. 76Techs CloudFront forwards the admin API prefix (and exact admin CSRF/bootstrap paths) to the existing API origin with non-cached behavior, HTTPS, required methods, cookies, query strings, headers, and correct origin host forwarding. Determine exact path pattern syntax and priority in console/infra docs. Keep admin JSON responses separate from static SPA rewrites; never rewrite admin API 401/403/404 into HTML or HTTP 200.
- Admin SPA fallback should rewrite only eligible browser navigation under the approved path/host; assets use correct base URL, immutable hashed filenames; no shared service-worker cache of admin responses. Protect private S3 origins with existing OAC model; public access blocked. Static JS is not confidential; no admin data/secrets in static assets. Existing player routing and current WAF settings unchanged; confirm direct API calls remain protected.
- Preserve WAF; do not relax managed rules, body size limits or rate limits to make draft publishing work. Existing WAF `SizeRestrictions_BODY` incident shows that large JSON/multipart admin requests may hit edge restrictions. Measure serialized request size; use bounded field-level draft patches and server-side clone/publish references, not oversized full payloads. Provide accurate errors for edge-generated responses. Any infrastructure exception or presigned upload is separate owner-approved work, not part of this project.
- Reuse existing Neon pooled app DB connection, direct migration connection, Redis DB 0/prefixes, SSM SecureString configuration and Resend/Mailpit strategy. Migrate through existing console/migration Lambda mechanism and least privilege. Keep `QUEUE_CONNECTION=sync`, no new scheduler/background worker unless separately justified. Do not add MongoDB, RDS, ElastiCache, EC2, NAT, SQS, DynamoDB, new Lambda or provisioned concurrency. No changes to catalog import, existing realtime stacks or WAF policies as a side effect.
- Current infra cost target near USD 0/month is not a guarantee. Quantify added requests, database storage/compute, Redis keys/TTL, logs and S3/CloudFront requests; check current free-plan quotas/limitations and actual billing before any deployment. Document exact owner console changes and cost delta; stop if new billable resources or plan upgrades are required. Never put account IDs, host-specific resource IDs, tokens, secrets, connection URLs or parameter values in public repositories or agent rules.

### 11.3 Local development parity

Existing `battle-arena-infra/compose.yaml` is the single local default environment, with Bref API/console, gateway emulator, static web, realtime adapter, PostgreSQL 16, Redis 7, S3 emulator and Mailpit. Run admin locally through a static frontend dev/build and a local same-origin proxy to existing gateway. Verify actual ports and avoid conflicts; choose an available admin port or approved existing local site path. If a new lightweight frontend-only Compose profile/service is warranted, propose it explicitly with owner approval and keep default stack unchanged; no second DB/API or AWS connection. Admin build and tests must work offline from AWS. Preserve `docker compose up -d --build` for the existing game and Expo client flow.

## 12. Migration strategy and release order

1. Inventory all `config('game.*')`/config repository reads, defaults, public API fields, env overrides, seeds/importers, type chart references, PvE/PvP snapshots and XP policies; record branch SHAs and baseline tests. Freeze current behavior in contract and deterministic combat tests. Verify existing 76Techs project, route/auth design and hosting options.
2. Add admin auth schema/guard and endpoint group; no player route changes. Implement security tests before enabling admin UI. Create audit framework with secret redaction.
3. Add ruleset schema, version pointer and idempotent baseline seeder/migration; never overwrite active production rules on deploy or rerun. Capture effective values and distinct public/combat versions. Back up database and rehearse in disposable local DB. Preserve legacy rows and existing data.
4. Add provider behind explicit migration switch or staged dual-read comparison. Config remains source during comparison; compare outputs, record safe mismatch diagnostics; no dual-write ambiguity. Cut over only after parity tests and owner approval. Ruleset active pointer becomes sole mutable source after cutover. Existing technical settings still from environment.
5. Wire PvE/PvP snapshot/version references, reward settlement, selection/progression and public API; resolve per operation. Legacy matches preserve original effective baseline. Do not change balancing or progression behavior in initial migration.
6. Deliver admin shell, read-only rules, then draft editor/validation/publication and audit. Keep progression-impacting edits restricted. Test same-origin browser integration, publish and rollback locally.
7. Prepare additive deploy: reviewed backup/restore plan; schema first with backward-compatible app; deploy backend (admin exposure gated until auth verification); deploy static frontend after backend compatibility; run owner-approved production smoke; then enable admin operation only if checks pass. Existing players continue functioning throughout. Verify current catalog/import and deployment checkpoint before release.

Application rollback must retain readable schema/data, pinned versions and audit. Disable admin access or publication using a reviewed operational kill switch if needed; restore prior compatible API/static artifact. Do not drop rulesets or undo additive migrations destructively. Rules rollback is separate from code rollback. If deployed code cannot interpret a newer schema/version, prevent publication until all relevant code is compatible; record compatibility matrix. Stop if production state differs from expectations.

## 13. Testing and acceptance

| Area | Required evidence |
|---|---|
| Existing regressions | All relevant existing API tests, PHPStan, lint, public OpenAPI/API contract, Web and Expo flows; preserve PvE and locally enabled PvP behavior. |
| Rule parity | Before/after effective parameters, `GET /api/game/rules` structure, progression samples, starter/selection eligibility, damage/stamina/rewards, null and override handling, deterministic rounding/RNG. |
| Migration | Fresh install, upgrade populated DB, repeat seed/migration safe, no active pointer overwrite, legacy snapshots and version mapping, recoverable rollout. |
| Publication | Invalid schema/values rejected, immutable published versions, one active pointer, optimistic conflict, concurrent publish/start, retry/idempotency, rollback as new revision and accurate diff/audit. |
| Match fairness | Old match unaffected by new rule, chart/catalog/reward changes, new match uses active version, PvE/PvP and terminal paths preserve idempotency; progression change blocked without approved policy. |
| Auth security | Player cookie/token cannot authorize admin; admin cookie cannot impersonate player; no anonymous or pre-MFA access; MFA, CSRF, session fixation/rotation, logout independence, disable/revoke, throttling, RBAC, IDOR, mass assignment, protected docs, direct-origin behavior. |
| Admin UI | Route/base path, login/MFA/logout, validation errors, permissions, stale edits, conflict and expiry, accessibility, safe rendering, no secrets in bundle, no admin caching. |
| Edge / infra | Local proxy parity, admin API not cached or rewritten, cookies and headers work, bounded request size, WAF errors meaningful, no new paid service; player site login, avatar, catalog and battle smoke unaffected. |
| Observability | Sanitized correlation IDs, audit actor/action/reason, no credentials/OTP/session tokens in logs, bounded log/Redis/storage growth. |

Use actual project scripts after inventory. Existing infra docs reference `docker compose exec api php artisan test`, `docker compose exec api vendor/bin/phpstan analyse --memory-limit=1G`, and `node scripts/e2e-smoke.mjs`. Run Web/Admin lint/typecheck/test/build as supported; use real PostgreSQL integration tests for JSONB, locking and concurrency rather than assuming SQLite equivalence. Never report historical counts as current results. If tests cannot run, list commands and precise blockers; no fabricated success. No production test account or mutation without approval.

## 14. Agent rules for Cursor AND Claude Code (mandatory deliverable)

Create or merge the **single canonical development instruction file** `76techs-portfolio/AGENTS.md` at the repository root. These are persistent software engineering rules for the entire portfolio and its admin module, not the runtime Battle Arena game rules. Use the existing `battle-arena-api/.cursor/rules/` as a style and engineering-quality reference: inspect those files, adapt applicable principles to the portfolio's real stack, and do not copy irrelevant Laravel-specific or AWS-only rules wholesale. Preserve existing instructions in both repositories. Do not refactor existing API rules solely to adopt this format.

| Agent | Entry point | Required behavior |
|---|---|---|
| Cursor | Root `AGENTS.md` | Load as project instructions. No duplicate `.mdc` rule bodies; preserve existing `.cursor/rules/` and reconcile overlap without deleting unrelated guidance. If an installed version needs an adapter, use a minimal always-applied pointer to the canonical file. |
| Claude Code | Root `CLAUDE.md` with `@AGENTS.md` import | Load the same canonical instructions even when native AGENTS.md discovery is unavailable or CLAUDE.md takes precedence. Preserve genuinely Claude-specific existing instructions; do not duplicate shared policy. |
| Shared | Root `AGENTS.md` | The only maintained copy of the common development rules; version it with the existing repository. |

For a new `CLAUDE.md`, the complete content is:

```markdown
@AGENTS.md
```

Do not use Windows symlinks, junctions, generated copies or a second independently maintained ruleset. Read existing `AGENTS.md`, `CLAUDE.md`, `.cursor/rules/`, `.claude/rules/` and ancestor instructions before making changes; consolidate common guidance without losing distinct rules. Verify that both tools actually load the correct portfolio rules in fresh sessions; for Claude Code use `/memory` or `/context all` as supported. When working from the parent multi-repository workspace, explicitly read the target repository's rules before editing it; do not assume the sibling rules load automatically or apply across repositories.

The canonical file must include general development standards for the public portfolio and scoped requirements for the admin module:

- Inspect existing patterns before coding; use the existing language, framework, package manager, formatter and test scripts; no unnecessary dependencies, rewrites, or duplicate abstractions.
- Use clean modular architecture, SOLID where useful, strict TypeScript, Vue 3 SFCs and Composition API consistent with the project, typed props/emits and DTOs, reusable components/composables, small cohesive services, meaningful names, and concise documentation of non-obvious behavior. Avoid `any`, unsafe casts, unnecessary watchers, duplicated reactive state, untrusted `v-html`, dead code and placeholder implementations presented as finished.
- Preserve public routes, content, accessibility, responsiveness, Vue I18n localization, Tailwind styling, SEO, `scripts/prerender.mjs` and existing deployment behavior; isolate the admin layout, lazy Vue Router routes, state and API client. Exclude admin routes from prerendering, public sitemap and analytics; never fetch protected data at build time or include credentials in Vite variables/static bundles.
- Treat all user input as untrusted; prevent XSS, CSRF, injection, secret leakage and unsafe logging. Never treat browser-side route guards as authorization; backend admin permissions, separate identity/sessions and MFA are mandatory. No player token reuse, direct database access, or credentials in browser storage/bundles.
- Preserve API contracts; centralize typed API handling; distinguish network, HTTP, unexpected HTML and validation errors; design for cancellation, loading, empty and error states. Never hide a failed operation behind a success message.
- Keep PHP authoritative for game algorithms and PostgreSQL JSONB for versioned mutable gameplay parameters. Respect immutable published rules, battle snapshots, transactional/idempotent changes, and progression safeguards. Reuse backend services only through appropriately authorized use cases.
- Avoid unnecessary network calls, expensive renders, N+1 requests, unbounded lists, large payloads, or persistent bulk Redis caches. Preserve WAF, production PvP restrictions, existing local AWS parity and near-zero-cost constraints.
- Add regression, unit, integration, security and end-to-end tests as applicable; use existing lint, typecheck and build commands. Test public portfolio regressions and negative admin access paths. Report actual commands and outcomes; never fabricate results or remove tests to get a pass.
- Keep changes small, scoped and reviewable. Inspect git status before edits; preserve unrelated local changes. No commit, push, merge, deployment, production migrations, cloud changes, or destructive commands without explicit owner approval. Follow the infra checkpoint and report files, evidence, blockers and next action.
- Maintain English source/comments/docs unless existing conventions differ; keep UI strings consistent with existing i18n; do not store secrets or sensitive environment identifiers in instruction files.

Keep `AGENTS.md` concise and actionable. Use workspace-relative references to the canonical infra specification and checkpoint (confirmed sibling layout), without embedding the full specification. Include actual repository commands discovered during ADM-00. The supplied manifest confirms `dev`, `build`, `prerender` and `preview`; run the existing build (including Vue typecheck and prerender) as a mandatory validation. Do not claim tests/lint ran unless available and executed; propose appropriate Vue-compatible unit/component and browser E2E tooling if missing. Official compatibility references: https://cursor.com/docs/rules and https://code.claude.com/docs/en/memory#share-one-file-with-other-coding-tools.


## 15. Implementation checkpoints (one at a time)

Create `battle-arena-infra/docs/ADMIN_RULES_IMPLEMENTATION_CHECKPOINT.md` during the approved planning checkpoint. Follow existing AWS checkpoint convention, but keep this initiative separate. Each session reads checkpoint and project rules, performs only owner-approved scope, updates status/tests/decisions/blockers/next action, then stops. Statuses: pending, in progress, blocked, completed. No automatic Git/deploy actions.

| ID | Deliverable | Exit criteria / dependency |
|---|---|---|
| ADM-00 | Read-only audit and implementation plan | Actual repos/branches, routes/auth, rule inventory, snapshot gaps, contract/test baseline, edge options, cost risks; owner approves plan. Add documentation/checkpoint and agent rule proposals; apply rules only in confirmed/approved project. |
| ADM-01 | Foundation and persistent agent rules | Canonical `AGENTS.md` plus `CLAUDE.md` import in existing `76techs-portfolio`; both tools verified, existing instructions preserved, approved internal admin module layout; no new repository. |
| ADM-02 | Admin auth, MFA, RBAC and session isolation | Dedicated route/auth stack, secure bootstrap/recovery, audit base and negative security tests. No public admin registration. |
| ADM-03 | Ruleset storage and baseline migration | Additive JSONB schema, immutable history, active pointer, full effective baseline parity; fresh/upgrade tests. |
| ADM-04 | Provider cutover and snapshots | Audit all callers; public API compatible; both modes and rewards pinned; chart version and legacy records handled; progression safeguards. |
| ADM-05 | Admin frontend and read-only API | 76Techs layout/auth, rules version listing/details, API integration and local same-origin smoke. |
| ADM-06 | Draft validation, publication, rollback and audit | Typed editor, atomic lifecycle, permissions/step-up, version impact tests and audit. |
| ADM-07 | End-to-end security and deployment readiness | Full local regression, edge routing/size plan, cost check, backups/rollbacks, updated runbooks, owner-approved production checklist. |
| ADM-08 | Owner-approved staged release | Only after explicit deploy authorization; verify existing stack and player smoke, admin login/MFA and read-only first; controlled publication smoke if approved. |
| ADM-09 | Optional later product operations | Catalog, moves, player support, events, metrics, other products; each separately scoped and authorized. |

ADM-00 is the first task. Do not silently proceed through all phases. If implementation tools cannot inspect the owner-confirmed local `76techs-portfolio` directory, report missing access and provide exact proposed files; do not create a replacement repository or modify the player frontend as a substitute.

## 16. Operational risk register and non-goals

| Risk | Mitigation |
|---|---|
| Admin privilege leak or player/admin session collision | Separate identity/guard/session and backend permissions; negative tests, host/path review, MFA. |
| Inconsistent gameplay during rules publication | Immutable revisions, atomic pointer, complete snapshots and deterministic engine. |
| Level/entitlement regression | Preserve baseline, restrict curve edits pending explicit product migration policy. |
| Duplicate rewards / concurrent edits | Existing XP ledger idempotency, locks, transactional publishing, optimistic draft version. |
| Type chart/catalog drift | Immutable referenced revisions and validated dependencies. |
| WAF blocks draft updates | Bounded patches and accurate error handling; preserve WAF. |
| Free-tier exhaustion | No new paid resources; request/storage/log budget, no bulk Redis payloads. |
| Stale Lambda/container state | Request-scoped resolution; no mutable global rules/session cache. |
| Public repo leaks | Sanitized docs and logs; secrets in existing approved secret store. |
| Admin prerender or analytics leaks | Exclude admin routes, data and analytics; validate static output, public SEO and direct admin navigation. |
| Overbroad AI implementation | Both tool rules, scoped checkpoints, explicit owner approvals, reviewable diffs. |

Non-goals: replacing PHP with DB scripts, adopting MongoDB, separate game/admin backend deployment, new paid infrastructure, player API redesign, enabling production PvP, rebalancing existing XP values during migration, generic multi-product identity, changing the production WAF, altering running catalog imports, or exposing raw administration operations to mobile users.

## 17. Definition of done

- The 76Techs admin is web-only, independently organized and authenticated inside the existing Vue 3 `76techs-portfolio`; public portfolio and player access are unchanged. Existing build and public prerender pass; admin routes are excluded from prerender, sitemap and analytics and reload correctly.
- Admin routes/controllers/requests/resources are clearly separate; shared domain/services are reused safely without duplicated business logic or privilege bypass.
- PostgreSQL owns versioned mutable gameplay parameters; PHP owns the execution of game rules. Public and historical semantics are preserved.
- Published rules cannot be edited in place; every match/reward uses its correct pinned version; publish and rollback are atomic, authorized, audited and tested.
- No unapproved infrastructure, plan upgrades, WAF changes or PvP activation; local and existing production deployment paths remain compatible.
- The existing `76techs-portfolio` repository contains a single canonical `AGENTS.md` and a `CLAUDE.md` import; both agents load the same shared development rules. No separate admin repository or duplicated ruleset exists; tests and runbooks document evidence and limitations.
- Owner receives an implementation summary, changed files, exact commands/results, unresolved risks and next checkpoint; all Git and production changes require explicit approval.
