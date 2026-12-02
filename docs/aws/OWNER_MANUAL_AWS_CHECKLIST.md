# Owner manual checklist — finish production deployment

Ordered actions that **create or change AWS resources**, touch **credentials**, or require the **AWS console**. Engineering for CP-04–CP-09 is in the application repositories.

Do **not** paste secret **values** into chat, git, or this public infra repository. Parameter **names**, role **names**, and already-public web identifiers are OK.

## 0. Prerequisites

- [x] Upstash ACLs applied; live Smoke A **PASS** (CP-05)
- [x] Web S3 + CloudFront + `BattleArena-Web-Deploy` OIDC role exist
- [x] Realtime stack **CREATE_COMPLETE**
- [x] **`BattleArena-Api-Deploy` and `BattleArena-Realtime-Deploy` IAM roles already created** (owner) — **verify** trust + permissions below; do not recreate
- [x] Empty-DB migrate + ConsoleFunction realtime env fixes merged to API `main` (PR #11–#13)
- [ ] Merge Redis/PokéAPI array-cache isolation (+ docs) to API `main`, then redeploy API
- [ ] Owner-approved targeted Redis purge of legacy `pokeapi:*` if still over ~250 MB quota
- [ ] Resume catalog init to national COMPLETE + validate
- [ ] Confirm APP_KEY + Resend SecureStrings and Neon app-role grants
- [ ] CloudFront `/api*` + `/sanctum*` wired and smoked (CP-08)
- [ ] Live prod-smoke (CP-09)

## 1. Parameter Store (`us-east-1`)

SecureString parameters (pass **names** into SAM only):

| Purpose | Status | Typical name pattern (confirm in console) |
|---|---|---|
| APP_KEY | confirm exists | e.g. `/battle-arena/production/app-key` |
| App DB URL (Neon pooled) | exists | (owner’s existing name) |
| Migrator DB URL (Neon direct) | exists | (owner’s existing name) |
| API Redis URL | exists | (owner’s existing name) |
| Realtime Redis URL | exists | (owner’s existing name) |
| Resend API key | confirm exists | e.g. `/battle-arena/production/resend-api-key` |

Never document real passwords or tokens. App uses **pooled** Neon; migrator uses **direct**. Dedicated app vs migrator DB roles.

## 2. IAM — verify existing OIDC deploy roles

### Exact role names / ARNs (account already public via web deploy docs)

| Role | ARN |
|---|---|
| `BattleArena-Web-Deploy` | `arn:aws:iam::555703939808:role/BattleArena-Web-Deploy` |
| `BattleArena-Api-Deploy` | `arn:aws:iam::555703939808:role/BattleArena-Api-Deploy` |
| `BattleArena-Realtime-Deploy` | `arn:aws:iam::555703939808:role/BattleArena-Realtime-Deploy` |

Region: **`us-east-1`**. Stack names: **`battle-arena-api`**, **`battle-arena-realtime`**.

### Trust policy (immutable GitHub OIDC `sub`)

Provider: `token.actions.githubusercontent.com`. Audience: `sts.amazonaws.com`.

Exact `sub` values (`use_immutable_subject: true`):

```text
repo:davisa0876@136485069/battle-arena-api@1469337017:ref:refs/heads/main
repo:davisa0876@136485069/battle-arena-realtime-websocket@1472362338:ref:refs/heads/main
repo:davisa0876@136485069/battle-arena-web@1469340881:ref:refs/heads/main
```

Trust policy skeleton (replace `ROLE_SUB` per role):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Federated": "arn:aws:iam::555703939808:oidc-provider/token.actions.githubusercontent.com"
      },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
          "token.actions.githubusercontent.com:sub": "ROLE_SUB"
        }
      }
    }
  ]
}
```

Do **not** attach `environment:` to deploy jobs without updating `sub`.

### Permissions to verify on `BattleArena-Api-Deploy`

- CloudFormation on stack `battle-arena-api` (+ SAM changeset APIs)
- S3: SAM artifact bucket for this account/region
- IAM: pass/create stack roles (ApiRole/ConsoleRole/MigrateRole)
- Lambda: create/update `${stack}-api|console|migrate`; invoke migrate + console for workflows
- API Gateway v2 HTTP API (+ TagResource may be denied by SCP — see troubleshooting)
- Logs: `/aws/lambda/${stack}-*`
- SSM read only for needed parameter ARNs
- **No** account-wide `iam:*`

### Permissions to verify on `BattleArena-Realtime-Deploy`

- CloudFormation on `battle-arena-realtime`; SAM S3; RealtimeRole; WebSocket API; logs; SSM for realtime Redis only

## 3. GitHub Actions variables (not secrets)

| Repository | Variable | Exact purpose / example shape |
|---|---|---|
| `battle-arena-api` | `AWS_API_DEPLOY_ROLE_ARN` | `arn:aws:iam::555703939808:role/BattleArena-Api-Deploy` |
| `battle-arena-api` | `AWS_API_SAM_PARAMETER_OVERRIDES` | Space-separated `Key=Value`. Use live `RealtimeFunctionName=battle-arena-realtime-realtime` and `PublicWebSocketUrl=wss://3sz6nrg8e9.execute-api.us-east-1.amazonaws.com/prod`. Full template: `battle-arena-api/docs/API_PRODUCTION_DEPLOY.md` |
| `battle-arena-realtime-websocket` | `AWS_REALTIME_DEPLOY_ROLE_ARN` | `arn:aws:iam::555703939808:role/BattleArena-Realtime-Deploy` |
| `battle-arena-realtime-websocket` | `AWS_REALTIME_SAM_PARAMETER_OVERRIDES` | e.g. `RedisRealtimeUrlParameterName=/… AllowedOrigins=https://d1khw7zf8fdoya.cloudfront.net AllowMissingOrigin=true` |
| `battle-arena-web` | `VITE_API_BASE_URL` | **Leave unset** for same-origin `/api` after CP-08 |

