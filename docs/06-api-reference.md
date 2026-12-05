# REST API Reference

All endpoints live under `/api/*`. JSON endpoints return `{ success: boolean, ... }`. Protected endpoints require an active HTTP-only JWT cookie (`volunteerly_token`) or `Authorization: Bearer <token>` header, plus `Origin`/`Referer` consistency checked by `csrfOriginGuard`.

---

## 1. Health & Diagnostics

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public (rate-limited) | High-level readiness of `mongodb`, `cloudinary`, and `mailer` without exposing credentials or internal host diagnostics. |
| `GET` | `/api/admin/health` | `admin` | Detailed service readiness diagnostics including environment completeness and database name. |

## 2. Authentication & Onboarding (`/api/auth`)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/auth/bootstrap-status` | Public | Returns whether the single bootstrap Admin exists and DB connectivity status. |
| `POST` | `/api/auth/admin-bootstrap` | Public (`adminBootstrapLimiter`) | One-time initialization of the sole `isBootstrapAdmin: true` user using `ADMIN_BOOTSTRAP_KEY`. |
| `POST` | `/api/auth/register/student` | Public (`registerStudentLimiter`) | Multipart upload (`documents`, max 5 files / 5 MB each) + academic details. Enforces unique `{institutionNormalized, rollNumberNormalized}`. |
| `POST` | `/api/auth/register/ngo` | Public (`registerNgoLimiter`) | Multipart upload (`documents`, max 5 files) + legal entity fields + optional `authorizedSignatoryName` & `authorizedSignatoryDesignation`. |
| `POST` | `/api/auth/resubmit-documents` | Resubmit token (`resubmitDocsLimiter`) | Uploads supplementary verification proofs when account status is `more_docs_needed`. |
| `POST` | `/api/auth/login` | Public (`loginLimiter`) | Authenticates by email or `uniquePlatformId` (`VOL-STU-...` / `VOL-NGO-...`) + password or temporary password. |
| `POST` | `/api/auth/change-password` | Auth (allows initial temp password) | Rotates password, clears `tempPasswordHash`, increments `tokenVersion`, reissues session cookie. |
| `GET` | `/api/auth/me` | Auth (allows initial temp password) | Returns current authenticated user and role profile. |
| `POST` | `/api/auth/logout` | Any | Clears auth cookie. |

## 3. Notifications (`/api/notifications`)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/notifications` | Auth | Paginated notifications scoped strictly to `recipientUserId: req.authUser._id`, plus `unreadCount`. |
| `PATCH` | `/api/notifications/read-all` | Auth | Marks all unread notifications owned by the caller as read. |
| `PATCH` | `/api/notifications/:notificationId/read` | Auth | Marks a single notification owned by the caller as read. |

## 4. Administrator Operations (`/api/admin`)

All routes enforce `requireAuth` and `requireRole('admin')`.

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/admin/verifications` | Paginated verification queue filterable by `role` (`student` / `ngo` / `all`) and `status`. |
| `GET` | `/api/admin/verifications/:userId/documents/:docId/preview` | Streams authenticated Cloudinary proof assets through the server without exposing signed URLs to non-admins. |
| `POST` | `/api/admin/verifications/:userId/verify-official` | Runs verification orchestrator (validates identifier, checks optional active MCA snapshot for Section 8, or returns `MANUAL_VERIFICATION_REQUIRED` guidance). |
| `POST` | `/api/admin/verifications/:userId/ngo-log` | Records manual official-source review (`verificationSource`, `referenceNumber`, `referenceDetails`, `supportingEvidence`, `verificationResult`, `adminRemarks`, `dateChecked`). |
| `PATCH` | `/api/admin/verifications/:userId/approve` | Approves pending application, assigns sequential platform ID (`VOL-STU-...` or `VOL-NGO-...`), creates one-time temporary password, emails applicant. Blocks NGO approval until an official verification log confirms legitimacy. |
| `PATCH` | `/api/admin/verifications/:userId/reject` | Rejects application with mandatory `reason` and emails/audits result. |
| `PATCH` | `/api/admin/verifications/:userId/request-documents` | Transitions account to `more_docs_needed`, generates hashed resubmit token, emails instructions. |
| `POST` | `/api/admin/verifications/:userId/reissue-temp-password` | Issues fresh temporary password, increments `tokenVersion`, forces password change. |
| `PATCH` | `/api/admin/verifications/:userId/signatory` | Governs NGO signatory (`authorizedSignatoryName`, `authorizedSignatoryDesignation`, `certificateIssuanceAuthorized`, mandatory `reason` when suspending). |
| `GET` | `/api/admin/audit-logs` | Paginated, filterable view of immutable `AuditLog` entries. |
| `POST` | `/api/admin/mca-datasets/import` | Imports official MCA CSV/JSON batch (`dataset` field, max 25 MB) with SHA-256 deduplication and non-destructive upsert. |
| `GET` | `/api/admin/mca-datasets/imports` | Lists snapshot import history and active snapshot summary. |
| `GET` | `/api/admin/mca-datasets/imports/:importId` | Detailed stats and validation errors for a specific MCA batch. |
| `POST` | `/api/admin/mca-datasets/imports/:importId/rollback` | Rolls back an active MCA snapshot batch cleanly. |
| `GET` | `/api/admin/mca-datasets/lookup` | Looks up an active CIN in imported official MCA snapshot records. |

## 5. Student Volunteer Endpoints (`/api/student` & `/api/events`)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/events` | Auth | Discovers `published`/`ongoing` events (`q`, `category`, `location`, `skill`, `isRemote`, `openOnly`, `sort`, `page`, `limit`). |
| `GET` | `/api/events/:eventId` | Auth | Event details with NGO summary, capacity left, and caller's registration state. |
| `POST` | `/api/events/:eventId/register` | `student` | Submits volunteer application (`pending`); prevents duplicates and closed/full events. |
| `GET` | `/api/student/profile` | `student` | Returns student profile + stats (`totalHoursServed` from `present` + `verified` attendance only, ledger `totalCredits`). |
| `PATCH` | `/api/student/profile` | `student` | Updates editable fields (`phone`, `department`, `yearOfStudy`, `skills`, `bio`); rejects immutable verified identity fields. |
| `GET` | `/api/student/registrations` | `student` | Paginated registrations with attendance verification status and event credits earned. |
| `PATCH` | `/api/student/registrations/:registrationId/cancel` | `student` | Cancels own registration (decrements `registeredCount` atomically if previously approved); blocked after attendance/credits. |
| `GET` | `/api/student/tasks` | `student` | Lists tasks assigned to caller. |
| `PATCH` | `/api/student/tasks/:taskId/status` | `student` | Updates own task status (`assigned`, `in_progress`, `completed`) + optional `completionNote`. |
| `GET` | `/api/student/attendance` | `student` | Lists attendance records showing `status`, `verificationStatus` (`marked` vs `verified`), `hoursServed`, and `netCreditsEarned`. |
| `GET` | `/api/student/credits` | `student` | Paginated immutable `CreditTransaction` ledger + summary (`totalCredits`, `totalEarned`, `totalReversed`). |
| `GET` | `/api/student/certificates` | `student` | Lists certificates issued to caller (`issued` and `revoked`). |
| `GET` | `/api/student/certificates/:certificateId/pdf` | `student` | Downloads deterministic PDF for owned `issued` certificate (rejects revoked / tampered / unowned). |

