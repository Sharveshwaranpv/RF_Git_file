# Authentication & Identity Domain — API Freeze Document

Status: **FROZEN** (Phase 27). This is the canonical summary and API freeze
contract for the Authentication & Identity domain. It does not duplicate
ADR-001/ADR-002 — those remain the normative design records (they live outside
this repository; this document is the in-repo authority). It records, as of
Phase 27, what is authoritative, what is intentionally left as-is, and where
future work would go.

The paired companion `docs/AUTHENTICATION_IDENTITY_FLOWS.md` describes each
lifecycle flow in detail. The frozen API manifest below is **enforced** by
`scripts/verify-e2e.js` section 33; the identity script load order is **enforced**
by `scripts/verify-structure.js`. Any change to the domain must keep `npm run
verify` green.

---

## 1. Domain scope

| Concern | Owner |
| --- | --- |
| Firebase Auth session, current-user, role resolution | `authService.js` |
| Verification/recovery (email, phone, recovery tokens) | `emailVerificationService.js`, `phoneVerificationService.js`, `accountRecoveryService.js`, `authIntegrationService.js` |
| Delivery delegates (email/SMS templates) | `emailService.js`, `smsService.js`, `resendEmailProvider.js` |
| Per-store membership & role (OWNER/ADMIN/STAFF) | `membershipService.js` |
| Store identity (storeId, PPP-XXXX code, primary Owner) | `storeService.js` |
| Invitations (token-bound, expiring, target store) | `invitationService.js` |
| Firestore source-of-truth migration, hydration, write-through bridge, canonical-UID reconciliation | `firestoreSyncService.js` |
| Identity integrity & self-healing (Phase 24) | `identityIntegrityService.js` |
| Identity observability & diagnostics (Phase 25/26) | `identityDiagnosticsService.js` |
| Session persistence, store routing/switcher, legacy access migration, onboarding presentation | `app.js` |
| Shared schemas | `schema.js` (`Store`, `StoreMembership`, `User`, identity collections, `INVITATION_STATUS`, `STORE_ROLES`) |
| Storage backstop | `dbAdapter.js` (identity path wired through `FirestoreSyncService`) |

### Implemented data layout (canonical, frozen)

All identity collections are **flat, top-level Firestore collections**
(`schema.js` header documents this explicitly):

| Collection | Document key |
| --- | --- |
| `stores` | `storeId` |
| `store_codes` | `code` |
| `memberships` | `storeId + '__' + uid` (`MembershipService.membershipId`) |
| `invitations` | `token` |
| `email_verifications` | `token` |
| `phone_verifications` | `phone` |
| `account_recoveries` | `token` |
| `users` | Firebase Authentication UID (profile cache: `AuthService.getAllProfiles`) |

This differs from the ADR's nested `stores/{storeId}/...` tree; the ADR tree
remains the target for the remaining ERP domains. Only the identity domain is
migrated to Firestore.

---

## 2. Authoritative rules (frozen)

1. **Firestore is the source of truth** for identity collections once
   connected (`stores`, `store_codes`, `memberships`, `invitations`,
   `email_verifications`, `phone_verifications`, `account_recoveries`,
   `users`). LocalStorage is a synchronous cache / offline fallback so the
   sync public API and the headless harness keep working unchanged.
2. **Canonical identity = Firebase Authentication UID.** After Phase 21,
   `memberships.uid`, `stores.primaryOwnerUid`, invitation actors
   (`createdBy`/`acceptedBy`/`revokedBy`), verification/recovery
   `uid`/`requestedBy`, and profile keys are canonical UIDs. Legacy
   identifiers are reconciled deterministically by
   `FirestoreSyncService.reconcileIdentity()`; identities are never guessed
   (no evidence → `reconciled: false`).
3. **Roles are per-store, never global.** DEMO is a read-only session mode,
   not a membership role. OWNER > ADMIN > STAFF (superset hierarchy, ADR-001
   §2).
4. **Exactly one primary Owner per store; last-owner protection** is enforced
   at the service layer (`membershipService.js`).
5. **`storeId` is immutable; `storeCode` is the human-readable PPP-XXXX
   identifier** and is collision-free (generation re-rolls on collision,
   Phase 18).
6. **OWNER is never assigned via invitation** (ADR-001 §5). Only an
   Owner/Admin of the **target store** may create/revoke invitations; that
   check is membership-scoped, with no global-admin fallback (Phase 18).
7. **Read-only (DEMO) sessions cannot mutate anything**, including the
   identity domain, via the `canWrite`/`isReadOnly` backstop that all service
   mutators honor.
8. **The canonical permission-helper API** is `hasPermission(perm)` and
   `canManageProducts()`. Permission checks in product/import/category code
   go through `canManageProducts()` only. Other `can*` convenience helpers
   and `isStaff` were removed as verified-unused (Phase 20); the e2e harness
   now freezes this surface.
9. **Integrity is idempotent, read-mostly and never guesses** (Phase 24): only
   a narrow set of deterministic repairs (duplicate memberships, legacy member
   keys, missing-owner membership restoration, key-field normalization) mutate
   data; everything else is reported with exact ids and left untouched.
10. **Diagnostics is read-only and secret-safe** (Phase 25/26): report()
    performs zero writes, runs each identity collection through exactly one
    export, and redacts token-bearing document ids.

---

## 3. Service audit (frozen)

For each service: **responsibility**, **public API** (frozen — enforced by
section 33), **internal/private API** (must not be used externally), **ownership
boundaries**, **dependencies**, **side effects**, **initialization order**,
**extension points**, **invariants future modules must preserve**.

