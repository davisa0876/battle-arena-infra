# ADM-04 plan: provider cutover and match snapshots

**Status:** approved by the owner 2026-12-03, with the recommendation in §11 accepted for O1–O8. Release A (04.0, 04.1) implemented locally, see §13; release B not started.
Base: `battle-arena-api` `feat/admin-auth` `0fc2726`. Spec §8–§9, §12.

## 1. Findings (verified in source, or in the local database where stated)

| # | Finding | Consequence |
|---|---|---|
| F1 | PvE rewards are read from live config at settlement; PvE stores no reward snapshot. | A publication changes the reward of a running match. |
| F2 | PvP stores `reward_snapshot` but `PvpBattleTerminalService` settles through `BattleRewardService`, which ignores it. | Same. |
| F3 | `BattleRewardService` rechecks minimum trainer level at settlement. | Raising a minimum mid-match throws, rolls back the final turn and can leave the match unfinishable. |
| F4 | `StartPveBattleService` and `CombatantFactory` read rules several times per start; PvP `ready()` reads rules, rewards and the minimum level separately (the last via `config()`). | With a database source, one start could mix two revisions. |
| F5 | The type chart is loaded per turn by the snapshot's rules version; `SeedCombatDataService` upserts rows in place and runs on every combat import. | The chart of a running match can change. |
| F6 | **Local database: 120 chart rows for `pve-0.1`, none for `pve-0.2`** (the current combat version). A missing chart silently means every multiplier is 1.0. | New local matches have no type effectiveness. Production was not inspected. |
| F7 | A snapshot without rule keys is parsed with `BattleRules::defaults()` (random damage 0.9–1.0, version `pve-0.1`). Local rows with `{"seed":"pvp_preview",...}` are of this kind (dev seeder data). | That is today's legacy behaviour; it must be frozen explicitly. |
| F8 | ADM-03 schema allows reward `0`, but `awardXp` throws for amounts of 0 or less. | A valid publication could block settlement. |
| F9 | Level derivation (`levelForTotalXp`) is used by settlement, selection entitlements, catalog presenter and `TrainerProgressResource` (resolved via `app()` per resource). | Progression cannot be match-pinned; naive resolution would be one query per listed player and profile endpoints would depend on the ruleset. |
| F10 | Merging to `main` auto-deploys after CI; migrations run only by manual dispatch, after deploy. | Code that writes new battle columns would fail between deploy and migrate. |
| F11 | Direct `config()` readers: `PvpCombatService`, `PvpLobbyException`, `SelectStarterRequest`; `OwnedCreatureResource` reads only a feature flag and stays unchanged. Starters are read by request validation, acquisition service and catalog presenter. | All must use one resolved object. |
| F12 | Eight test files override gameplay config at runtime. | They will not affect a database source. |
| F13 | `fromGameConfig` rejects unknown `game.*` keys. | The source switch must live outside `config/game.php`. |

## 2. Design (extends ADM-03; schema shape unchanged)

- `GameRulesProvider::current(): ResolvedGameRules` (ruleset id and revision, plus the immutable
  `GameRuleset` with typed accessors). Implementations: config (current behaviour) and database
  (one joined query on pointer and ruleset, checksum verified).
- Source chosen by `GAME_RULES_SOURCE=config|database` in a new `config/game_rules.php`, backed enum,
  default `config`. An unknown value is an error. No automatic fallback in either direction.
- Scoped container binding memoizes per request or command. No Redis, no static state.
- A use case resolves once and passes the object down. Policies receive typed rules, not the config
  repository. Combat engine, damage calculator and RNG are not edited.
- Operational values stay in config: features and PvP master gate, avatar, URLs, rate limits,
  `pve.version_group`, `learn_methods`, `mvp_move_slugs`, all of `config/pvp.php`.
- Database source with no or invalid ruleset: `503`, code `game_rules_unavailable`, messages in the
  five locales, logged without payload.

## 3. Match pinning

