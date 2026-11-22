# Messenger Implementation and Traceability Report

## Scope and evidence

This report maps the earlier design requirements in [`requirements.md`](requirements.md) to the current Messenger implementation and tests. It distinguishes implementation from evidence: code alone is not treated as proof that a requirement passed. The IA-06 baseline is a registered-user messaging system with direct and group conversations, persistent history, authorization, live delivery, and reproducible local verification. No hosted deployment is part of the requested release.

The earlier design includes capabilities beyond the implemented IA-06 baseline. The current account flow uses username and password; it does not implement campus-email identity, UD SSO, or two-factor authentication. These scope differences and missing behaviors are reported below rather than represented as complete.

## Requirement traceability

| Requirement | Implementation | Evidence | Result / limitation |
|---|---|---|---|
| FR-01 Registration/profile | `src/routes/auth.js`, `src/auth/input.js`, `src/models/PrimerUser.js`, `src/client/src/messenger/MessengerPortal.jsx` | Full-app test registers unique users | Partial: username/password only; no campus email, display name, identity verification, or 2FA. |
| FR-02 Authentication | `src/routes/auth.js`, `src/auth/token.js` | Full-app test logs in; password tests verify bcrypt storage | Implemented locally with bcrypt cost 12 and 15-minute Bearer JWTs. |
| FR-03 Unauthenticated rejection | `src/middleware/requireAuth.js`, `src/messenger/socket.js` | Full-app test checks missing-token HTTP and invalid socket auth | Implemented; membership denial is also checked on protected conversation operations. |
| FR-04 Session termination | `MessengerPortal.jsx`, `src/auth/token.js`, `src/messenger/socket.js` | Token expiry is enforced; no revocation test | Partial: logout clears the in-memory client session; a copied token remains valid until its 15-minute expiry. No server-side token revocation. |
| FR-05 Direct messaging | `src/routes/messenger.js`, `src/messenger/service.js`, `src/models/Conversation.js`, `MessengerApp.jsx` | Full-app test opens the same pair from both accounts and sends/retrieves an HTTP message | Implemented. A unique key made from sorted user IDs prevents duplicate direct conversations. |
| FR-06 Live delivery | `src/messenger/socket.js`, `MessengerApp.jsx` | Full-app test includes connected direct and group recipients and verifies received message bodies | Socket delivery is implemented. The expanded live direct-delivery integration case is present but was not executed in this verification run; latency measurement remains absent. |
| FR-07 Persistent history | `src/models/Message.js`, `src/messenger/service.js`, `src/routes/messenger.js` | Full-app test retrieves a persisted message | MongoDB history and cursor pagination are implemented. Backend restart recovery is not tested. Ordering uses `createdAt` and `_id`, not sequence numbers. |
| FR-08 Group creation | `src/messenger/service.js`, `src/routes/messenger.js`, `Conversation.js`, `MessengerApp.jsx` | Full-app test creates group and checks creator role | Implemented; creator is stored as owner. |
| FR-09 Invitations | `src/routes/messenger.js`, `src/messenger/socket.js`, `MessengerApp.jsx` | Full-app test adds a member via API and checks initial group creation notification | Partial: owner/admin invitation API exists, but there is no add-member UI and the later add-member route does not notify the new member in real time. Initial invitees receive group-created notifications. |
| FR-10 Group broadcast | `src/messenger/socket.js`, `src/routes/messenger.js` | Full-app test checks a connected member receives a group event | Implemented for authorized connected members; three-client ordering and performance evidence are absent. |
| FR-11 Group isolation | `src/messenger/service.js`, `src/messenger/socket.js`, `src/routes/messenger.js` | Full-app test denies outsider history and Socket.IO join/send | Implemented for tested operations. |
| FR-12/FR-13 Blocking | No blocklist model, API, or UI | No test | Not implemented. Users cannot block another user's direct messages. |
| FR-14 Group removal | `src/messenger/service.js`, `src/routes/messenger.js`, `src/messenger/socket.js` | Full-app test removes a member and checks history and socket-write denial | Implemented for owner/admin removal; removed users are evicted from conversation rooms. |
| FR-15 Sequence numbers | No per-conversation sequence field/counter | No test | Not implemented; timestamp/ID sorting is not a strict gapless sequence guarantee. |
| FR-16 Server timestamp | `src/models/Message.js` | Full-app test retrieves persisted message documents | Implemented with immutable server-created `createdAt` dates serialized as ISO timestamps. |
| FR-17 Delivery/read telemetry | `Conversation.js`, `src/messenger/service.js`, `src/routes/messenger.js`, `MessengerApp.jsx` | Full-app test calls the read endpoint | Partial: server stores `lastReadAt` and emits a read event, but the client does not mark messages read or consume that event. Delivered/read statuses and group read counts are not fully shown. |
| NFR-01/NFR-02 Latency/load | No benchmark or load-test script | Not measured | Unverified; no claim for the 200 ms or five-session target. |
| NFR-03 Ordering convergence | Timestamp/ID ordering in `src/messenger/service.js` | No concurrent-message test | Partial: client sorts/merges by timestamp, without sequence-based convergence guarantees. |
| NFR-04 Persistence integrity | MongoDB writes in `src/messenger/service.js` | Full-app test checks saved HTTP/Socket.IO messages and history retrieval | Partial: message persistence precedes notification/acknowledgement. Restart recovery is not tested; blocklists are absent. |
| NFR-05 Password hashing | `src/routes/auth.js`, `src/models/PrimerUser.js` | `tests/password-storage.test.js`, full-app test | Implemented and tested: bcrypt hashes are salted and hidden; plaintext is not accepted as `passwordHash`. |
| NFR-06 Session authorization | `src/auth/token.js`, `src/middleware/requireAuth.js`, `src/messenger/socket.js` | Full-app HTTP/socket authorization checks | Partial: signed JWTs are verified and expire; there is no revocation list or refresh-token flow. |
| NFR-07 Clean Debian setup | Package manifests/lockfiles, `compose.yaml`, README | Unit tests ran on the current Windows checkout; clean Debian run not observed | Local setup instructions are documented, but clean-host reproducibility remains to be demonstrated on Node 24 LTS. |
| NFR-08 Local-only infrastructure | `compose.yaml`, README | Local Compose service and localhost run steps | Meets the local-only boundary; no paid or hosted service is required. |
| NFR-09 Acceptance coverage | `tests/` | Latest `npm test`: 18 passed, 0 failed, 1 skipped | Not fully met: AC-04 blocking, sequence convergence, complete telemetry, performance/load, restart recovery, and clean Debian setup are not implemented or verified. The integration checks for implemented behaviors are present but the full-app script was skipped in this run. |

