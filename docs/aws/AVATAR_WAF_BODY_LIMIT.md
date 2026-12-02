# Avatar uploads and CloudFront WAF body limit

## Confirmed finding

Sampled WAF requests showed `POST /api/me/avatar` blocked by:

- Rule group: `AWSManagedRulesCommonRuleSet`
- Rule: `SizeRestrictions_BODY` (~8 KB entire request body)

Larger images (MB and 100KB+ range) failed at the edge; ~6 KB succeeded. Authentication, CloudFront `/api*` routing, and S3 storage were not the failure mode. The web SPA incorrectly surfaced a connectivity error.

## Owner decision

**Preserve the existing WAF configuration.** Do not disable or raise `SizeRestrictions_BODY`, do not upgrade the CloudFront plan, and do not add paid upload infrastructure for this remediation.

## Application response

- API publishes optional `avatar.max_request_body_kb` via `GET /api/game/rules` (`AVATAR_MAX_REQUEST_BODY_KB`, typically `8` in production).
- Web/mobile compress avatars client-side before upload and classify edge HTML/403/413 correctly (never as “offline”).
- Future alternative (not implemented): secure presigned S3 uploads.

See also: `battle-arena-api/docs/AVATAR_UPLOAD_AND_HTTP_ERRORS.md`.