### 3.1 `AuthService` (`authService.js`)

- **Responsibility.** Central authentication/authorization facade. Wraps
  Firebase Auth; resolves the per-store session role and permissions; owns the
  user-profile cache and demo/admin bootstraps.
- **Public API (frozen).** `ROLES`, `ROLE_PERMISSIONS`, `init`, `login`,
  `loginAsDemo`, `register`, `logout`, `getCurrentUser`, `isAuthenticated`,
  `getRole`, `getSessionStoreId`, `refreshRole`, `isAdmin`, `isDemo`,
  `isReadOnly`, `canWrite`, `isDemoModeEnabled`, `requireVerifiedIdentity`,
  `isVerifiedIdentity`, `requestAccountRecovery`, `completeAccountRecovery`,
  `revokeAccountRecovery`, `onAuthStateChanged`, `hasPermission`,
  `canManageProducts`, `setUserRole`, `getUserProfile`, `getAllProfiles`,
  `renameProfileKey`.
- **Internal/private.** `_currentUser`, `_listeners`, `_loadProfiles`,
  `_saveProfiles`, `_getProfile`, `_upsertProfile`, `_getActiveStoreId`,
  `_getMembershipRole`, `_isDemoAccount`, `_resolveRole`, `_notifyListeners`,
  `_publishAuthChange`, `ADMIN_EMAILS`, `STORAGE_KEY`.
- **Ownership boundaries.** Owns session state and the `storepilot_user_profiles`
  localStorage cache. Roles come from `MembershipService` (per-store); it never
  writes memberships itself.
- **Dependencies.** Firebase Auth (deferred, via `init`), `MembershipService`,
  `StoreService`, `AuthIntegrationService` (delegates), `FirestoreSyncService`
  (source-of-truth gate), `APP_CONFIG`, `ErrorLogger`.
- **Side effects.** `init()` registers the Firebase auth listener once;
  `login/register/logout` mutate Firebase Auth; profile writes to
  localStorage; `_publishAuthChange` may trigger `ensureSourceOfTruth()` and
  `reconcileIdentity()`.
- **Initialization order.** Loaded in `index.html` before the Firebase SDK
  (intentional: `init()` defers use of `firebase.auth` until runtime). Boot
  calls `AuthService.init()` then
  `AuthService.onAuthStateChanged(_onAuthStateChanged)`.
- **Extension points.** New permissions → `ADMIN_PERMISSIONS` /
  `ROLE_PERMISSIONS`; new roles → `ROLES` + matrix (kept in sync with
  `Schema.STORE_ROLES` and `MembershipService.ROLES`).
- **Invariants.** Read-only (DEMO) never writes; the canonical
  permission-helper surface is `hasPermission`/`canManageProducts` only;
  legacy `ADMIN_EMAILS` bootstrap and profile-role fallback remain (accepted
  debt); `renameProfileKey` is idempotent and canonical-wins.

### 3.2 `AuthIntegrationService` (`authIntegrationService.js`)

- **Responsibility.** Orchestrates verification/recovery into the auth flow
  without owning their logic (Phase 13). No business logic, no provider
  references.
- **Public API (frozen).** `onUserRegistered`,
  `getEmailVerificationStatus`, `getPhoneVerificationStatus`,
  `requireVerifiedIdentity`, `isVerifiedIdentity`, `requestAccountRecovery`,
  `resendAccountRecovery`, `completeAccountRecovery`,
  `revokeAccountRecovery`, `getRecoveryStatus`.
- **Internal/private.** `_has`, `_normalizeEmail`, `_normalizePhone`.
- **Ownership boundaries.** Coordination only — delegates to
  `EmailVerificationService`, `PhoneVerificationService`,
  `AccountRecoveryService`.
- **Dependencies.** The Phase 10/11/12 services (guarded feature-detection).
- **Side effects.** `onUserRegistered` may create verification records and
  dispatch email/SMS.
- **Initialization order.** Loaded last in the identity chain
  (`authIntegrationService.js` after the 10/11/12 services); needs no init.
- **Extension points.** New verification/recovery channels surface here as thin
  delegates.
- **Invariants.** `requireVerifiedIdentity` grandfathers legacy accounts
  (no verification record → allowed); failures degrade to `{ ok:false,
  reason:'unavailable' }`, never throw.

### 3.3 `FirestoreSyncService` (`firestoreSyncService.js`)

- **Responsibility.** Firestore migration (local→remote), additive hydration
  (remote→local), the DBAdapter write-through bridge, per-session
  source-of-truth bootstrap, and canonical-UID reconciliation (Phases 17/21/22/23).
- **Public API (frozen).** `IDENTITY_COLLECTIONS`, `connect`, `isConnected`,
  `migrateCollection`, `migrate`, `hydrateCollection`, `hydrate`,
  `ensureSourceOfTruth`, `reconcileIdentity`, `mirrorLocalWrite`,
  `mirrorLocalRemove`, `attachToDB`.
- **Internal/private.** `_driver`, `_connected`, `_isIdentity`, `_localDocs`,
  `_docExists`, `_setDoc`, `_mergeHydrated`, `_sourceTruthReady`,
  `_mirrorFirestoreRemove`, `_mirrorFirestoreWrite`, `_normalizeEmail`.
- **Ownership boundaries.** Sole owner of the Firestore identity bridge and of
  identity reconciliation. Never touches routing or auth session state.