| Pinned at start | PvE | PvP |
|---|---|---|
| `game_ruleset_id` (new, nullable FK) | add | add |
| Combat rules | `rules_snapshot` (exists) | exists |
| Rewards | `reward_snapshot` (new, nullable) | exists; start settling from it |
| `type_chart_version` (new, nullable) | add | add |
| Eligibility | checked at start only | checked at start only |

PvP pins when the battle row is created in `ready()`, not at invitation or creature selection.
Settlement keeps the existing row locks, `reward_processed` / `rewards_processed` flags and the
unique XP idempotency key; only the source of the amount changes.

**Type chart (approved P-06):** new `type_chart_versions` (version, checksum, row count, sealed at).
Rows of a sealed version cannot be inserted, updated or deleted (pgsql and sqlite triggers). The
importer becomes insert-only and fails on a differing sealed chart. A reserved `neutral` version
represents "no chart". A ruleset is usable only if its combat version has a sealed chart.

**Concurrent publication:** published rows are immutable and the pointer switch is one statement,
so a single joined read inside the start transaction yields exactly one revision. Publication
committed before that read applies; after it, the match keeps the old one. No new locks.

## 4. Legacy matches

| Case | Behaviour |
|---|---|
| Finished | Never recomputed; stays readable. |
| Active, full snapshot, no ruleset id | Combat from snapshot. PvE reward from an explicit legacy table (10/5), PvP from its snapshot. |
| Active, empty or partial snapshot | Frozen `LegacyBattleRules` equal to today's defaults; never the active ruleset. |
| Active, no `type_chart_version` | Data migration pins it once: the matching version if rows exist at migration time, else `neutral`. |
| New match | Strict snapshot: a missing key is an error, never a default. |

## 5. Sequence

| Step | Content | Release |
|---|---|---|
| 04.0 | Characterization tests on current code: golden `GET /api/game/rules` body, seeded PvE and PvP replays, reward and legacy-row behaviour. | A |
| 04.1 | Expand migration only: new columns, `type_chart_versions`, legacy chart pinning, insert-only importer. Nothing reads the columns yet. | A (deploy, migrate, seed chart and baseline, `--check`) |
| 04.2 | Provider, typed accessors, reward minimum of 1, progression-equals-baseline guard; config source default. | B |
| 04.3 | Convert consumers: public rules, eligibility, selection, starters, progression, previews. | B |
| 04.4 | Pin and settle matches (PvE, then PvP); legacy mapping; remove live recheck at settlement. | B |
| 04.5 | Database-source tests, CI job, query budgets, coverage. | B |
| 04.6 | Local switch to `database`; full suite, PostgreSQL tests, smoke. | B |
| 04.7 | Production switch: separate owner approval (ADM-08). Removing the config source is a later change. | later |

Release A must be migrated before release B is merged (F10). This plan approves no release.

## 6. Affected files (`battle-arena-api`)

- **New:** `config/game_rules.php`; `app/Domain/GameRules/{Enums/GameRulesSource, ResolvedGameRules, LegacyBattleRules}`;
  `app/Application/GameRules/{GameRulesProvider, ConfigGameRulesProvider, DatabaseGameRulesProvider}`;
  unavailable-rules exception; one or two migrations; chart version model.
- **ADM-03 extensions:** `GameRuleset` accessors, `GameRulesetSchemaV1` reward minimum and progression guard,
  `ActiveRulesetReader` single query.
- **Consumers:** `PveRulesProvider`, `GameRulesService`, `BattleRewardPolicy`, `BattleRewardService`,
  `BattleEligibilityPolicy`, `CreatureSelectionPolicy`, `SelectionEntitlementService`,
  `TrainerProgressionService`, `TrainerProgressResource`, `CreatureAcquisitionService`,
  `CatalogSelectionPresenter`, `CreatureCombatPreviewService`, `SelectStarterRequest`,
  `AwardTrainerXpCommand`.
