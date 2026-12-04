# Manual production setup of the 76Techs / Battle Arena administration

For the owner. Every AWS and GitHub-settings action below is performed manually; Claude Code has no
AWS access and merges or deploys nothing without explicit approval. Design:
`ADMIN_CLOUDFRONT_ROUTING_PLAN.md`. Status: `ADMIN_RULES_IMPLEMENTATION_CHECKPOINT.md`.

**Never paste into chats, commits or tickets:** secrets, passwords, password hashes, MFA keys,
recovery codes, access keys, account IDs, distribution IDs.

Console labels can differ slightly between AWS UI versions. Costs are expectations, not quotes:
confirm on the current AWS pricing pages, and stop if the console asks for a plan upgrade.
`AdminEnabled` stays `false` until step 12. The site stays on the **Free flat-rate plan**: if the
console refuses a setting or asks for an upgrade, stop.

| Step | Action | Changes production |
|---|---|---|
| 1 | Inspect CloudFront | **done 2026-12-04** |
| 2 | Create the origin secret (SSM) | new unused parameter |
| 3 | Merge API PR #23 | deploys the API |
| 4 | Pass the secret to the API, admin off | deploys the API |
| 5 | Verify database prerequisites | no (read only) |
| 6 | Seed the rules baseline | adds one ruleset |
| 7 | Merge portfolio PR #17 | deploys the site |
| 8 | Replace the static viewer-request function | yes |
| 9 | Remove the 403 -> 200 error response | yes |
| 10 | Add the `/api/admin/*` behaviour | yes |
| 11 | Create the first administrator | adds one account |
| 12 | Enable administration | deploys the API |
| 13 | Final verification | no |

Placeholders: `<api-host>` is the host of the `HttpApiUrl` output (CloudFormation, region
`us-east-1`, stack `battle-arena-api`, tab Outputs). The site is `https://www.76techs.com`.
Keep the order: step 9 before step 10, otherwise API errors reach the browser as the home page.

## Routing design for the Free plan

| Need | Solution |
|---|---|
| Custom origin request policy is not available | Managed `AllViewerExceptHostHeader` plus the viewer-request function `76techs-admin-edge` |
| It forwards every cookie and header | The function keeps only `ba_admin_session` and removes `Authorization` |
| Client address without spoofable headers | The function overwrites `X-Admin-Viewer-IP` with `event.viewer.ip`; the API reads it only after the secret check, and in production answers 404 without it. `X-Forwarded-For` and `CloudFront-Viewer-Address` are ignored |
| Direct API Gateway access | Origin custom header `X-Origin-Verify` (CloudFront overwrites a viewer-sent value) |
| 403 -> `index.html` 200 applies to the whole distribution | Removed; `76techs-static-router` routes clean URLs to the prerendered objects |

Rejected managed policies: `AllViewer` and `AllViewerAndCloudFrontHeaders-2022-06` forward `Host`
(API Gateway rejects it); the CORS, user-agent and host-only policies drop the cookie or CSRF header.

**Accepted limits (unknown-URL behaviour accepted by the owner, 2026-12-04):** a URL with no page (typo, removed post) answers S3's plain
403 XML instead of the home page with status 200; a friendly 404 is not possible without an error
response, which would also rewrite API errors. Someone holding the origin secret can call the API
Gateway directly and choose the recorded address; sign-in, MFA, CSRF, RBAC and account-keyed
throttling still apply.

AWS references: CloudFront developer guide, "flat-rate pricing plan", "managed origin request
policies", "add custom headers to origin requests", "CloudFront Functions event structure".

---

## Step 1 — Inspect CloudFront

Done by the owner on 2026-12-04: Free flat-rate plan; WAF core protections on; one S3 origin
(`76tech-web-prod`); only `Default (*)` (redirect HTTP to HTTPS, `CachingOptimized`, no origin
request policy); default root object `index.html`; custom error response 403 -> `/index.html` 200,
TTL 10 s; function `redirect-apex-to-www` on `Default (*)` viewer request, no KeyValueStore.
`battle-arena-spa-router` belongs to another application: do not modify it.

## Step 2 — Create the origin secret

**Generate** it on your machine (PowerShell; 64 hexadecimal characters, copied to the clipboard,
not printed):