- **Dependencies.** `DBAdapter` (`exportCollection`/`seed`/`setSyncBridge`),
  `AuthService` (`getAllProfiles`/`renameProfileKey`/`getUserProfile`),
  `MembershipService` (`membershipId`). Optional injectable driver.
- **Side effects.** When connected: idempotent backfill writes, additive local
  hydration, fire-and-forget mirroring of every local identity write/remove,
  reconciliation rewrites. Never throws into callers.
- **Initialization order.** `connect` + `attachToDB` at boot (`initServices`);
  `migrate()` at boot when connected; `ensureSourceOfTruth()` + `reconcileIdentity()`
  on the real auth path.
- **Extension points.** New identity collections → `IDENTITY_COLLECTIONS`
  (flat top-level). New reconciliation evidence → the evidence block inside
  `reconcileIdentity()`.
- **Invariants.** Idempotent; never duplicates; never overwrites a valid
  Firestore doc; hydration is strictly additive (never deletes local identity
  data); reconciliation never guesses and never overwrites the canonical uid;
  every Firestore call is swallowed.

### 3.4 `MembershipService` (`membershipService.js`)

- **Responsibility.** Per-store membership & role (ADR-001 §4) with last-owner
  protection.
- **Public API (frozen).** `ROLES`, `membershipId`, `getMembership`,
  `getMembershipsForStore`, `getMembershipsForUser`, `getActiveRole`,
  `getOwnerCount`, `isOwner`, `isAdminOrHigher`, `ensureMembership`,
  `setRole`, `removeMembership`.
- **Internal/private.** `COLLECTION`, `_id`, `_normalizeRole`.
- **Ownership boundaries.** Owns the `memberships` collection and the
  store-scoped role model. Never writes stores/profiles.
- **Dependencies.** `DBAdapter`, `Schema.StoreMembership`, `AuthService`
  (`canWrite` gate).
- **Side effects.** Writes/removes membership docs (mirrored to Firestore via
  the bridge). Honors read-only mode.
- **Initialization order.** Loaded early in the identity chain (after
  `dbAdapter`, `schema`); needs no init.
- **Extension points.** New roles → `ROLES` kept in sync with
  `Schema.STORE_ROLES` and `AuthService.ROLES`.
- **Invariants.** Key format `storeId + '__' + uid` is frozen; exactly one
  Owner per store; the last Owner of a store is never demoted/removed; DEMO is
  not a membership role.

### 3.5 `StoreService` (`storeService.js`)

- **Responsibility.** Store identity: immutable `storeId`, collision-free
  PPP-XXXX code, primary owner, default-store seeding.
- **Public API (frozen).** `DEFAULT_STORE_ID`, `COLLECTION`, `getStore`,
  `getStores`, `createStore`, `ensureDefaultStore`, `generateStoreCode`.
- **Internal/private.** `CODES_COLLECTION`, `_STORE_CODE_ALPHABET`,
  `_SUFFIX_LENGTH`, `_MAX_COLLISION_GUARD`, `_randomSuffix`,
  `_generateStoreId`, `_normalizePrefix`, `_buildCode`, `_reserveCode`.
- **Ownership boundaries.** Owns `stores` + `store_codes`. Assigns the first
  user of a new store as Owner via `MembershipService`.
- **Dependencies.** `DBAdapter`, `Schema.Store`, `MembershipService`,
  `AuthService` (`canWrite` gate).
- **Side effects.** Creates store + code docs; creates the Owner membership;
  code-collision re-roll.
- **Initialization order.** Loaded after `membershipService`; boot seeds the
  default store via `ensureDefaultStore()`.
- **Extension points.** Store-code alphabet/length are internal constants;
  changing them requires data-compat review.
- **Invariants.** `storeId` immutable once created; `store_codes` keys equal
  the code value (`invalid_collection_key` otherwise); code generation never
  returns an existing code.

### 3.6 `InvitationService` (`invitationService.js`)

- **Responsibility.** Token-bound, expiring, store-scoped staff/admin
  invitations (OWNER never invited).
- **Public API (frozen).** `COLLECTION`, `DEFAULT_EXPIRY_DAYS`,
  `INVITABLE_ROLES`, `createInvitation`, `getInvitation`,
  `getInvitationsForStore`, `getInvitationsForEmail`,
  `getPendingInvitationsForStore`, `revokeInvitation`, `acceptInvitation`.
- **Internal/private.** `_TOKEN_ALPHABET`, `_TOKEN_LENGTH`,
  `_MAX_COLLISION_GUARD`, `_randomIndex`, `_randomSuffix`, `_generateToken`,
  `_normalizeRole`, `_actor`, `_isReadOnly`, `_canManageInvites`, `_isExpired`,
  `_emailContext`, `_sendInvitationEmail`.
- **Ownership boundaries.** Owns `invitations`. Store-scoped invite management
  (`_canManageInvites` = Owner/Admin of the **target** store; no global
  fallback).
- **Dependencies.** `DBAdapter`, `Schema.Invitation`, `MembershipService`,
  `StoreService` (email context), `EmailService`, `AuthService`.
- **Side effects.** Writes invitation docs; lazily expires PENDING invites on
  read; dispatches invitation email (fire-and-forget).
- **Initialization order.** After `storeService`/`emailService`; no init.
- **Extension points.** Invited-role set is `INVITABLE_ROLES`.
- **Invariants.** Acceptance requires the exact invited email and a role in
  `INVITABLE_ROLES`; a user already in the store never accepts; revocation
  revokes the token, not an accepted membership; read-only sessions are
  rejected.

### 3.7 `EmailVerificationService` (`emailVerificationService.js`)

