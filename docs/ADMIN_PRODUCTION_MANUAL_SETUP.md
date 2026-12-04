# Manual production setup of the 76Techs / Battle Arena administration

For the owner. Every AWS and GitHub-settings action below is performed manually; Claude Code has no
AWS access and merges or deploys nothing without explicit approval. Design:
`ADMIN_CLOUDFRONT_ROUTING_PLAN.md`. Status: `ADMIN_RULES_IMPLEMENTATION_CHECKPOINT.md`.

**Never paste into chats, commits or tickets:** secrets, passwords, password hashes, MFA keys,
recovery codes, access keys, account IDs, distribution IDs.

Console labels can differ slightly between AWS UI versions. Costs are expectations, not quotes:
confirm on the current AWS pricing pages, and stop if the console asks for a plan upgrade.
`AdminEnabled` stays `false` until step 10.

| Step | Action | Changes production |
|---|---|---|
| 1 | Inspect CloudFront | no (read only) |
| 2 | Create the origin secret (SSM) | new unused parameter |
| 3 | Merge API PR #23 | deploys the API |
| 4 | Pass the secret to the API, admin off | deploys the API |
| 5 | Seed the rules baseline | adds one ruleset |
| 6 | Route `/api/admin/*` in CloudFront | yes |
| 7 | Merge portfolio PR #17 | deploys the site |
| 8 | Attach the `/admin` CloudFront Function | yes |
| 9 | Create the first administrator | adds one account |
| 10 | Enable administration | deploys the API |
| 11 | Final verification | no |

Placeholders: `<api-host>` is the host of the `HttpApiUrl` output (CloudFormation, region
`us-east-1`, stack `battle-arena-api`, tab Outputs). The site is `https://www.76techs.com`.

---

## Step 1 — Inspect CloudFront (read only)

**Navigation:** AWS Console → CloudFront → Distributions → the distribution that serves 76techs.com.

**Record** (change nothing, press no Save):

| Where | Note down |
|---|---|
| General | Pricing: pay-as-you-go or a flat-rate plan, and its name |
| Security | Whether AWS WAF is enabled |
| Behaviors | For each: path pattern, origin type (S3 or other), cache policy, function associations |
| Behaviors → Default → Edit (then Cancel) | Viewer request: none, CloudFront Function, or Lambda@Edge |
| Error pages | Every row: HTTP error code, response page path, response code |
| Left menu → Functions | Names of existing functions |

If a flat-rate plan is shown, also check its limits for origins, behaviours, custom origin request
policies and CloudFront Functions.

- **Security:** read only. Remove IDs and origin domain names from anything you share.
- **Cost:** none.
- **Validation:** the table above is complete.
- **Rollback:** not needed.
- **Stop and send me the notes** before step 6. If 403 or 404 are mapped to a page, step 6 changes.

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

Keep the clipboard or a password manager copy for step 6.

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

## Step 5 — Seed the rules baseline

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

## Step 6 — Route `/api/admin/*` in CloudFront

Prerequisite: step 1 notes reviewed. All in the 76techs distribution.

**6a. Origin** — Origins → Create origin:

| Field | Value |
|---|---|
| Origin domain | `<api-host>` (no `https://`, no path) |
| Protocol | HTTPS only; minimum TLSv1.2 |
| Origin path | empty |
| Name | `battle-arena-admin-api` |
| Add custom header | name `X-Origin-Verify`, value: the secret from step 2 |

**6b. Origin request policy** — left menu Policies → Origin request → Create:

| Field | Value |
|---|---|
| Name | `battle-arena-admin` |
| Headers (include the following) | `Accept`, `Accept-Language`, `Content-Type`, `X-CSRF-TOKEN`, `X-Request-Id`, `User-Agent`, `CloudFront-Viewer-Address` |
| Query strings | All |
| Cookies (include the following) | `ba_admin_session` |

Do not include `Host`. If `CloudFront-Viewer-Address` cannot be selected, stop.

**6c. Behaviour** — Behaviors → Create behavior:

| Field | Value |
|---|---|
| Path pattern | `/api/admin/*` |
| Origin | `battle-arena-admin-api` |
| Compress objects | No |
| Viewer protocol policy | HTTPS only |
| Allowed methods | GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE |
| Cache policy | CachingDisabled |
| Origin request policy | `battle-arena-admin` |
| Response headers policy, function associations | none |

Confirm it is listed above `Default (*)`. Leave WAF settings unchanged. Wait for "Last modified" to
stop showing Deploying.

