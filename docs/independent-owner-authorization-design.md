# Independent owner authorization for guarded execution — design review

Date: 2026-12-09
Source reviewed: `src/index.js`, `src/actionAuthorization.js`, `src/guardedExecution.js` at `03eb7eb780e929f6bf631f0bd1920c70515b2e81`.

## Observed gap
`mergePrepare` / `deploymentPrepare` issue signed short-lived action tokens after technical preflight. Execution validates token and state but has no independently authenticated owner-approval record. `approval_required: true` in a response is advisory, not a gate. An assistant possessing the bridge credential can request prepare and execute in sequence.

## Acceptance contract
1. Default deny: merge/deployment execute must be unavailable until the independent approval provider is configured and verified. Prefer explicit server-side disablement of both execute routes; do not depend on hiding tools from the plugin schema.
2. An authenticated owner, independently from the assistant and bridge credential, must approve a specific action after seeing the exact repository, PR number, operation, head/base or merged commit, production target (if deploy), currently observed live commit, and expiration.
3. Approval evidence is issued server-side, signed (or stored server-side), single-use, short-lived, bound to all fields above, and unusable for other actions/repos/commits. The assistant cannot create, alter or self-approve this record through any bridge capability.
4. On execute, check independent owner approval AND the existing signed technical readiness token; revalidate actual head/base/merged/live state. Fail closed for missing, expired, replayed, revoked, mismatched, or unverifiable evidence.
5. Enforce shared durable single-use consumption if bridge has multiple instances or restarts (current in-memory nonce map is per process); record sanitized audit details. Do not log approval secrets or tokens.
6. Separate merge approval and deployment approval. Detect automatic deployment on merge and require production authorization before an auto-deploying merge.
7. Production success requires checking exact live commit and health after the provider accepts a deploy request; acceptance alone is not success.

## Approval-channel decision needed
Select a genuinely independent owner identity and approval channel (e.g., a separately authenticated owner-facing service using a passkey or identity provider). A confirmation phrase in ChatGPT, a field supplied by the assistant, or a GitHub comment authored with the same bridge-held credential is **not** independent proof. No new credentials, paid infrastructure, or permission grants are authorized by this design document.

## Required negative tests (before any consequential enablement)
- No approval; fake/self-supplied approval; wrong actor; wrong repo/PR/action; changed head/base; changed live production commit.
- Expired/replayed approval; parallel requests; restart/multi-instance replay; revoked approval; missing approval-provider config; provider outage.
- Draft PR, pending/failed checks, outstanding change request, unauthorized repository, missing deploy target, failed live probe.
- Approved merge cannot authorize deploy and approved deploy cannot authorize merge.

## Release plan
Implement behind default-deny server configuration and keep deployment off. Test local route integration with mocked GitHub/Render and an independent approval-provider stub; review security model and plugin action annotations. Only after owner approval: merge, deploy the bridge with rollback reference, verify live commit and health, then independently exercise controlled non-production rejection and success paths. Do not use POS or production deployment as the first acceptance test.

Status: **design only — NOT an implemented security control**.