- **Responsibility.** Email verification state machine (Phase 10):
  `unverified → pending → verified | expired`.
- **Public API (frozen).** `COLLECTION`, `VERIFICATION_STATUS`,
  `DEFAULT_EXPIRY_HOURS`, `DEFAULT_COOLDOWN_MINUTES`, `requestVerification`,
  `resendVerification`, `verifyEmail`, `getVerificationStatus`,
  `getVerificationRecord`, `getRecordForEmail`.
- **Internal/private.** `_TOKEN_ALPHABET`, `_TOKEN_LENGTH`,
  `_MAX_COLLISION_GUARD`, `_randomIndex`, `_randomSuffix`, `_generateToken`,
  `_emailConfig`, `_normalizeEmail`, `_isReadOnly`, `_isExpired`,
  `_readRecord`, `_findRecordForEmail`, `_emailContext`, `_sendEmail`,
  `_createRecord`.
- **Ownership boundaries.** Owns `email_verifications`. Provider-independent
  (EmailService templates).
- **Dependencies.** `DBAdapter`, `Schema.EmailVerification`, `EmailService`,
  `APP_CONFIG.email`, `AuthService`.
- **Side effects.** Writes/purges verification records (one active per email);
  dispatch verification email; lazy expiry on read.
- **Initialization order.** After `emailService`; no init.
- **Extension points.** Expiry/cooldown via `APP_CONFIG.email`.
- **Invariants.** Idempotent; one active request per email; a verified email
  is never re-sent; token is the record key; read-only rejected.

### 3.8 `PhoneVerificationService` (`phoneVerificationService.js`)

- **Responsibility.** Phone OTP verification state machine (Phase 11):
  `unverified → pending → verified | expired`.
- **Public API (frozen).** `COLLECTION`, `PHONE_VERIFICATION_STATUS`,
  `DEFAULT_OTP_LENGTH`, `DEFAULT_EXPIRY_MINUTES`, `DEFAULT_COOLDOWN_SECONDS`,
  `DEFAULT_MAX_ATTEMPTS`, `requestSms`, `resendSms`, `verifySms`,
  `getSmsStatus`, `getSmsRecord`.
- **Internal/private.** `_MIN_PHONE_DIGITS`, `_smsConfig`, `_randomIndex`,
  `_generateOtp`, `_normalizePhone`, `_isReadOnly`, `_isExpired`, `_readRecord`,
  `_smsContext`, `_sendSms`, `_createRecord`.
- **Ownership boundaries.** Owns `phone_verifications` (keyed by phone, one
  active record per phone). Provider-independent (SMSService).
- **Dependencies.** `DBAdapter`, `Schema.PhoneVerification`, `SMSService`,
  `APP_CONFIG.sms`, `AuthService`.
- **Side effects.** Writes/rotates records; dispatch OTP SMS; consumes
  `attemptsUsed` on wrong OTP; lazy expiry on read.
- **Initialization order.** After `smsService`; no init.
- **Extension points.** Expiry/cooldown/max attempts via `APP_CONFIG.sms`.
- **Invariants.** Idempotent; one active OTP per phone; max-attempt protection
  (`DEFAULT_MAX_ATTEMPTS`); read-only rejected; a wrong OTP never locks a
  verified record.

### 3.9 `AccountRecoveryService` (`accountRecoveryService.js`)

- **Responsibility.** Account recovery state machine (Phase 12):
  `pending → completed | expired | revoked`, only for verified targets.
- **Public API (frozen).** `COLLECTION`, `RECOVERY_STATUS`, `CHANNEL_EMAIL`,
  `CHANNEL_PHONE`, `DEFAULT_EXPIRY_MINUTES`, `DEFAULT_COOLDOWN_SECONDS`,
  `requestRecovery`, `resendRecovery`, `completeRecovery`, `revokeRecovery`,
  `getRecoveryRecord`, `getRecoveryStatus`, `getActiveRecovery`.
- **Internal/private.** `_TOKEN_ALPHABET`, `_TOKEN_LENGTH`,
  `_MAX_COLLISION_GUARD`, `_randomIndex`, `_randomSuffix`, `_generateToken`,
  `_recoveryConfig`, `_normalizeEmail`, `_normalizePhone`, `_isReadOnly`,
  `_isExpired`, `_readRecord`, `_isEmailVerified`, `_isPhoneVerified`,
  `_findRecordForTarget`, `_sendRecovery`, `_createRecord`.
- **Ownership boundaries.** Owns `account_recoveries`. Requires a previously
  verified target (sourced from the Phase 10/11 services). Never modifies
  authentication directly.
- **Dependencies.** `DBAdapter`, `Schema.AccountRecovery`, `EmailService`,
  `SMSService`, `EmailVerificationService`, `PhoneVerificationService`,
  `APP_CONFIG.recovery`, `AuthService`.
- **Side effects.** Writes/purges recovery records; dispatch recovery message;
  lazy expiry on read.
- **Initialization order.** After the verification services; no init.
- **Extension points.** Expiry/cooldown via `APP_CONFIG.recovery`.
- **Invariants.** A request is only accepted for a VERIFIED email/phone;
  idempotent; one active recovery per (type, target); completing a token twice
  resolves to the same result.

### 3.10 `IdentityIntegrityService` (`identityIntegrityService.js`)

- **Responsibility.** Identity-domain integrity validation & self-healing
  (Phase 24). Detects and deterministically repairs a narrow issue set; reports
  everything else without mutating it.