**Error pages:** if step 1 found 403 or 404 mapped to a page, do not just delete the mapping (unknown
site URLs depend on it). Send me the rows first; I will prepare the replacement.

- **Security:** exposes the admin path on the public domain; it still answers 404 while disabled.
  Never choose a cache policy other than CachingDisabled: a cached `Set-Cookie` would leak sessions.
- **Cost:** per-request CloudFront, API Gateway and Lambda charges for admin traffic only; no new
  fixed resource on pay-as-you-go. A flat-rate plan may limit behaviours.
- **Validation:** `curl.exe -s -i https://www.76techs.com/api/admin/csrf-cookie` answers 404 with a
  **JSON** body. HTML or status 200 means error pages are rewriting it. Public pages still load.
- **Rollback:** delete the behaviour, then the origin (the policy can stay unused).

## Step 7 — Merge portfolio PR #17 (your approval; deploys)

**Navigation:** GitHub → `76tech` → Pull requests → #17 → Ready for review → checks pass → Merge.

- **Security:** publishes the admin front-end code. It holds no secrets; the API enforces access.
- **Cost:** normal S3 upload and the existing `/*` invalidation.
- **Validation:** the deploy workflow succeeds; home, a blog post, `/about`, `/privacy` and
  `/robots.txt` (contains `Disallow: /admin`) work; `/admin-shell.html` answers 200.
- **Rollback:** revert the pull request and merge the revert (redeploys the previous site).

## Step 8 — Attach the `/admin` function

**Navigation:** CloudFront → Functions → Create function: name `admin-spa-rewrite`, runtime
`cloudfront-js-2.0`. Paste `cloudfront/admin-spa-rewrite.js` from this repository → Save. Test tab:
viewer request, URI `/admin/login` → output URI `/admin-shell.html`; URI `/about` → unchanged.
Publish tab → Publish. Then the distribution → Behaviors → `Default (*)` → Edit → Function
associations → Viewer request → CloudFront Functions → `admin-spa-rewrite` → Save.

If the default behaviour **already has** a viewer-request function, do not replace it: send me its
code (if it contains no secrets) and I will merge them.

- **Security:** rewrites only `/admin` navigation; never attach it to `/api/admin/*`.
- **Cost:** runs on **every** static request; CloudFront Functions bill per invocation beyond the free tier.
- **Validation:** `https://www.76techs.com/admin/login` shows the admin sign-in; public pages and
  deep links are unchanged. Sign-in fails until step 10.
- **Rollback:** edit `Default (*)`, set Viewer request back to the previous value.

## Step 9 — Create the first administrator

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
  wrong, tell me before step 10; removing the only super administrator needs a deliberate procedure.

## Step 10 — Enable administration (after steps 1–9 are verified)

**Navigation:** edit `AWS_API_SAM_PARAMETER_OVERRIDES`, change `AdminEnabled=false` to
`AdminEnabled=true`, run "Deploy API to AWS" on `main` (migrations unchecked). **Sign in at once**
at `https://www.76techs.com/admin/login`, scan the QR code, store the recovery codes offline.

- **Security:** from here the admin sign-in is reachable. Until MFA is enrolled, the password alone
  is enough to enrol an authenticator, so do not delay.
- **Cost:** per-request charges; the shared API throttle also serves players.
- **Validation:** step 11.
- **Rollback:** set `AdminEnabled=false` and run the workflow again.

## Step 11 — Final verification

| Check | Expected |
|---|---|
| `https://www.76techs.com/api/admin/csrf-cookie` | 200 JSON, `cache-control` with `no-store`, cookie `ba_admin_session; Secure; HttpOnly; SameSite=Strict; Path=/api/admin`; never a cache hit |
| `https://<api-host>/api/admin/csrf-cookie` (bypassing CloudFront) | 404 |
| `https://www.76techs.com/api/admin/me` signed out | 401 JSON |
| `https://www.76techs.com/api/admin/nope` | 404 JSON, not HTML |
| Sign in, MFA, dashboard, sign out | works |
| Admin audit log | shows your own public IP, not a CloudFront address |
| Portfolio pages and the game | unchanged |

## Secret rotation (and suspected leak)

Disable first if leaked (step 10 rollback). Put a new value in the SSM parameter and in the origin's
`X-Origin-Verify` header, then force new API Lambda environments (Lambda → `battle-arena-api-api` →
Configuration → General → edit the description → Save). Admin requests answer 404 while the two
values differ. The next deploy may reset the description; that is harmless.
