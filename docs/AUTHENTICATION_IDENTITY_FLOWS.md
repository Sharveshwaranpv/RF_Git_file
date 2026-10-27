# Authentication & Identity — Lifecycle Flows

Status: **FROZEN** (Phase 27). Companion to
`docs/AUTHENTICATION_DOMAIN_FREEZE.md` (the API freeze contract). This document
describes, as implemented, the complete lifecycle of the Authentication &
Identity domain. Every flow below maps to behavior enforced by
`scripts/verify-e2e.js` sections 9–33.

Conventions:
- Services are referenced by their global names (e.g. `AuthService`).
- "Writes" go through `DBAdapter`, which mirrors identity writes to Firestore
  via the `FirestoreSyncService` write-through bridge when connected (see
  §9). Read-only (DEMO) sessions are rejected by every mutator.
- `getMembershipsForUser` reads the synchronous local cache, which is
  authoritative for routing (Firestore source of truth after hydration).

---

## 1. Complete authentication lifecycle (overview)

```
boot → AuthService.init() → Firebase onAuthStateChanged
   └─ real user? → _publishAuthChange
         ├─ online : ensureSourceOfTruth() → reconcileIdentity() → notify
         └─ offline: (sync) reconcileIdentity() → notify
   └─ notify → app._onAuthStateChanged(user)
         ├─ DEMO          → enter app (read-only)
         ├─ 0 memberships → onboarding
         ├─ 1 membership  → enter that store
         └─ >1 memberships → reopen persisted active store, else Store Switcher
```

The lifecycle is: **authenticate → reconcile identity → route by membership →
work in a store-scoped role → verification/recovery on demand → logout**.

---

## 2. Login flow

1. `AuthService.login(email, password)` →
   `firebase.auth().signInWithEmailAndPassword(email, password)`.
2. On success, a profile is ensured (`_upsertProfile`) with a default STAFF
   role if none exists.
3. Firebase's `onAuthStateChanged` fires → `_resolveRole(fbUser)`:
   DEMO (profile role) → `ADMIN_EMAILS` override → active-store membership
   role → legacy profile role → STAFF.
4. `_publishAuthChange()` runs the source-of-truth gate (§10) then notifies
   listeners.
5. `app._onAuthStateChanged` routes by membership count (§4).
6. `AuthService.loginAsDemo()` is the same Firebase flow but forces the DEMO
   role (read-only) from `APP_CONFIG.demoMode`.

Guarantees: legacy accounts never lose access; DEMO is always read-only;
`ADMIN_EMAILS` is the only bootstrap override.

---

## 3. Registration flow

1. `AuthService.register({ email, password, displayName, phone })` →
   `firebase.auth().createUserWithEmailAndPassword(...)`.
2. A **modern** profile is written (`membershipEra: true`, role STAFF) — the
   flag prevents the one-time legacy migration from auto-assigning the default
   store, so new accounts go to onboarding.
3. `AuthIntegrationService.onUserRegistered({ uid, email, phone })` is invoked
   (non-blocking):
   - always requests email verification
     (`EmailVerificationService.requestVerification`);
   - requests phone OTP when a phone is provided (foundation only).
4. Registration succeeds even when the integration layer is unavailable.

Guarantees: no phantom membership is created on registration; verification
dispatch never blocks registration.

---

## 4. Onboarding flow

1. `app._onAuthStateChanged` → `_resolveStoreRouting(user)`:
   `_ensureLegacyAccess(user)` returns memberships (legacy profiles get a
   one-time STAFF membership of `store_001`; modern profiles get none).
2. 0 memberships → `target = 'onboarding'` → `_prepareOnboarding(user)` shows
   the onboarding screen.
3. The user chooses **Create a store** (`window._onboardingShowCreate`,
   `_onboardingPreviewCode` for live code preview, `_onboardingCreateStore`) or
   **Join with a code** (`window._onboardingShowJoin`,
   `_onboardingAcceptInvitation`/`_onboardingDeclineInvitation`).
4. On success, `_onAuthStateChanged(user)` is re-invoked synchronously; the
   new membership routes the user into their store.

Guarantees: routing is purely local and synchronous; onboarding never runs for
a user with memberships.

---

## 5. Store creation flow

1. `StoreService.createStore({ id, code, name, ownerUid, currency,
   currencySymbol })` (guarded by `AuthService.canWrite`).
2. `id` defaults to a generated `str_*` id; `code` defaults to a
   collision-free PPP-XXXX code (`generateStoreCode` re-rolls on collision,
   bounded).
3. Writes the `stores` document and reserves the `store_codes` entry.
4. **First user becomes Owner**: `MembershipService.ensureMembership(store,
   ownerUid, OWNER)` — the single place ownership is granted.
5. `StoreService.ensureDefaultStore()` seeds `store_001` at boot (inert when it
   exists); store codes are generated with the `STR` prefix.