- **Public API (frozen).** `runIntegrityCheck`, `validate`, `COLLECTIONS`.
  Report shape: `{ error, changed, issues[], repaired, reported, issueCount,
  checks }`; each issue `{ code, collection, id, detail, action }` with
  `action` ∈ `reported | repaired`.
- **Internal/private.** `MEMBERSHIPS/STORES/STORE_CODES/INVITATIONS/
  EMAIL_VERIFICATIONS/PHONE_VERIFICATIONS/ACCOUNT_RECOVERIES` constants,
  `_membershipId`, `_isNonEmpty`, `_normEmail`, `_validTs`, `_hasDb`,
  `_reportIssue`, `_markRepaired`, `_rebuildGroup`, `_checkMemberships`,
  `_checkStores`, `_checkStoreCodes`, `_checkInvitations`,
  `_checkEmailVerifications`, `_checkPhoneVerifications`,
  `_checkAccountRecoveries`, `_checkUsers`.
- **Ownership boundaries.** Read/repair authority over the identity collections
  only. Deliberately does NOT redesign auth, membership, sync, routing,
  invitations, verification or recovery.
- **Dependencies.** `DBAdapter`, `MembershipService` (owner repair),
  `Schema` (invitation status), `AuthService` (profiles in `_checkUsers`).
- **Side effects.** `runIntegrityCheck({ repair: true })` applies only the
  deterministic repairs (duplicate memberships consolidated to the canonical
  key; legacy-keyed memberships re-keyed; a store owner with no membership
  restored via `ensureMembership`; key fields normalized to the document id).
  `validate()` never mutates. All writes honor read-only mode.
- **Initialization order.** Loaded after the 10/11/12 services; invoked by
  `IdentityDiagnosticsService.report()` (read-only) on demand.
- **Extension points.** New checks are internal; adding one does not change the
  frozen public surface.
- **Invariants.** Idempotent; never mutates valid data; never guesses; never
  weakens security (no role/secret/status/token changes); deterministic repair
  set is closed (listed above); everything else is reported with exact ids.

### 3.11 `IdentityDiagnosticsService` (`identityDiagnosticsService.js`)

- **Responsibility.** Identity-domain health reporting & observability
  (Phase 25/26). READ-ONLY; never mutates, never repairs, never syncs, never
  routes.
- **Public API (frozen).** `report`, `getLastRunStats`.
  Report shape: `{ readonly: true, domain: 'identity', generatedAt, summary,
  sections, metadata }` — sections: `authentication`, `currentUser`,
  `currentStore`, `memberships`, `stores`, `invitations`,
  `emailVerifications`, `phoneVerifications`, `accountRecoveries`,
  `synchronization`, `hydration`, `reconciliation`, `integrity`. Metadata:
  `{ counts, inconsistencies, lastIntegrityCheck, lastReconciliation,
  lastHydration, readiness }`. `getLastRunStats()` →
  `{ coreCollectionExports, coreReads, integrityValidations }`.
- **Internal/private.** `SENSITIVE_COLLECTIONS`, `IDENTITY_COLLECTIONS`,
  `_lastRunStats`, `_hasDb`, `_isNonEmpty`, `_section`, `_safeId`, `_countBy`,
  `_safeSummary`, `_loadAllCollections`, `_statusSummary`, section builders,
  `_buildMetadata`, `_integritySection`, `_authenticationSection`,
  `_currentUserSection`, `_currentStoreSection`, `_membershipsSection`,
  `_storesSection`, `_tokenCollectionSection`, `_synchronizationSection`,
  `_hydrationSection`, `_reconciliationSection`.
- **Ownership boundaries.** Observation only. Reads through DBAdapter
  exports, AuthService / MembershipService / StoreService / FirestoreSyncService
  getters.
- **Dependencies.** `DBAdapter` (`exportCollection`), `AuthService`,
  `MembershipService`, `StoreService`, `FirestoreSyncService`,
  `IdentityIntegrityService` (read-only `validate`), `APP_CONFIG`.
- **Side effects.** None on domain data. `getLastRunStats()` is reset each
  `report()` and never included in the report payload.
- **Initialization order.** Loaded after the integrity service; invoked on
  demand.
- **Extension points.** Report sections are internal; adding a section does not
  change the frozen surface.
- **Invariants.** Read-only (zero writes); zero secrets (token-bearing ids
  redacted); deterministic/repeatable; each identity collection is exported
  exactly once per report (Phase 26).

### 3.12 `app.js` (window routing/onboarding surface)

- **Responsibility.** Session persistence, store routing/switcher, legacy
  access migration, onboarding presentation, auth bootstrap wiring.
- **Public API (frozen, `window.*`).** `_onAuthStateChanged`, `_getActiveStoreId`,
  `_switchActiveStore`, `_openStoreSwitcher`, `_onboardingShowCreate`,
  `_onboardingShowJoin`, `_onboardingBack`, `_onboardingPreviewCode`,
  `_onboardingCreateStore`, `_onboardingAcceptInvitation`,
  `_onboardingDeclineInvitation`.
- **Internal/private.** `initServices`, `_activeStoreId`, `_persistActiveStore`,
  `_restorePersistedActiveStore`, `_setActiveStoreId`, `_ensureLegacyAccess`,
  `_resolveStoreRouting`, `_renderStoreSelector`, `_maybeShowInvitationPrompt`,
  `_prepareOnboarding`, `_applyReadOnlyUI`, `_obUser`.
- **Ownership boundaries.** Presentation/routing. All identity decisions
  delegate to the services above.