- **Matches:** `StartPveBattleService`, `CombatantFactory`, `BattleStateMapper`, `SubmitPve{Attack,Defense}Service`,
  `CompletePveBattleService`, `PveBattleStatsService`, `PvpCombatService`, `PvpBattleStateMapper`,
  `PvpBattleTerminalService`, `PvpLobbyService`, `PvpLobbyException`, `PvpOnlineOpponentsService`,
  battle models.
- **Chart:** `SeedCombatDataService`, `CombatMovesImportService`, `ProductionCatalogBootstrapService`, `TypeEffectiveness`.
- **Other:** `AppServiceProvider`, `bootstrap/app.php`, `lang/*/api.php`, `.env.example`, `template.yaml`,
  `.github/workflows/ci.yml`, `docs/openapi.*` (503 only), `PvpPreviewTrainersSeeder` (check), ADR.
- **Infra:** `compose.yaml` source variable. Web, mobile and portfolio: none.

## 7. Data migration

Additive only. `pve_battles`: `game_ruleset_id`, `reward_snapshot`, `type_chart_version`.
`pvp_battles`: `game_ruleset_id`, `type_chart_version`. New `type_chart_versions`, sealing existing
charts. One backfill of `type_chart_version` on **active** battles. No XP, level, collection or
snapshot value is rewritten. Rollback is the source switch; columns remain.

## 8. Risks

| Risk | Mitigation |
|---|---|
| Deploy ahead of migration (F10) | Two releases. |
| Missing `pve-0.2` chart (F6) | Decide O1 before 04.1; check production read-only first. |
| Ruleset outage blocks profiles and settlement | Fail closed, retryable rollback; baseline check before switching. |
| Stored baseline drifts from config before switch | `seed-baseline --check` is a gate. |
| Hidden consumer left on config | Test: with database source and poisoned gameplay config, all flows match golden results. |
| Config and database modes diverge | Same characterization tests run under both. |
| Coverage gate | See §10. |

## 9. Acceptance criteria

1. Under both sources the public rules body is byte-identical to the golden file.
2. Seeded PvE and PvP matches produce identical events, damage, RNG cursor and rewards as before.
3. Publishing mid-match changes nothing in that match (rules, reward, chart, eligibility); the next match uses the new revision.
4. Duplicate or retried terminal actions award once.
5. Legacy cases of §4 behave as listed.
6. Database source without a valid ruleset: 503 on new operations, no battle row, no XP, no config read.
7. Existing player rows are unchanged by migrations and switch.
8. At most one ruleset query per request, including player lists; one chart query per resolving turn.
9. PvP stays off unless `GAME_FEATURE_PVP` is true; production default unchanged.
10. Full suite, PostgreSQL tests, PHPStan, smoke pass; CI coverage at or above 92%.

## 10. Tests

| Area | Tests |
|---|---|
| Parity | Golden rules body; level 1–100 tables; seeded PvE/PvP replays; both sources. |
| Pinning | Publish between start and each of: attack, defense, finish, abandon, forfeit, timeout. |
| Rewards | PvE and PvP from snapshot; double finish; XP key collision; raised minimum mid-match. |
| Progression | XP, levels, entitlements and collection unchanged; changed-curve ruleset rejected. |
| Chart | Sealed rows refuse writes (both databases); importer rerun; different chart needs new version; neutral pin. |
| Legacy | Null, partial and seeder snapshots; missing reward snapshot; backfill. |
| Failure | No pointer, checksum mismatch, unsupported schema, unknown source value, database error. |
| Concurrency (PostgreSQL) | Two connections: publish committed before and after the start read. |
| Queries | Count assertions on rules endpoint, player list, start, turn, settlement. |

Coverage: no driver exists locally and the gate has not run on the ADM-02/03 code. Add tests with
each step; measure through a pull request CI run, or locally if O8 is approved.

## 11. Owner decisions (resolved 2026-12-03: recommendations accepted)