```powershell
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [BitConverter]::ToString($b).Replace('-','').ToLower() | Set-Clipboard
```

**Navigation:** AWS Console → region `us-east-1` → Systems Manager → Parameter Store → Create parameter.

| Field | Value |
|---|---|
| Name | `/battle-arena/api/admin-origin-secret` (any path is fine; use the same name in step 4) |
| Tier | Standard |
| Type | SecureString |
| KMS key source | My current account, `alias/aws/ssm` (as your other API parameters, unless they use another key) |
| Value | paste from the clipboard |

Keep the clipboard or a password manager copy for step 10.

- **Security:** proves a request came through CloudFront. Whoever knows it can bypass the WAF on
  admin routes (sign-in, MFA, CSRF and throttling still apply). It will also be readable by anyone
  allowed to read the distribution configuration.
- **Cost:** standard parameters have no storage charge; KMS decrypt requests are negligible.
- **Validation:** the parameter is listed as SecureString, tier Standard.
- **Rollback:** delete the parameter (only while step 4 has not been done).

## Step 3 — Merge API PR #23 (your approval; deploys)

**Navigation:** GitHub → `battle-arena-api` → Pull requests → #23 → confirm all checks pass → Merge.

- **Security:** only lets the deploy accept two optional parameters; nothing is enabled.
- **Cost:** none beyond normal CI and deploy.
- **Validation:** Actions → CI on `main` succeeds, then "Deploy API to AWS" succeeds.
  `curl.exe -s -i https://<api-host>/api/health` answers 200.
- **Rollback:** revert the pull request on GitHub and merge the revert.

## Step 4 — Pass the secret to the API, administration off

**Navigation:** GitHub → `battle-arena-api` → Settings → Secrets and variables → Actions → Variables →
`AWS_API_SAM_PARAMETER_OVERRIDES` → Edit. Copy the current value somewhere private first, then
append, separated by spaces:

```text
AdminOriginSecretParameterName=/battle-arena/api/admin-origin-secret AdminEnabled=false
```

Then Actions → "Deploy API to AWS" → Run workflow → branch `main`, **run_migrations unchecked**.

- **Security:** the variable holds only the parameter name. The API role gains read access to that one parameter.
- **Cost:** none expected.
- **Validation:** workflow succeeds; `/api/health` is 200; the game still works;
  `curl.exe -s -i https://<api-host>/api/admin/csrf-cookie` answers **404** JSON.
- **Rollback:** restore the saved variable value and run the workflow again. If the deploy fails,
  CloudFormation rolls the stack back by itself; send me the error without identifiers.

## Step 5 — Verify database prerequisites (read only)

Migrations ran on 2026-12-04 (run 47246413900). Before seeding, run `admin-production-db-check.sql`
in the Neon SQL editor on the production branch (replace `APP_ROLE` in query 6 with the user name of
the application connection; do not share connection strings). Then start and finish one PvE battle.

- **Security:** read-only transaction. **Cost:** negligible.
- **Validation:** every result matches the comment above its query; the battle awards XP.
- **Rollback:** not needed. If anything differs, stop and send me the result rows.

## Step 6 — Seed the rules baseline

**Navigation:** AWS Console → Lambda → `battle-arena-api-console` → Test → new event (do not save it).

Event, then a second run with the check:

```json
"game-rules:seed-baseline"
```

```json
"game-rules:seed-baseline --check"
```

- **Security:** no secrets involved.
- **Cost:** two short invocations.
- **Validation:** both succeed with `"exitCode": 0` (a failing command appears as a function error);
  the check reports that the active ruleset matches the configuration.
- **Rollback:** none needed. The game keeps reading rules from configuration (`GAME_RULES_SOURCE`
  is not set in production). **Publishing rules in the admin will therefore not change gameplay**
  until a separate, approved change switches the source.

## Step 7 — Merge portfolio PR #17 (your approval; deploys)

Done before the CloudFront changes: the current 403 mapping keeps every public URL working, and the
deploy adds `admin-shell.html` and the prerendered `/privacy-animalkidsquiz` page, which until now
existed only through that mapping.

**Navigation:** GitHub → `76tech` → Pull requests → #17 → Ready for review → checks pass → Merge.

