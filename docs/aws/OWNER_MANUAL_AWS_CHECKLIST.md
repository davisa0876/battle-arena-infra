# Owner manual checklist — finish production deployment

Ordered actions that **create or change AWS resources**, touch **credentials**, or require the **AWS console**. Engineering for CP-04–CP-09 is in the application repositories.

Do **not** paste secret **values** into chat, git, or this public infra repository. Parameter **names**, role **names**, and already-public web identifiers are OK.

## 0. Prerequisites

- [x] Upstash ACLs applied; live Smoke A **PASS** (CP-05)
- [x] Web S3 + CloudFront + `BattleArena-Web-Deploy` OIDC role exist
- [x] **`BattleArena-Api-Deploy` and `BattleArena-Realtime-Deploy` IAM roles already created** (owner) — **verify** trust + permissions below; do not recreate
- [ ] Merge feature-branch PRs to `main` (merge order in the session report)
- [ ] Create SSM SecureStrings still pending: **APP_KEY**, **Resend API key**
- [ ] Confirm Neon pooled (app) + direct (migrator) URLs and app-role grants on migrator-created objects

## 1. Parameter Store (`us-east-1`)

SecureString parameters (pass **names** into SAM only):

| Purpose | Status | Typical name pattern (confirm in console) |
|---|---|---|
| APP_KEY | **pending create** | e.g. `/battle-arena/production/app-key` |
| App DB URL (Neon pooled) | exists | (owner’s existing name) |
| Migrator DB URL (Neon direct) | exists | (owner’s existing name) |
| API Redis URL | exists | (owner’s existing name) |
| Realtime Redis URL | exists | (owner’s existing name) |
| Resend API key | **pending create** | e.g. `/battle-arena/production/resend-api-key` |

## 2. IAM — verify existing OIDC deploy roles

### Exact role names / ARNs (account already public via web deploy docs)

| Role | ARN |
|---|---|
| `BattleArena-Web-Deploy` | `arn:aws:iam::555703939808:role/BattleArena-Web-Deploy` |
| `BattleArena-Api-Deploy` | `arn:aws:iam::555703939808:role/BattleArena-Api-Deploy` |
| `BattleArena-Realtime-Deploy` | `arn:aws:iam::555703939808:role/BattleArena-Realtime-Deploy` |

Region: **`us-east-1`**. Stack names used by workflows: **`battle-arena-api`**, **`battle-arena-realtime`**.

### Trust policy (immutable GitHub OIDC `sub`)

Provider: `token.actions.githubusercontent.com`. Audience: `sts.amazonaws.com`.

Fetch current customization (must match trust `sub`):

```bash
curl -sS https://api.github.com/repos/davisa0876/battle-arena-api/actions/oidc/customization/sub
curl -sS https://api.github.com/repos/davisa0876/battle-arena-realtime-websocket/actions/oidc/customization/sub
```

Expected shape when `use_immutable_subject: true` (IDs from GitHub API; confirm before editing trust):

```text
repo:davisa0876@<OWNER_ID>/battle-arena-api@<REPO_ID>:ref:refs/heads/main
repo:davisa0876@<OWNER_ID>/battle-arena-realtime-websocket@<REPO_ID>:ref:refs/heads/main
```

Web reference (already working):

