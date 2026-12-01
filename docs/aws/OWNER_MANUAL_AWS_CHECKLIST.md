# Owner manual checklist — finish production deployment

Ordered actions that **create AWS resources**, touch **credentials**, or require the **AWS console**. Engineering prep for CP-06–CP-09 is in the application repositories; this list is what only the owner (or a privileged identity) can finish.

Do **not** paste secret values into chat, git, or this public infra repository. Pass **parameter names** and non-secret ARNs only.

## 0. Prerequisites (already done unless noted)

- [x] Upstash ACLs applied; live Smoke A **PASS** (CP-05)
- [x] Web S3 + CloudFront + OIDC deploy role exist
- [ ] Merge CP-04/CP-05 feature branches to `main` (API, realtime, infra)
- [ ] Create SSM SecureStrings still pending: **APP_KEY**, **Resend API key**
- [ ] Confirm Neon pooled (app) + direct (migrator) URLs and role grants

## 1. Parameter Store (`us-east-1`)

Create or confirm SecureString parameters (names only into SAM):

| Purpose | Status |
|---|---|
| APP_KEY | **pending** |
| App DB URL (Neon pooled) | exists |
| Migrator DB URL (Neon direct) | exists |
| API Redis URL | exists |
| Realtime Redis URL | exists |
| Resend API key | **pending** |

## 2. IAM — GitHub OIDC deploy roles

Mirror `BattleArena-Web-Deploy`. Use **immutable** `sub` claims (`repo:OWNER@ID/REPO@ID:ref:refs/heads/main`). Check:

```bash
curl -sS https://api.github.com/repos/davisa0876/battle-arena-api/actions/oidc/customization/sub
curl -sS https://api.github.com/repos/davisa0876/battle-arena-realtime-websocket/actions/oidc/customization/sub
```

Create:

1. **`BattleArena-Api-Deploy`** — CloudFormation on `battle-arena-api` stack; S3 for SAM artifacts; Lambda/IAM/HTTP API/Logs/SSM read of parameter **names** used by the stack; invoke migrate function only for that stack.
2. **`BattleArena-Realtime-Deploy`** — same pattern for `battle-arena-realtime` stack (WebSocket API + realtime Lambda).

Set GitHub Actions **variables** (not secrets):

| Repository | Variable | Content |
|---|---|---|
| API | `AWS_API_DEPLOY_ROLE_ARN` | role ARN |
| API | `AWS_API_SAM_PARAMETER_OVERRIDES` | non-secret `sam deploy --parameter-overrides …` string |
| Realtime | `AWS_REALTIME_DEPLOY_ROLE_ARN` | role ARN |
| Realtime | `AWS_REALTIME_SAM_PARAMETER_OVERRIDES` | non-secret overrides |

## 3. Deploy order (manual workflow_dispatch from `main`)

1. Deploy **realtime** (`Deploy realtime to AWS`) → note `WebSocketUri` and `RealtimeFunctionName` outputs.
2. Deploy **API** with those values in parameter overrides (`PublicWebSocketUrl`, `RealtimeFunctionName`, `AppUrl`, `FrontendOrigins`, SSM names, assets bucket, mail from).
3. Optionally enable **run_migrations** on the API workflow once (or invoke migrate Lambda manually).
4. Smoke B–D (see `REDIS`/Neon/API/realtime plans in the audit §10).

## 4. CloudFront (existing distribution) — CP-08

Recommended (D3): path routing on the **existing** distribution (no new distribution cost).

1. Add origins: API Gateway HTTP API (HTTPS); optionally leave WebSocket on `execute-api` `wss://` (browser gets `ws_url` from tickets — no CloudFront required for WS).
2. Behaviours (order matters):
   - `/api*` → API origin (cache policy **CachingDisabled**; origin request policy AllViewerExceptHostHeader or equivalent; allow all methods)
   - `/sanctum*` → API origin (same)
   - Default `*` → S3/SPA origin
3. **Remove or narrow** custom error responses that map 403/404 → `index.html` so they **do not** apply to `/api*` and `/sanctum*` (otherwise API errors become HTML 200). Prefer a **viewer-request** Function/CloudFront Function that rewrites only non-file SPA paths under the default behaviour.
4. Cookie login: keep web and API same-site via this path routing; set API `FRONTEND_URL` / `SANCTUM_STATEFUL_DOMAINS` to the CloudFront (or custom) host; `SESSION_DOMAIN` parent if using a custom domain.
5. Leave web repo variable `VITE_API_BASE_URL` **unset** for same-origin `/api` calls, then redeploy web.

## 5. Cost safeguards

- [ ] Confirm AWS Budgets alerts still active
- [ ] Confirm Lambda log groups retain **7 days** (SAM templates set this)
- [ ] Do **not** create EventBridge schedules
- [ ] Do **not** enable `GAME_FEATURE_PVP` in production
- [ ] Do **not** point uptime monitors at `/api/ready` (use `/api/health`)
- [ ] After one week: Upstash commands &lt; 500K; Neon CU-hours &lt; 100

## 6. Stop lines (agent must not do these)

- Creating IAM roles, stacks, budgets, or CloudFront changes
- Reading or writing SSM SecureString **values**
- `sam deploy` / workflow_dispatch against production without explicit owner approval
- Merge/push without owner approval