Public web identifiers:

| Item | Value |
|---|---|
| CloudFront URL | `https://d1khw7zf8fdoya.cloudfront.net` |
| Distribution ID | `E1D1NEBK0D9NVR` |
| Web bucket | `battle-arena-production-web-555703939808-us-east-1-an` |

## 4. Deploy / migrate / init order (`workflow_dispatch` from `main` only)

Merging to `main` runs **CI only**. Deploy workflows are **`workflow_dispatch` only**.

1. ~~Deploy realtime~~ — **CREATE_COMPLETE**
2. Confirm API GitHub variables + SSM names
3. Actions → **Deploy API to AWS** (prefer dedicated migrate workflow over deploy-time migrate)
4. Actions → **Migrate API database (AWS)**
5. If Redis over quota: dry-run then `--execute` `cache:purge-pokeapi` (**owner approval**; never FLUSH*)
6. Actions → **Init production catalog data (AWS)** until `BA_STATUS=COMPLETE` + validate
7. Execute-api smoke (`/api/health`, creatures list)
8. CloudFront §5, then web redeploy if needed
9. `API_BASE=https://d1khw7zf8fdoya.cloudfront.net node scripts/prod-smoke.mjs` (from infra)

Details: `battle-arena-api/docs/PRODUCTION_MIGRATE_AND_INIT.md`.

## 5. CloudFront (existing distribution) — CP-08

1. Origin: API Gateway HTTP API HTTPS execute-api URL from API stack
2. Behaviours (order): `/api*` → API; `/sanctum*` → API; default `*` → S3/SPA  
   Cache: **CachingDisabled** on API behaviours; all methods
3. SPA 403/404 → `index.html` must **not** apply to `/api*` / `/sanctum*`
4. SAM: `AppUrl` / `FrontendOrigins` / `SanctumStatefulDomains` = `d1khw7zf8fdoya.cloudfront.net`
5. Keep `VITE_API_BASE_URL` unset; redeploy web via **Deploy web to AWS**

## 6. Cost safeguards

- [ ] AWS Budgets alerts active
- [ ] Lambda log retention **7 days**
- [ ] No EventBridge schedules; `GAME_FEATURE_PVP=false`
- [ ] Uptime monitors use `/api/health` only (not `/api/ready`)
- [ ] Upstash storage under free quota (~250 MB); no bulk external API JSON in Redis
- [ ] After one week: Upstash &lt; 500K commands; Neon &lt; 100 CU-hours
- [ ] No additional paid infrastructure

## 7. Common errors (quick reference)

| Error | Fix direction |
|---|---|
| CloudFormation `ROLLBACK_COMPLETE` | Delete failed stack (owner), fix cause, redeploy |
| API Gateway `TagResource` AccessDenied | SCP/tagging workaround — see API deploy doc |
| OIDC `AssumeRoleWithWebIdentity` failure | Align trust `sub` + role ARN variable |
| Missing GitHub Actions repository variables | Set deploy role ARN + SAM overrides |
| Invalid `PUBLIC_WS_URL` | Must be `wss://…`; Console must receive same env as Api |
| Placeholder Neon credentials | Put real pooled/direct URLs in SSM SecureStrings |
| Upstash `ERR DB capacity quota exceeded` | Redeploy array PokéAPI cache; targeted `cache:purge-pokeapi`; resume init |

Full table: `battle-arena-api/docs/API_PRODUCTION_DEPLOY.md`.

## 8. Agent stop lines

- Creating/deleting IAM roles, stacks, budgets, or CloudFront changes without owner request
- Reading/writing SSM SecureString **values**
- `sam deploy` / production `workflow_dispatch` / Redis purge `--execute` without explicit owner approval
