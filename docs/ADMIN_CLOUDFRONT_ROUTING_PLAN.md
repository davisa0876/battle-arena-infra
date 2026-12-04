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

## 2. to 5. Routing (revised 2026-12-04 for the Free flat-rate plan)

The plan allows managed origin request policies only. The design, values, edge functions
(`cloudfront/76techs-static-router.js`, `cloudfront/76techs-admin-edge.js`), error-response removal
and rollback are in `ADMIN_PRODUCTION_MANUAL_SETUP.md`, which replaces the earlier custom-policy design.
Tests: `node --test cloudfront/functions.test.mjs`.

## 6. WAF and limits (unchanged)

- Do not relax managed rules. The common rule set limits request bodies to about 8 KB, so admin
  writes must send small field-level patches (ADM-06). Edge blocks return non-JSON responses; the
  admin client must handle them.
- HTTP API throttling is shared with players.

## 7. Application controls

| Concern | Control |
|---|---|
| Production switch | Template parameter `AdminEnabled`, default `false` |
| Direct API Gateway access | `/api/admin/*` answers 404 unless `X-Origin-Verify` matches a 32+ character secret |
| Client IP | `X-Admin-Viewer-IP`, overwritten by the edge function, read only after that check; required in production |
| First administrator | `admin:create --password-hash` |
| `ADMIN_SESSION_SECURE` | Defaults to true when `APP_ENV=production`; do not override |

## 8. Verification and 9. Rollback

Per step in `ADMIN_PRODUCTION_MANUAL_SETUP.md`.