- **Security:** publishes the admin front-end code. It holds no secrets; the API enforces access.
- **Cost:** normal S3 upload and the existing `/*` invalidation.
- **Validation:** deploy workflow succeeds. `curl.exe -s https://www.76techs.com/privacy-animalkidsquiz/index.html`
  contains `AnimalKidsQuiz Privacy Policy`; `/admin-shell.html` answers 200; home, a blog post and
  `/robots.txt` (contains `Disallow: /admin`) work.
- **Rollback:** revert the pull request and merge the revert.

## Step 8 — Replace the static viewer-request function

**Navigation:** CloudFront → Functions → Create function.

| Field | Value |
|---|---|
| Name | `76techs-static-router` |
| Runtime | `cloudfront-js-2.0` |
| Code | `cloudfront/76techs-static-router.js` from this repository |

Save changes → **Test** tab (event type Viewer request, header `host` = `www.76techs.com`):

| URL path | Expected |
|---|---|
| `/about` | unchanged |
| `/about/` | `/about` |
| `/` | `/index.html` |
| `/admin/login` | `/admin-shell.html` |
| `/assets/x.js` | unchanged |
| `/` with `host` = `76techs.com` | 301 to `https://www.76techs.com/` |

**Publish** tab → Publish. Then Distributions → 76techs → Behaviors → `Default (*)` → Edit →
Function associations → Viewer request → CloudFront Functions → `76techs-static-router` → Save.
**Keep `redirect-apex-to-www`** (unattached) for rollback.

- **Security:** no secrets; same apex redirect as today (covered by an automated comparison test).
- **Cost:** CloudFront Functions are included in the Free plan; usage counts against its allowances.
- **Validation** (after deployment finishes; invalidate `/*` once):
  `curl.exe -s -I https://76techs.com/about` → 301 to www; `/`, `/about`, `/about/`, `/services`,
  `/experience`, `/contact`, `/privacy`, `/privacy-animalkidsquiz`, `/blog`, three posts → 200 with
  their own title (`curl.exe -s <url> | findstr "<title>"`); `/admin/login` shows the admin sign-in
  (sign-in itself fails until step 12); `/robots.txt`, `/sitemap.xml`, `/ads.txt` → 200.
- **Rollback:** Behaviors → `Default (*)` → Viewer request → `redirect-apex-to-www` → Save.

## Step 9 — Remove the 403 -> 200 error response

Only after step 8 is validated.

**Navigation:** Distribution → Error pages → select the 403 row → Delete. Then Invalidations →
Create invalidation → `/*`.

- **Security:** needed so API 403 answers (permission refused) stay 403 JSON.
- **Cost:** none (invalidation within the included allowance).
- **Validation:** repeat the public URL list of step 8, all 200; `curl.exe -s -I
  https://www.76techs.com/definitely-missing` → **403**; `/assets/missing.js` → 403. Check any URL
  you have published elsewhere (app store privacy link).
- **Rollback:** Error pages → Create custom error response: HTTP 403, customize: yes, path
  `/index.html`, response code 200, minimum TTL 10; then invalidate `/*`.

## Step 10 — Add the `/api/admin/*` behaviour

**10a. Function.** Create `76techs-admin-edge` (runtime `cloudfront-js-2.0`) with
`cloudfront/76techs-admin-edge.js`. Test tab, URL `/api/admin/me`, header `x-admin-viewer-ip` =
`203.0.113.9`, a cookie `_ga`: the output must carry your test viewer IP in `x-admin-viewer-ip` and
no `_ga` cookie. Publish.

**10b. Origin.** Distribution → Origins → Create origin:

| Field | Value |
|---|---|
| Origin domain | `<api-host>` (no `https://`, no path) |
| Protocol | HTTPS only; minimum TLSv1.2 |
| Origin path | empty |
| Name | `battle-arena-admin-api` |
| Add custom header | name `X-Origin-Verify`, value: the secret from step 2 |

**10c. Behaviour.** Behaviors → Create behavior (the second of the five the plan allows):

| Field | Value |
|---|---|
| Path pattern | `/api/admin/*` |
| Origin | `battle-arena-admin-api` |
| Compress objects | No |
| Viewer protocol policy | HTTPS only |
| Allowed methods | GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE |
| Cache policy | `CachingDisabled` (managed) |
| Origin request policy | `AllViewerExceptHostHeader` (managed) |
| Response headers policy | none |
| Function associations → Viewer request | CloudFront Functions → `76techs-admin-edge` |