- **Dependencies.** Every identity service; `APP_CONFIG`; `localStorage`
  (`storepilot_active_store_id`, `storepilot_user_profiles`).
- **Side effects.** Boot: `initServices()`, `StoreService.ensureDefaultStore()`,
  `AuthService.init()` + `onAuthStateChanged`. Routing mutates
  `_activeStoreId`; `_ensureLegacyAccess` may create a one-time STAFF
  membership for legacy profiles.
- **Initialization order.** `DOMContentLoaded` → `initServices` →
  `ensureDefaultStore` → `AuthService.init()` → register `_onAuthStateChanged`.
- **Extension points.** New onboarding/store workflows via the frozen `window.*`
  functions.
- **Invariants.** Routing is synchronous and membership-count-driven
  (0 → onboarding, 1 → enter, >1 → switcher/restore); DEMO always bypasses;
  the real Firebase auth path defers routing until `ensureSourceOfTruth()` +
  `reconcileIdentity()` complete (offline stays synchronous).

---

## 4. Data flow

### Session
`app.js` initializes services (`initServices`), seeds the default store,
registers the Firestore bridge, and persists the active store via
`_persistActiveStore`/`_restorePersistedActiveStore`; `authService.js`
`refreshRole()` re-derives the role from the active store's membership after
store switching.

### Routing
`_onAuthStateChanged(user)` is synchronous and routes purely from the local
cache by membership count: 0 → onboarding, 1 → enter that store, >1 → Store
Switcher (reopening the last persisted active store when still a member).
`_ensureLegacyAccess()` migrates a legacy profile (no `membershipEra`) into
the default store **once** as STAFF; modern profiles go to onboarding.

### Source-of-truth + canonical identity flow (Phase 21)
Only the real Firebase auth callback uses the async gate
(`AuthService._publishAuthChange`):
1. When Firestore is connected, the routing listeners are **not** notified
   until `FirestoreSyncService.ensureSourceOfTruth()` completes — an
   idempotent per-session `migrate()` then `hydrate()` that refreshes the
   local cache from authoritative Firestore.
2. `reconcileIdentity({ firebaseUid, email })` then deterministically maps
   legacy identifiers to the canonical Firebase UID (evidence: a profile whose
   email/displayName matches, an accepted invitation for the same email, or an
   email-verification/recovery record bound to the email). It rewrites
   membership `uid` + document key, `stores.primaryOwnerUid`, invitation
   actors, verification/recovery `uid`/`requestedBy`, and profile keys
   (`AuthService.renameProfileKey`), removes duplicate canonical memberships,
   and mirrors removals/writes to Firestore. No evidence → `reconciled:false`,
   nothing is touched.
3. Offline, `_publishAuthChange` stays synchronous (local-only reconcile +
   notify). Manual `_onAuthStateChanged(user)` calls (store switcher,
   onboarding, tests) remain synchronous and bypass the gate.

### Sync
Every identity write-through goes through `dbAdapter` →
`FirestoreSyncService` bridge (idempotent, never duplicates, never overwrites
a valid Firestore doc, fire-and-forget, can never throw). When no Firestore
driver is connected, all operations are graceful no-ops.

---

## 5. Frozen public API manifest (Phase 27)

The following are stable and **enforced by `scripts/verify-e2e.js` section 33**;
do not change signatures without updating that section.

- `AuthService`: `init`, `login`, `loginAsDemo`, `register`, `logout`,
  `getCurrentUser`, `isAuthenticated`, `getRole`, `getSessionStoreId`,
  `refreshRole`, `isAdmin`, `isDemo`, `isReadOnly`, `canWrite`,
  `isDemoModeEnabled`, `hasPermission`, `canManageProducts`,
  `requireVerifiedIdentity`, `isVerifiedIdentity`, `requestAccountRecovery`,
  `completeAccountRecovery`, `revokeAccountRecovery`, `onAuthStateChanged`,
  `setUserRole`, `getUserProfile`, `getAllProfiles`, `renameProfileKey`,
  plus `ROLES`, `ROLE_PERMISSIONS`.
- `AuthIntegrationService`: `onUserRegistered`,
  `getEmailVerificationStatus`, `getPhoneVerificationStatus`,
  `requireVerifiedIdentity`, `isVerifiedIdentity`, `requestAccountRecovery`,
  `resendAccountRecovery`, `completeAccountRecovery`, `revokeAccountRecovery`,
  `getRecoveryStatus`.
- `FirestoreSyncService`: `connect`, `isConnected`, `migrate`, `hydrate`,
  `ensureSourceOfTruth`, `reconcileIdentity`, `attachToDB`,
  `migrateCollection`, `hydrateCollection`, `mirrorLocalWrite`,
  `mirrorLocalRemove`, `IDENTITY_COLLECTIONS`.
- `MembershipService`: `membershipId` (key helper), `getMembership`,
  `getMembershipsForStore`, `getMembershipsForUser`, `getActiveRole`,
  `getOwnerCount`, `isOwner`, `isAdminOrHigher`, `ensureMembership`,
  `setRole`, `removeMembership`, plus `ROLES`.
- `StoreService`: `DEFAULT_STORE_ID`, `COLLECTION`, `getStore`, `getStores`,
  `createStore`, `ensureDefaultStore`, `generateStoreCode`.
- `InvitationService`: `createInvitation`, `getInvitation`,
  `getInvitationsForStore`, `getInvitationsForEmail`,
  `getPendingInvitationsForStore`, `revokeInvitation`, `acceptInvitation`,
  plus `COLLECTION`, `DEFAULT_EXPIRY_DAYS`, `INVITABLE_ROLES`.