Guarantees: storeId immutable; code collision-free; exactly one primary Owner.

---

## 6. Invitation flow

1. **Create** — `InvitationService.createInvitation({ storeId, email, role,
   expiresInDays })`. Guarded by `_canManageInvites` (Owner/Admin of the
   **target** store, never DEMO). Role must be in `INVITABLE_ROLES`
   (`admin`/`staff` — OWNER is never invited). Token is a 20-char,
   ~100-bit, collision-guarded secret; expiry defaults to 7 days. Writes the
   `invitations` document and dispatches the invitation email via
   `EmailService.sendInvitationEmail` (fire-and-forget).
2. **Read/expiry** — `getInvitation`/`getInvitationsForStore` lazily mark
   expired PENDING invites as `expired` on read.
3. **Accept** — `acceptInvitation(token, { uid, email })` requires the
   accepting email to exactly match the bound email, the role to remain in
   `INVITABLE_ROLES`, and the user to not already belong to the store. On
   success: `MembershipService.ensureMembership(store, uid, role)` then the
   invitation becomes `accepted` with `acceptedBy`/`acceptedAt`.
4. **Revoke** — `revokeInvitation(token, revokedBy)` (Owner/Admin of the
   target store) sets `revoked`; it never touches an already-accepted
   membership.

Guarantees: target-store-only management (no cross-store escalation); OWNER
never granted via invitation; acceptance is email-bound and idempotent;
read-only sessions are rejected.

---

## 7. Verification flow (email + phone)

**Email** (`EmailVerificationService`):
1. `requestVerification({ email, uid })` — verified → no-op
   (`already_verified`); active PENDING within cooldown → `cooldown` (no
   duplicate email); PENDING past cooldown → token rotation + resend; none/expired
   → fresh `pending` record (`email_verifications` keyed by token) + email
   dispatch. Prior records for the email are purged (one active per email).
2. `verifyEmail({ token, email })` — idempotent; expired/unknown/mismatched
   tokens rejected without side effects; success sets `verified` +
   `verifiedAt`.
3. `getVerificationStatus(email)` → `unverified | pending | verified |
   expired`.

**Phone** (`PhoneVerificationService`):
1. `requestSms({ phone, uid })` — same cooldown/rotation policy; OTP is
   numeric (`DEFAULT_OTP_LENGTH`, ~20 bits), record keyed by phone (one active
   per phone). Dispatch via `SMSService.sendVerificationSms`.
2. `verifySms({ phone, otp, uid })` — idempotent; a wrong OTP consumes one of
   `maxAttempts` (`attemptsUsed`), then `max_attempts`; success sets
   `verified` + `verifiedAt`.

**Gate** — `AuthIntegrationService.requireVerifiedIdentity` / `isVerifiedIdentity`:
allowed when the email **or** phone is verified, or when the email has **no
verification record at all** (legacy accounts grandfathered). PENDING/EXPIRED
means not proven.

---

## 8. Recovery flow

1. `AccountRecoveryService.requestRecovery({ type, target, uid })` — type is
   `email` or `phone`; the target **must already be verified** through the
   Phase 10/11 services (`email_not_verified`/`phone_not_verified` otherwise).
   Same cooldown/rotation policy; record keyed by token
   (`account_recoveries`), one active per (type, target). Dispatch via
   `EmailService.sendRecoveryEmail` / `SMSService.sendRecoverySms`.
2. `completeRecovery({ token })` — idempotent; advances `pending` →
   `completed` with `completedAt`. It only advances recovery state — it never
   modifies authentication directly.
3. `revokeRecovery({ token })` — `pending` → `revoked` (user cancels).
4. Reads: `getRecoveryStatus(token)`, `getActiveRecovery(type, target)`.
   Auth-side delegates: `AuthIntegrationService.requestAccountRecovery /
   resendAccountRecovery / completeAccountRecovery / revokeAccountRecovery /
   getRecoveryStatus`, surfaced again as `AuthService.requestAccountRecovery /
   completeAccountRecovery / revokeAccountRecovery`.

Guarantees: recovery never trusts an unverified target; never mutates auth;
idempotent.

---

## 9. Synchronization flow

1. Boot (`app.initServices`): `FirestoreSyncService.connect(db)` when Firebase
   initializes, then `FirestoreSyncService.attachToDB(DBAdapter)` installs the
   write-through bridge (`setSyncBridge`) — installed regardless of
   connectivity; inert until a driver is connected. When connected, a
   one-time `migrate()` backfills local → Firestore at boot.
2. **Migration** (`migrateCollection`/`migrate`) — idempotent, per-doc
   `set(merge:true)` only when the remote doc does not exist (never overwrites
   a valid Firestore doc), preserves ids + timestamps.
