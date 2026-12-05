# Testing, Deployment & Demo Data Guide

## 1. Automated Test Suite (`npm test`)

VOLUNTEERLY uses Node's native test runner (`tsx --test tests/*.test.ts`). Current test suites cover:

| Test File | Coverage Area |
| --- | --- |
| `tests/verificationAdapters.test.ts` | Official-source adapter validation, error sanitization, MCA format & snapshot matching, manual-only NGO Darpan / FCRA / State Society policies. |
| `tests/verificationApi.test.ts` | Multi-type NGO registration, RBAC, standardized verification logging, admin approval gate. |
| `tests/mcaDatasetImport.test.ts` | Official MCA CSV/JSON batch upload, SHA-256 deduplication, rollback, and lookup. |
| `tests/securityAndAuditFixes.test.ts` | CSRF origin checks, spoofed host rejection, Cloudinary proxy RBAC, immutable hooks. |
| `tests/step4Domain.test.ts` | Event, Registration, Task, Attendance, CreditTransaction invariants, lifecycle rules, credit math. |
| `tests/step4Api.test.ts` | Student & NGO APIs, atomic capacity approvals, concurrent credit issuance/reversals. |
| `tests/step4FrontendApi.test.ts` | Typed frontend `api.ts` integration across portals. |
| `tests/step4E2E.test.ts` | Full Student + NGO + Admin end-to-end API flow and negative authorization checks. |
| `tests/certificateDomain.test.ts` | Certificate eligibility, sequential `VOL-CERT-YYYY-NNNNNN`, HMAC integrity, duplicate locks, immutability, revocation. |
| `tests/certificatePdf.test.ts` | `pdf-lib` PDF rendering, text & filename sanitization, download headers, revoked rejection. |
| `tests/certificateApi.test.ts` | NGO issue/bulk-issue/revoke/PDF, student listing/PDF, signatory governance `403`, public rate-limited verification. |
| `tests/certificateFrontend.test.ts` | SSR & interactive validation for `NgoCertificateManagement`, `StudentCertificatesSection`, `CertificateVerificationView`. |
| `tests/phase6Remediation.test.ts` | Automatic certificate revocation upon attendance reversal, Notification RBAC & pagination. |
| `tests/demoSeedAndFinalisation.test.ts` | Four `_demo` safety guards, 15-category seed coverage, bcrypt hashes, verified/unverified hours separation, HMAC certificates, selective `demo:reset`. |

## 2. Production Deployment Checklist

1. **Provision Managed Dependencies**:
   - MongoDB Atlas cluster with `MONGODB_URI` (uses database name `volunteerly`).
   - Cloudinary account with credentials for private document uploads.
   - SMTP relay credentials for Nodemailer email dispatch.
2. **Configure Secrets (`env`)**:
   - Set `NODE_ENV=production`, `APP_URL=https://your-domain.example`, strong random `JWT_SECRET` (>= 32 chars), optional dedicated `CERTIFICATE_SIGNING_SECRET`, and strong `ADMIN_BOOTSTRAP_KEY`.
   - Ensure `ALLOW_DEMO_SEED` is omitted or `false` in production.
3. **Build & Verify**:
   ```bash
   npm ci
   npm run lint
   npm test
   npm run build
   ```
4. **Start Production Server**:
   ```bash
   NODE_ENV=production PORT=3000 npm start
   ```
5. **Bootstrap First Administrator**:
   - Navigate to `/api/auth/bootstrap-status` or open the Admin Sign-In view when no Admin exists, then supply `ADMIN_BOOTSTRAP_KEY`.

## 3. Synthetic Demo Data (`seed:demo` & `demo:reset`)

Demo scripts target an **isolated non-production database whose name ends in `_demo`**.

### Required Safety Environment
```bash
export NODE_ENV=development
export ALLOW_DEMO_SEED=true
export DEMO_MONGODB_URI="mongodb+srv://<user>:<pass>@<cluster>/volunteerly_demo?retryWrites=true&w=majority"
export DEMO_SEED_PASSWORD="<strong-synthetic-demo-password>" # optional; generates runtime password if omitted
```

### Commands
- **Seed**: `npm run seed:demo` (idempotent; skips cleanly if synthetic demo admin already exists)
- **Reset**: `npm run demo:reset` (selectively deletes `@demo.volunteerly.local` users, events, registrations, tasks, attendance, notifications, verification logs, demo MCA snapshots, plus demo-scoped `CreditTransaction`, `Certificate`, and `AuditLog` entries via native driver delete only after passing all 4 safety checks)