- `EmailVerificationService`: `requestVerification`, `resendVerification`,
  `verifyEmail`, `getVerificationStatus`, `getVerificationRecord`,
  `getRecordForEmail`, plus `COLLECTION`, `VERIFICATION_STATUS`,
  `DEFAULT_EXPIRY_HOURS`, `DEFAULT_COOLDOWN_MINUTES`.
- `PhoneVerificationService`: `requestSms`, `resendSms`, `verifySms`,
  `getSmsStatus`, `getSmsRecord`, plus `COLLECTION`, `PHONE_VERIFICATION_STATUS`,
  `DEFAULT_OTP_LENGTH`, `DEFAULT_EXPIRY_MINUTES`, `DEFAULT_COOLDOWN_SECONDS`,
  `DEFAULT_MAX_ATTEMPTS`.
- `AccountRecoveryService`: `requestRecovery`, `resendRecovery`,
  `completeRecovery`, `revokeRecovery`, `getRecoveryRecord`,
  `getRecoveryStatus`, `getActiveRecovery`, plus `COLLECTION`,
  `RECOVERY_STATUS`, `CHANNEL_EMAIL`, `CHANNEL_PHONE`,
  `DEFAULT_EXPIRY_MINUTES`, `DEFAULT_COOLDOWN_SECONDS`.
- `IdentityIntegrityService`: `runIntegrityCheck`, `validate`, `COLLECTIONS`.
- `IdentityDiagnosticsService`: `report`, `getLastRunStats`.
- `DBAdapter` (identity path): `read`, `write`, `upsertPreserve`, `remove`,
  `query`, `seed`, `exportCollection`, `setSyncBridge`.
- `app.js` (window): `_onAuthStateChanged`, `_getActiveStoreId`,
  `_switchActiveStore`, `_openStoreSwitcher`, `_onboardingShowCreate`,
  `_onboardingShowJoin`, `_onboardingBack`, `_onboardingPreviewCode`,
  `_onboardingCreateStore`, `_onboardingAcceptInvitation`,
  `_onboardingDeclineInvitation`.

## 5.1 Internal implementation details (must NOT be used externally)

Future modules must never depend on these — they are private and may change:

- `AuthService`: `_currentUser`, `_listeners`, `_loadProfiles`, `_saveProfiles`,
  `_getProfile`, `_upsertProfile`, `_getActiveStoreId`, `_getMembershipRole`,
  `_isDemoAccount`, `_resolveRole`, `_notifyListeners`, `_publishAuthChange`,
  `ADMIN_EMAILS`, `STORAGE_KEY`.
- `FirestoreSyncService`: `_driver`, `_connected`, `_isIdentity`, `_localDocs`,
  `_docExists`, `_setDoc`, `_mergeHydrated`, `_sourceTruthReady`,
  `_mirrorFirestoreWrite`, `_mirrorFirestoreRemove`.
- `MembershipService`: `COLLECTION`, `_id`, `_normalizeRole`.
- `StoreService`: `CODES_COLLECTION`, `_STORE_CODE_ALPHABET`, `_SUFFIX_LENGTH`,
  `_MAX_COLLISION_GUARD`, `_buildCode`, `_reserveCode`.
- `InvitationService`: token generation, `_canManageInvites`, `_actor`,
  `_isReadOnly`, `_isExpired`, `_emailContext`, `_sendInvitationEmail`.
- `EmailVerificationService` / `PhoneVerificationService` /
  `AccountRecoveryService`: token/OTP generation, config readers, `_readRecord`,
  `_sendEmail`/`_sendSms`/`_sendRecovery`, `_createRecord`.
- `IdentityIntegrityService`: all `_check*` builders, `_rebuildGroup`,
  `_reportIssue`, `_markRepaired`, the closed deterministic-repair set.
- `IdentityDiagnosticsService`: all section builders, `_loadAllCollections`,
  `_safeId`, `SENSITIVE_COLLECTIONS`, `_lastRunStats`.
- `app.js`: `initServices`, `_setActiveStoreId`, `_persistActiveStore`,
  `_restorePersistedActiveStore`, `_resolveStoreRouting`, `_ensureLegacyAccess`,
  `_renderStoreSelector`, `_prepareOnboarding`, `_maybeShowInvitationPrompt`.

---

## 6. Intentional technical debt (accepted, do not "fix" silently)

- **`ADMIN_EMAILS` bootstrap** (`authService.js:80`): listed emails are
  auto-assigned ADMIN at login, bypassing membership. It is a bootstrap
  convenience and the single entry point of its kind; changing it requires
  an explicit product decision.
- **Profile store is local-only for reads** (`storepilot_user_profiles`):
  `users` documents flow local→Firestore (migration) and are reconciled
  (Phase 21), but Firestore→local hydration deliberately excludes `users`
  (AuthService reads localStorage synchronously). The runtime never reads a
  profile from Firestore directly. Safe for the current single-identity flow;
  a real cross-device profile sync is deferred work.
- **Role string normalization** (`_normalizeRole` in `membershipService.js`
  and `authService.js`): arbitrary role strings are normalized defensively
  rather than rejected. Works for the current role set; a future phase may add
  strict validation at the boundary.
- **DevTools-dependent enforcement:** read-only and role gates are
  client-side; Firestore security rules are the real enforcement boundary and
  live outside this repo.
- **`store:manage` permission is dormant** — present for OWNER but no UI or
  workflow consumes it yet (by design, ADR-001 §2).
