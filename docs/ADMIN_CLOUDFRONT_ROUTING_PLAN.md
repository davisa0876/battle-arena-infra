# Admin routing on the existing 76Techs CloudFront distribution (decision D-03)

**Status:** configuration documentation only (2026-12-03). **Nothing here has been applied to AWS.**
Applying it belongs to ADM-07 (verification plan) and ADM-08 (owner-approved release).
Current console settings of the distribution were not inspected; every "verify" item is open.
Never record distribution IDs, domain names of origins, account IDs or secrets in this file.

## 1. Topology

```text
browser ── https ──> 76Techs CloudFront distribution (existing)
                        ├─ default behaviour ──> private S3 origin (portfolio, unchanged)
                        └─ /api/admin/*      ──> existing API Gateway HTTP API ──> Laravel Lambda
```

No new distribution, origin service, Lambda or paid feature. Verify that the current plan allows
the extra origin, behaviour and policies; stop if it requires an upgrade.

## 2. API origin

| Setting | Value |
|---|---|
| Origin domain | Host of the API stack output `HttpApiUrl` |
| Protocol | HTTPS only, TLS 1.2 or later |
| Origin path | empty (the application already serves `/api/admin/...`) |

## 3. Behaviour `/api/admin/*`

| Setting | Value |
|---|---|
| Precedence | Above the default behaviour |
| Viewer protocol | HTTPS only |
| Allowed methods | GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE |
| Cache policy | Managed `CachingDisabled` |
| Origin request policy | Custom, below |
| Compression, functions | none on this behaviour |

Origin request policy (forward only what the admin stack reads):

| Kind | Forward | Why |
|---|---|---|
| Cookies | `ba_admin_session` only | Session. Player and analytics cookies stay at the edge. |
| Headers | `Accept`, `Accept-Language`, `Content-Type`, `X-CSRF-TOKEN`, `X-Request-Id`, `User-Agent` | CSRF token, locale, JSON, correlation. |
| Query strings | all | Pagination and filters. |
| `Host` | **not** forwarded | API Gateway rejects a foreign host. |

If a custom policy is unavailable on the plan, the managed `AllViewerExceptHostHeader` policy works
but forwards every viewer cookie and header.

`Set-Cookie` must reach the browser. The API already sends `Cache-Control: no-store, private`,
`X-Content-Type-Options: nosniff` and `X-Frame-Options: DENY` on admin responses; do not add a
response headers policy that overrides them. No CORS configuration: the calls are same-origin.

## 4. Error responses (release blocker until verified)

CloudFront custom error responses apply to the **whole distribution**. If the static site's SPA
fallback maps 403 or 404 to `/index.html` with status 200, admin API errors (401 is unaffected,
403 and 404 are not) would be returned as HTML. Required:

1. Verify the distribution's error pages.
2. If 403/404 are mapped, remove the mapping and implement the SPA fallback as a viewer-request
   CloudFront Function attached only to the static behaviour.
3. Re-test portfolio deep links and prerendered pages, and that a missing asset still fails.

## 5. Static `/admin` pages

Navigation requests to `/admin` and `/admin/...` without a file extension must receive the
application shell; asset requests must not be rewritten. Which file is the shell is decided in
ADM-05, when the admin build exists. `/admin` stays out of the sitemap and prerender list.

## 6. WAF and limits (unchanged)

- Do not relax managed rules. The common rule set limits request bodies to about 8 KB, so admin
  writes must send small field-level patches (ADM-06). Edge blocks return non-JSON responses; the
  admin client must handle them.
- HTTP API throttling is shared with players.

## 7. Application constraints to resolve in ADM-07

| Constraint | Effect |
|---|---|
| `template.yaml` does not pass `ADMIN_ENABLED` | Production stays closed (404) until a template parameter is added. |
| Behind CloudFront, the API Gateway source IP is a CloudFront edge | Admin per-IP rate limits are shared between visitors and the audit log records the edge address. Account-keyed limits still apply. Trusting a viewer-address header needs proof that the request came through CloudFront; never trust `X-Forwarded-For` as sent. |
| The API Gateway URL stays directly reachable | `/api/admin/*` can be called without the edge WAF; application authentication, CSRF and throttling are the protection. An origin-verification header is the option to evaluate. |
| `admin:create` prompts for a password | The production console is not interactive; a provisioning path is needed. |
| `ADMIN_SESSION_SECURE` | Defaults to true when `APP_ENV=production`; do not override. |

## 8. Verification after applying (owner-approved release only)

- `GET /api/admin/csrf-cookie` returns JSON, `no-store`, and sets `ba_admin_session`
  (`Secure; HttpOnly; SameSite=Strict; Path=/api/admin`); repeated calls are never cache hits.
- A mutation without `X-CSRF-TOKEN` returns 419; with it, the login flow completes.
- 403 and 404 from the API arrive as JSON with their original status.
- Portfolio pages, deep links and the player game behave as before.

## 9. Rollback

Remove or disable the `/api/admin/*` behaviour, or set the API's admin switch off. The static site
and player API are not affected by either.