## 6. NGO Organizer Endpoints (`/api/ngo`)

All routes enforce `requireAuth` and `requireRole('ngo')`; event/task/attendance/certificate routes enforce `event.ngoUserId` ownership.

| Method | Path | Description |
| --- | --- | --- |
| `GET` / `PATCH` | `/api/ngo/profile` | Views or updates `authorizedSignatoryName`, `authorizedSignatoryDesignation`, contact, website, address, and mission. |
| `POST` / `GET` | `/api/ngo/events` | Creates (`draft` or `published`) or lists owned events. |
| `GET` / `PATCH` | `/api/ngo/events/:eventId` | Views event stats/details or updates mutable event fields (locks credit rules once credits issue). |
| `PATCH` | `/api/ngo/events/:eventId/{publish,start,complete,cancel}` | State transitions (`cancel` requires `cancellationReason` and cascades to active registrations). |
| `GET` | `/api/ngo/events/:eventId/registrations` | Lists applicants for owned event. |
| `PATCH` | `/api/ngo/registrations/:registrationId/{approve,reject}` | Atomically increments `registeredCount` on approval within `maxVolunteers`; rejects with mandatory reason. |
| `POST` / `GET` | `/api/ngo/events/:eventId/tasks` | Creates (for approved volunteer only) or lists tasks for owned event. |
| `PATCH` / `DELETE` | `/api/ngo/tasks/:taskId` | Edits, reassigns (approved volunteer), or deletes task. |
| `GET` / `POST` | `/api/ngo/events/:eventId/attendance` | Lists approved roster with attendance/credits or marks attendance (`verificationStatus: 'marked'`). |
| `PATCH` | `/api/ngo/attendance/:attendanceId/verify` | Verifies attendance (`status: 'present'` awards immutable ledger credits; reversing credited/certified attendance to `absent`/`excused` requires `reversalReason` and automatically reverses credits & revokes any issued certificate). |
| `GET` | `/api/ngo/events/:eventId/credits` | Event credit summary and transaction ledger. |
| `GET` | `/api/ngo/events/:eventId/certificates` | Lists certificates issued for owned completed event. |
| `GET` | `/api/ngo/events/:eventId/certificates/eligibility` | Previews per-participant eligibility and NGO signatory authorization status. |
| `POST` | `/api/ngo/events/:eventId/certificates/issue` | Issues single certificate (`403` if `certificateIssuanceAuthorized === false`). |
| `POST` | `/api/ngo/events/:eventId/certificates/bulk-issue` | Bulk-issues certificates to all currently eligible volunteers (`403` if NGO signatory suspended). |
| `PATCH` | `/api/ngo/certificates/:certificateId/revoke` | Revokes an issued certificate with mandatory `reason`. |
| `GET` | `/api/ngo/certificates/:certificateId/pdf` | Downloads PDF for owned event's `issued` certificate. |

## 7. Public Certificate Verification (`/api/certificates`)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/certificates/verify/:certificateCode` | Public (`certificateVerifyLimiter`) | Validates HMAC `verificationHash` and returns sanitized verification status (`issued` -> valid, `revoked` -> revoked with reason, missing -> `404`, tampered -> invalid integrity). |
