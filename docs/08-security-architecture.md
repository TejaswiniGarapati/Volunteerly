# Security Architecture & Threat Mitigations

## 1. Authentication & Session Security

- **Password Hashing**: Uses `bcryptjs` (salt factor 10). Temporary onboarding passwords expire automatically (`tempPasswordExpiresAt`), cannot be reused (`tempPasswordUsed`), and enforce immediate password rotation (`mustChangePassword: true`) before portal access.
- **Session Revocation**: `User.tokenVersion` is embedded inside every JWT; changing a password or reissuing temporary credentials increments `tokenVersion`, immediately invalidating older sessions across devices.
- **Cookie & Transport Controls**: JWT is stored in an `httpOnly`, `sameSite` cookie (`volunteerly_token`). Bearer tokens are also supported safely for API clients.

## 2. CSRF, CORS & Security Headers (`backend/middleware/security.ts`)

- **Origin Guard (`csrfOriginGuard`)**: State-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) verify `Origin` or `Referer` against allowed hosts (`APP_URL` and server host), blocking cross-origin forgery and spoofed `X-Forwarded-Host` attacks.
- **HTTP Headers (`createSecurityHeadersMiddleware`)**: Sets strict Content-Security-Policy (`default-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and disables `X-Powered-By`.

## 3. Role-Based Access Control (RBAC) & Ownership Isolation

- Role (`student`, `ngo`, `admin`) and approval status (`approved`) are loaded fresh from MongoDB inside `requireAuth` — never trusted from client headers or stale request bodies.
- NGO endpoints enforce strict resource ownership (`event.ngoUserId === req.authUser._id`) across event editing, registration review, task CRUD, attendance marking/verification, credit summaries, certificate issuance, PDF downloads, and revocations.
- Student endpoints filter strictly by `req.authUser._id` and lock identity fields (`fullName`, `institution`, `studentRollNumber`, `documents`, `totalCredits`).

## 4. Private Document Protection

- Uploaded registration documents (max 5 MB, restricted MIME types) are stored on Cloudinary with `access_mode: 'authenticated'`.
- `cloudinaryPublicId` is stripped from student/NGO self-service responses; only authenticated Admins can stream previews via `/api/admin/verifications/:userId/documents/:docId/preview`.

## 5. Tamper-Evident Certificates & Safe PDF Generation

- **HMAC-SHA256 Signing**: `computeCertificateVerificationHash()` signs `certificateCode | eventId | studentUserId | ngoUserId | attendanceId | registrationId | hoursServed | creditsEarned | issuedAt | signatoryName | signatoryDesignation` using `CERTIFICATE_SIGNING_SECRET` (or `JWT_SECRET`, minimum 16 characters). Verification uses `crypto.timingSafeEqual`.
- **On-Demand Deterministic PDFs (`certificatePdfService.ts`)**: Built with pure-JS `pdf-lib` using only immutable database snapshot fields (never frontend payload text), strips control/non-WinAnsi characters, rejects revoked or hash-invalid records, and responds with `Content-Type: application/pdf`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, and sanitized `Content-Disposition: attachment` filenames.

## 6. Immutable Audit & Financial-Style Ledgers

- `AuditLog`, `CreditTransaction`, and `Certificate` snapshot fields enforce Mongoose pre-hooks blocking `updateOne`, `updateMany`, `findOneAndUpdate` (except controlled certificate revocation), `replaceOne`, `deleteOne`, `deleteMany`, and `bulkWrite`.
- Attendance corrections to `absent` or `excused` after credit/certificate issuance execute safe compensating/transactional steps: append a negative `CreditTransaction` (`type: 'reversal'`), reconcile `StudentProfile.totalCredits`, auto-revoke any issued `Certificate`, notify the student, and log to `AuditLog`.

## 7. Rate Limiting & Log Sanitization

- `express-rate-limit` protects `/api/auth/login`, `/api/auth/admin-bootstrap`, `/api/auth/register/*`, `/api/auth/resubmit-documents`, `/api/health`, and `/api/certificates/verify/:certificateCode`.
- `errorHandler.ts` strips stack traces in production and redacts secret patterns (`API keys`, `Bearer` tokens, MongoDB URIs) from logs and error responses.