- **Membership key separator convention:** production uses `storeId + '__' +
  uid` (double underscore). One legacy e2e fixture seeds `_` (single) and is
  preserved verbatim by migration; cosmetic only, no runtime impact.

---

## 7. Accepted limitations

- Storage-wiped modern user (has `membershipEra: true`, no membership
  records) falls into the legacy migration path and lands as STAFF of the
  default store on next login (Phase 19 edge; safe, not anomalous).
- Pre-existing phantom memberships in `store_001` from earlier phases are
  **not** purged; they remain but do not gate behavior.
- Verification identity is enforced client-side through
  `requireVerifiedIdentity`; offline/local mode skips it.
- Invitation revocation revokes the token, not the (already-accepted)
  membership.

---

## 8. Approved extension points

- New permissions: add the permission string to `ADMIN_PERMISSIONS` /
  `ROLE_PERMISSIONS` in `authService.js` and gate at the service layer via
  `canManageProducts()`-style helpers exposed on `AuthService`.
- New identity collections: add to `IDENTITY_COLLECTIONS` in
  `firestoreSyncService.js` (flat top-level layout).
- New roles: extend `Schema.STORE_ROLES`, `membershipService.ROLES`,
  `authService.ROLES`, and the permission matrix together; update the role
  dropdown sources.
- New delivery providers: implement the `EmailService`/`SMSService` provider
  contract; no identity logic changes.
- New legacy-identifier reconciliation evidence: add the evidence source to
  `FirestoreSyncService.reconcileIdentity()` alongside the existing profile /
  invitation / verification / recovery mappings.
- New diagnostics/integrity checks: add internal section/check builders in the
  respective services; the frozen public surface (`report`,
  `getLastRunStats`, `runIntegrityCheck`, `validate`) stays unchanged.

---

## 9. Deferred work (explicitly out of scope for the freeze)

- Strict role-string validation at API boundaries.
- OWNER-only workflows behind the dormant `store:manage` permission.
- Real multi-store onboarding UX (store creation UI, owner handoff UI).
- Firestore security rules / backend enforcement (outside this repo).
- Invitation revocation of already-accepted memberships.
- Server-side rate limiting for verification/recovery.
- Cross-device profile sync (Firestore `users` → local read path).
- Moving the remaining ERP domains to the ADR nested `stores/{storeId}/...`
  Firestore layout.

---

## 10. Known architectural decisions

- **Flat top-level identity collections** in Firestore (vs. the ADR nested
  tree). Frozen for the identity domain; the nested tree remains the target
  for the remaining ERP domains.
- **Firestore as source of truth, localStorage as synchronous cache** for the
  identity domain; offline the cache is authoritative for reads.
- **Canonical identity = Firebase Authentication UID** with deterministic,
  evidence-only reconciliation (never guesses).
- **Per-store roles with a superset hierarchy** (OWNER > ADMIN > STAFF); DEMO
  is a session mode, not a role.
- **AuthService loaded before the Firebase SDK** in `index.html` (runtime use
  is deferred to `init()`), so `AuthService` can be shared across all
  consumers without an SDK dependency at load time.
- **Write-through bridge installed regardless of connectivity** (inert until a
  driver connects) so the sync layer behaves identically online/offline/e2e.
- **Diagnostics loads every identity collection exactly once per report**
  (Phase 26) — a deliberate O(1)-relationship scan with a single export per
  collection, kept under a read-only contract.
- **Integrity repairs are a closed, deterministic set** (Phase 24) —
  everything else is reported, never guessed.

---

## 11. Compatibility guarantees

- Public APIs in §5 are stable; signatures change only with the documented
  freeze workflow (update section 33 in `scripts/verify-e2e.js`).
- Identity collections, keys, and status strings (`Schema.INVITATION_STATUS`,
  `EmailVerificationService.VERIFICATION_STATUS`,
  `PhoneVerificationService.PHONE_VERIFICATION_STATUS`,
  `AccountRecoveryService.RECOVERY_STATUS`) are frozen.
- `MembershipService.membershipId` is the only supported membership key
  constructor; `storeId + '__' + uid` is canonical.
- Reconciliation is idempotent and never reverts canonical uids.
- Hydration is additive and can never delete local identity data.
- Diagnostics reports are deterministic, secret-safe, and read-only.
- Existing routing, synchronization, reconciliation, integrity, and
  diagnostics behavior is unchanged (enforced by e2e sections 22–33).

---

## 12. Regression coverage

`scripts/verify-e2e.js` sections 22–32 cover: store code collision re-roll,
target-store-only invite management, legacy vs modern membership migration
(one-time), no phantom membership on registration, demo read-only denial
matrix, permission-helper surface, canonical-UID reconciliation (rewrite,
duplicate prevention, store ownership, invitation actors, verification uids,
profile rename, no-evidence no-guess), read-authoritative hydration,
source-of-truth idempotency, routing to the member store instead of onboarding,
offline synchronous bypass, integrity validation & self-healing, diagnostics
reporting, and performance-optimization equivalence.

Section 33 is the **Documentation & API Freeze** regression: it verifies the
frozen API manifest of §5 remains available, that documented report/issue
shapes match the implementation, that a clean identity domain still produces
the exact diagnostics contract (read-only, zero inconsistency, healthy),
and that routing/sync/reconciliation/integrity/diagnostics behavior is
unchanged — with zero console errors and zero page exceptions end-to-end.
`scripts/verify-structure.js` additionally freezes the identity-domain script
load order in `index.html`.

Any change to this domain must keep `npm run verify` green.