## Acceptance-criterion crosswalk

| Criterion | Current evidence | Outcome |
|---|---|---|
| AC-01 Account registration/authentication | Full-app test registers/logs in, checks bcrypt hashes and unauthenticated rejection | Core local username/password flow is tested in the integration script, but the script was skipped in the recorded run. No logout revocation or campus identity flow. |
| AC-02 Direct messaging/telemetry | Full-app script checks HTTP send/history and now includes connected direct Socket.IO delivery | Partial: the added direct Socket.IO check was not executed in the latest run; UI Sent-to-Delivered-to-Read remains absent. The criterion references FR-18, which is not defined in the current requirements file. |
| AC-03 Three-member group sequence convergence | Group creation and Socket.IO delivery are tested with fewer than three connected group participants | Partial: no per-thread sequence numbers, simultaneous three-client convergence check, or full read telemetry. |
| AC-04 Contact blocking | No block implementation or test | Not met. |
| AC-05 Admin removal and access revocation | Full-app test removes a group member and checks later history/socket write rejection | Removal is tested; the criterion's sequence-number requirement is not implemented. |
| AC-06 Clean Debian build audit | README setup commands are present; no clean Debian run was performed | Not yet verified. Follow the root README's `npm ci`, Compose, `npm run local`, Vite, test, and build commands on Debian 12 with Node 24 LTS. |

The earlier design requirements and acceptance criteria therefore remain broader than the current implementation. This implementation report and verification guide document those discrepancies; they must be resolved or explicitly accepted before claiming every legacy criterion is complete.

## Automated evidence and test purpose

On 2026-11-03, `npm test` completed with **18 passing tests, 0 failures, and 1 skipped integration test** (19 discovered). The skip is explicit: `E2E_API_ORIGIN` and `E2E_MONGODB_URI` were not set, so no live API/database behavior is claimed as observed. `node --check tests/full-app.test.js` also passed and verifies the integration script parses. The client build passed in the previous recorded run (62 modules transformed); it was not rerun for this test-only change.

The test scripts provide reproducible checks for supported behavior and rejection boundaries:

| Script / named checks | Purpose and allowed/rejected cases |
|---|---|
| `tests/auth-input.test.js` | Check normalized usernames and inclusive length/password byte boundaries; reject malformed, too-short, too-long, non-string, and over-72-byte values. |
| `tests/messenger-input.test.js` | Check valid ObjectIds, one-to-49 member bounds, username-list types/count/syntax and normalization, title/body/idempotency-key inclusive limits, and malformed, duplicate member-ID, self-membership, blank, oversized, and wrong-type inputs. Duplicate usernames are normalized/deduplicated. |
| `tests/password-storage.test.js` | Verify valid bcrypt hashes validate, are hidden from default selection/JSON, and plaintext cannot be stored in the hash field. |
| `tests/messenger-profile.test.js`, `tests/input.test.js`, `tests/note.model.test.js` | Verify valid defaults/content are accepted and invalid theme, blank content, or duplicate invitee input is rejected by the existing models/normalizers. |
| `tests/full-app.test.js` (`npm run test:e2e`) | Against a disposable database, verify registration/login and duplicate/invalid credential rejection; unauthenticated/invalid-token rejection; direct-pair idempotence, message persistence/retry, connected direct delivery, and outsider denial; group creation/invitation/role permissions, invalid requests, history/read access, connected group delivery, invalid socket payloads, and removal revoking history, writes, and later broadcasts. It also checks retained Study Board routes. This script was skipped in the latest run, so these are scripted assertions, not a recorded live pass. |

These checks cover the implemented branches exercised by the test fixtures; they do not establish exhaustive correctness for every possible runtime state. Missing product requirements are not represented as passing behavior: FR-12/13 blocklist operations have no implementation to test; FR-15 sequence numbers and simultaneous convergence have no implementation; FR-17 read/delivery UI is incomplete; NFR-01/02 have no benchmark; NFR-04 restart recovery and NFR-07 clean Debian setup remain unverified. Consequently NFR-09 and AC-01 through AC-06 are not all demonstrated as satisfied.

For setup and exact commands to run the database-backed script, see [`verification.md`](verification.md).