| # | Decision | Accepted answer |
|---|---|---|
| O1 | Chart for `pve-0.2`: seed it (new matches gain type effectiveness, a visible change where it is missing) or keep neutral. | Read production chart rows first (read-only, by the owner). If production has none, keep neutral in ADM-04 and enable the chart as a separate, announced rules change. |
| O2 | Empty or partial legacy snapshots. | Freeze today's defaults. |
| O3 | Ruleset unavailable: should profile and progress endpoints fail too? | Yes, 503; one authoritative curve. |
| O4 | Two releases and the `GAME_RULES_SOURCE` switch. | Approve. |
| O5 | Locked values until a policy exists. | Lock progression; leave selection and eligibility publishable in ADM-06. |
| O6 | Reward minimum. | At least 1. |
| O7 | PvP forfeit and timeout XP stays in `config/pvp.php` (only 0 supported). | Keep. |
| O8 | Allow downloading a coverage driver into a local throwaway image. | Approve; otherwise rely on CI. |

## 12. Not in ADM-04

Publication, drafts, rollback and admin UI (ADM-05/06); ADM-07 requirements; balance changes; releases.

## 13. Release A status (2026-12-03)

Implemented on `battle-arena-api` `feat/admin-auth`, uncommitted. Not pushed, merged or deployed.

- **04.0:** `tests/Feature/Characterization/` with golden files for the public rules body, seeded PvE
  replays (easy, normal, null snapshot, seeder snapshot) and one seeded PvP replay. Recorded on the
  unchanged code; `RECORD_GOLDEN=1` rewrites them on purpose.
- **04.1:** migration `2026_12_03_300000_add_match_rule_pins_and_type_chart_versions` (columns,
  `type_chart_versions`, sealing triggers, one-time pinning of active matches), `TypeChartVersion`,
  `TypeChartChecksum`, insert-only importer. Gameplay reads none of the new columns.
- **Verified:** full suite 751 passed, 4 warnings, 0 failed; PostgreSQL tests 5/5; PHPStan no errors;
  Pint on changed files has one finding, in lines of `CombatMovesImportService` this change did not
  touch. Migration rehearsed on a disposable copy of the local database: match, progress and chart
  rows unchanged; `pve-0.1` (120 rows) and `neutral` sealed; no active match to pin. The local
  database itself is not migrated, so a combat import there fails until it is.
- **Re-validated 2026-12-03 (later session, same uncommitted tree):** full suite (Docker `api`)
  751 passed, 4 warnings, 0 failed; PostgreSQL tests `--fail-on-skipped` 5/5 (61 assertions) on a
  disposable database, dropped afterwards; PHPStan no errors; Pint on the 21 changed/added files: the
  same single finding (`unary_operator_space` on `&$` closure captures that exist unchanged in
  `HEAD`), left as is.
- **Coverage (O8, local throwaway `php:8.4-cli` + pcov image, offline, removed afterwards):**
  `phpunit.unit-coverage.xml` Domain+Application lines **93.11%** (5296/5688), gate 92% met;
  755 tests, 1 skipped (GD avatar test: the throwaway image has no GD). Release A files:
  `TypeChartChecksum` 100%, `SeedCombatDataService` 99.1%, `CombatMovesImportService` 86.8%.
  `artisan test --coverage` printed no report in that image, so the figure comes from
  `phpunit --coverage-text` with the same configuration.
- **Not verified:** a CI run (no push approved), production data.

**Release A runbook notes (no release is approved):**
- Do not run catalog or combat imports between deploy and migrate: the importer needs the new table.
- Every combat import creates and seals the current chart if it is missing, as it creates it today.
  If production has no `pve-0.2` rows (O1: keep neutral), do not run a combat import or seed there.
- If the production chart differs from the fixture, the migration seals it as it is and later combat
  imports fail until the change is published under a new rules version.

**Open for release B:**
- Matches started after the release A migration and before release B have no pinned chart. Release B
  needs a second, idempotent pinning step for active matches.
- If O1 ends as neutral, 04.2 must say how a ruleset whose combat version has no sealed chart pins
  `neutral`, since §3 otherwise treats it as unusable.