3. **Hydration** (`hydrateCollection`/`hydrate`) — strictly additive:
   Firestore→local refresh of records Firestore holds, plus additions for
   records the local cache lacks; local-only records are preserved unchanged
   ("missing from Firestore" is never treated as "deleted").
4. **Write-through bridge** (`mirrorLocalWrite`/`mirrorLocalRemove`) — every
   successful local identity write/remove is mirrored to Firestore
   fire-and-forget; every Firestore call is swallowed (never throws, never
   produces console errors).
5. **Source of truth** (`ensureSourceOfTruth`) — idempotent per session:
   `migrate()` then `hydrate()`, awaited before routing listeners fire on the
   real auth path.

Guarantees: offline is graceful (no-ops); hydration can never destroy local
identity data; identity writes never duplicate.

---

## 10. Reconciliation flow

`FirestoreSyncService.reconcileIdentity({ firebaseUid, email })` — one-time,
deterministic migration of legacy identifiers to the canonical Firebase
Authentication UID:

1. **Build evidence map** — only email-bound sources are evidence: a profile
   whose email/displayName matches the authenticated email; an **accepted**
   invitation for that email (`acceptedBy`); an email-verification record for
   the email (`uid`/`requestedBy`); an account-recovery record bound to the
   email (`uid`/`requestedBy`). Phone verifications, store ownership and
   memberships are **scanned but never evidence** (no global email binding —
   using them would be a guess).
2. **No evidence** → `reconciled: false`, `reason: 'no_deterministic_evidence'`,
   a human-readable `evidenceDetail`, and nothing is mutated.
3. **Apply mapping** (in order): memberships (`uid` + document key via
   `MembershipService.membershipId`, duplicate canonical wins and legacy
   duplicate removed) → store ownership (`primaryOwnerUid`) → invitation
   actors (`createdBy`/`acceptedBy`/`revokedBy`) → verification/recovery
   records (`uid`/`requestedBy`) → profile keys
   (`AuthService.renameProfileKey`, canonical wins). Removal/writes mirrored to
   Firestore.
4. Report exposes `mappedUids`, per-category counts,
   `duplicatesPrevented`, `recordsScanned`, `evidenceSources`, and reason.

Guarantees: idempotent; the canonical uid is never overwritten; no identity is
ever invented; already-canonical records are skipped.

---

## 11. Integrity validation flow

`IdentityIntegrityService` — `runIntegrityCheck({ repair })` / `validate()`
(read-only alias):

1. Loads the identity collections; builds a shared store-id index so orphaned
   relationships resolve in O(1) (Phase 26 optimization, identical results).
2. Runs the check builders in order (memberships → stores → store_codes →
   invitations → email_verifications → phone_verifications →
   account_recoveries → users). Memberships run first so legacy keys are
   canonicalized before the store-owner check reads them.
3. **Detects**: duplicate memberships, legacy/non-canonical membership keys,
   owner-without-membership, orphaned references, key-field vs document-id
   disagreement, invalid/empty reference fields, timestamp inconsistencies,
   accepted invitation without matching membership, duplicate canonical
   identities, invalid store owners.
4. **Repairs only** (when `repair: true`): consolidate duplicate memberships to
   the canonical key; re-key legacy memberships; restore a store owner's
   missing OWNER membership via `MembershipService.ensureMembership`; normalize
   key fields to the document id. Everything else is reported with exact ids
   and left untouched.
5. Report: `{ error, changed, issues[], repaired, reported, issueCount,
   checks }`; each issue `{ code, collection, id, detail, action }`.

Guarantees: idempotent; never mutates valid data; never guesses; never
weakens security; the repair set is closed and deterministic.

---

## 12. Diagnostics flow

`IdentityDiagnosticsService.report()` — READ-ONLY health report:

1. `_loadAllCollections(stats)` exports each identity collection **exactly
   once** into a shared snapshot and builds a store-id index (Phase 26).
2. Section builders produce the report: `authentication`, `currentUser`,
   `currentStore`, `memberships`, `stores`, `invitations`,
   `emailVerifications`, `phoneVerifications`, `accountRecoveries`,
   `synchronization` (Firestore state), `hydration`, `reconciliation`, and
   `integrity` (runs a read-only `validate()`).
3. Metadata: `{ counts, inconsistencies, lastIntegrityCheck,
   lastReconciliation, lastHydration, readiness }`.
4. Secrets are never exposed — token-bearing document ids (`invitations`,
   `email_verifications`, `phone_verifications`, `account_recoveries`,
   `store_codes`) are redacted as `<redacted>`.
5. `getLastRunStats()` reports execution efficiency
   (`coreCollectionExports`, `coreReads`, `integrityValidations`) — read-only,
   never part of the payload, reset per `report()`.

Guarantees: zero writes; zero secrets; deterministic and repeatable; safe to
run on a live domain.