```text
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

Least privilege for `sam deploy` of stack `battle-arena-api` (adjust if owner used tighter resource ARNs):

- CloudFormation: create/update/describe stack `battle-arena-api` (+ changeset APIs SAM uses)
- S3: SAM artifact bucket (`resolve-s3`) — list/put/get on the managed SAM bucket for this account/region
- IAM: pass/create roles named by the stack (ApiRole/ConsoleRole/MigrateRole) — prefer `iam:PassRole` only on those roles after first deploy
- Lambda: create/update functions `${stack}-api|console|migrate`, invoke migrate for optional workflow step
- API Gateway v2 HTTP API + integrations/routes/stages for the stack
- Logs: create/manage log groups `/aws/lambda/${stack}-*`
- SSM: `ssm:GetParameters` / `GetParameter` **only** on the five API-related parameter ARNs (APP_KEY, app DB, Redis API, Resend; migrator for migrate function only via stack roles — deploy role typically needs read to validate template params if used, otherwise not)
- **No** wildcard `*` on unrelated accounts/resources; **no** `iam:*` account-wide

### Permissions to verify on `BattleArena-Realtime-Deploy`

- CloudFormation on stack `battle-arena-realtime`
- S3 SAM artifacts
- IAM pass/create for RealtimeRole
- Lambda create/update `${stack}-realtime`
- API Gateway v2 **WebSocket** API/routes/integrations/stages/deployments
- Logs for `/aws/lambda/${stack}-realtime`
- SSM read for the **realtime Redis** parameter name only

## 3. GitHub Actions variables (not secrets)

| Repository | Variable | Exact purpose / example shape |
|---|---|---|
| `battle-arena-api` | `AWS_API_DEPLOY_ROLE_ARN` | `arn:aws:iam::555703939808:role/BattleArena-Api-Deploy` |
| `battle-arena-api` | `AWS_API_SAM_PARAMETER_OVERRIDES` | Space-separated `Key=Value` for SAM (no secret values), e.g. `AppKeyParameterName=/… DatabaseAppUrlParameterName=/… DatabaseMigratorUrlParameterName=/… RedisApiUrlParameterName=/… ResendApiKeyParameterName=/… AssetsBucketName=… RealtimeFunctionName=battle-arena-realtime-realtime AppUrl=https://d1khw7zf8fdoya.cloudfront.net FrontendOrigins=https://d1khw7zf8fdoya.cloudfront.net PublicWebSocketUrl=wss://…/prod MailFromAddress=noreply@… SanctumStatefulDomains=d1khw7zf8fdoya.cloudfront.net SessionDomain=` |
| `battle-arena-realtime-websocket` | `AWS_REALTIME_DEPLOY_ROLE_ARN` | `arn:aws:iam::555703939808:role/BattleArena-Realtime-Deploy` |
| `battle-arena-realtime-websocket` | `AWS_REALTIME_SAM_PARAMETER_OVERRIDES` | e.g. `RedisRealtimeUrlParameterName=/… AllowedOrigins=https://d1khw7zf8fdoya.cloudfront.net AllowMissingOrigin=true` |
| `battle-arena-web` | `VITE_API_BASE_URL` | **Leave unset** for same-origin `/api` after CP-08 |

Public web identifiers (already in web workflow):

| Item | Value |
|---|---|
| CloudFront URL | `https://d1khw7zf8fdoya.cloudfront.net` |
| Distribution ID | `E1D1NEBK0D9NVR` |
| Web bucket | `battle-arena-production-web-555703939808-us-east-1-an` |

## 4. Deploy order (manual `workflow_dispatch` from `main` only)

Merging to `main` runs **CI only**. Deploy workflows are **`workflow_dispatch` only** — merge does **not** auto-deploy.

1. Actions → **Deploy realtime to AWS** → note `WebSocketUri`, `RealtimeFunctionName`
2. Actions → **Deploy API to AWS** (fill overrides including those outputs; optional `run_migrations`)
3. Smoke B–D (audit §10) against production URLs
4. CloudFront §5, then web redeploy if needed
5. `API_BASE=https://d1khw7zf8fdoya.cloudfront.net node scripts/prod-smoke.mjs` (from infra)

## 5. CloudFront (existing distribution) — CP-08

1. Origin: API Gateway HTTP API HTTPS execute-api URL from API stack
2. Behaviours (order): `/api*` → API; `/sanctum*` → API; default `*` → S3/SPA  
   Cache: **CachingDisabled** on API behaviours; all methods
3. SPA 403/404 → `index.html` must **not** apply to `/api*` / `/sanctum*`
4. SAM: `AppUrl` / `FrontendOrigins` / `SanctumStatefulDomains` = `d1khw7zf8fdoya.cloudfront.net` (https origins / host as required)
5. Keep `VITE_API_BASE_URL` unset; redeploy web via **Deploy web to AWS**

## 6. Cost safeguards

- [ ] AWS Budgets alerts active
- [ ] Lambda log retention **7 days** (templates set this)
- [ ] No EventBridge schedules; `GAME_FEATURE_PVP=false`
- [ ] Uptime monitors use `/api/health` only (not `/api/ready`)
- [ ] After one week: Upstash &lt; 500K commands; Neon &lt; 100 CU-hours

## 7. Agent stop lines

- Creating/deleting IAM roles, stacks, budgets, or CloudFront changes without owner request
- Reading/writing SSM SecureString **values**
- `sam deploy` / production `workflow_dispatch` without explicit owner approval