Select the function in the same save. Confirm the behaviour is listed above `Default (*)`. Do not
change WAF settings.

- **Security:** never choose another cache policy (a cached `Set-Cookie` would leak sessions) and never
  remove the function while the behaviour exists.
- **Cost:** included in the Free plan allowances; admin calls also use API Gateway and Lambda (normal charges).
- **Validation:** `curl.exe -s -i https://www.76techs.com/api/admin/csrf-cookie` → **404 JSON** (admin
  is off). HTML or 200 means step 9 or the behaviour is wrong. Public pages unchanged.
- **Rollback:** delete the behaviour, then the origin; the function can stay unattached.

## Step 11 — Create the first administrator

Use a **new, random** password (14+ ASCII characters) kept in your password manager. Do not reuse
the local one. On your machine, from `battle-arena-infra`, with the stack running:

```powershell
$s = Read-Host "New admin password" -AsSecureString; [System.Net.NetworkCredential]::new('', $s).Password | docker compose exec -T api php -r '$p = trim(fgets(STDIN)); if (strlen($p) < 14) { fwrite(STDERR, ''too short''); exit(1); } echo password_hash($p, PASSWORD_BCRYPT, [''cost'' => 12]), PHP_EOL;' | Set-Clipboard
```

The hash (starts with `$2y$12$`) goes to the clipboard. Then Lambda → `battle-arena-api-console` →
Test, **without saving the event**. The single quotes around the hash are required: the console runs
the command through a shell, which would otherwise corrupt the `$` characters.

```json
"admin:create you@example.com --name=Owner --password-hash='PASTE_HASH_HERE'"
```

- **Security:** the clear-text password never leaves your machine. Treat the hash as sensitive; it
  may remain in your browser or clipboard history. The command works only while no administrator exists.
- **Cost:** one invocation.
- **Validation:** `"exitCode": 0` and "First administrator created". Running it again must fail.
- **Rollback:** the account cannot sign in while administration is off. If the e-mail or password is
  wrong, tell me before step 12; removing the only super administrator needs a deliberate procedure.

## Step 12 — Enable administration (after steps 1–11 are verified)

**Navigation:** edit `AWS_API_SAM_PARAMETER_OVERRIDES`, change `AdminEnabled=false` to
`AdminEnabled=true`, run "Deploy API to AWS" on `main` (migrations unchecked). **Sign in at once**
at `https://www.76techs.com/admin/login`, scan the QR code, store the recovery codes offline.

- **Security:** from here the admin sign-in is reachable. Until MFA is enrolled, the password alone
  is enough to enrol an authenticator, so do not delay.
- **Cost:** per-request charges; the shared API throttle also serves players.
- **Validation:** step 13.
- **Rollback:** set `AdminEnabled=false` and run the workflow again.

## Step 13 — Final verification

| Check | Expected |
|---|---|
| `https://www.76techs.com/api/admin/csrf-cookie` | 200 JSON, `cache-control` with `no-store`, cookie `ba_admin_session; Secure; HttpOnly; SameSite=Strict; Path=/api/admin`; `x-cache` never a hit |
| `https://<api-host>/api/admin/csrf-cookie` (bypassing CloudFront) | 404 |
| `https://www.76techs.com/api/admin/me` signed out | 401 JSON |
| `https://www.76techs.com/api/admin/nope` | 404 JSON, not HTML |
| A `POST` to `/api/admin/login` without `X-CSRF-TOKEN` | 419 JSON |
| Sign in with MFA, dashboard, sign out | works |
| Sign in once with `curl.exe` or a browser extension adding `X-Admin-Viewer-IP: 203.0.113.9`, then read the audit log | your real public IP, never `203.0.113.9` |
| Portfolio pages and the game | unchanged |

## Secret rotation (and suspected leak)

Disable first if leaked (step 12 rollback). Put a new value in the SSM parameter and in the origin's
`X-Origin-Verify` header, then force new API Lambda environments (Lambda → `battle-arena-api-api` →
Configuration → General → edit the description → Save). Admin requests answer 404 while the two
values differ. The next deploy may reset the description; that is harmless.
