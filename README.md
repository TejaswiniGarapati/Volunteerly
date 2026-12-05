# VOLUNTEERLY

> Verified Student Volunteer, NGO Coordination, Attendance Credit Ledger, and Tamper-Evident Certificate Platform.

---

## 1. Project Overview

**VOLUNTEERLY** connects verified college student volunteers, verified non-governmental organizations (NGOs), and platform administrators inside an auditable, role-governed workflow. The platform prevents unverified volunteer claims by binding account onboarding, event approvals, task execution, attendance verification, append-only credit ledgers, and HMAC-signed PDF certificates into a single source of truth.

## 2. Architecture Summary

VOLUNTEERLY runs as a unified full-stack TypeScript application:
- **Backend Server (`backend/server.ts`)**: Express API server with Helmet security headers, cookie/Bearer JWT authentication, CSRF origin validation, rate limiters, Multer file upload validation, Mongoose ODM connected to MongoDB Atlas, and role-segmented routes under `/api/*`.
- **Frontend SPA (`frontend/`)**: React 19 + TypeScript + Tailwind CSS v4 portal application served via Vite middleware in development and prebuilt static assets (`dist/`) in production.
- **Document & Notification Integrations**: Private authenticated file storage via **Cloudinary**, transactional onboarding/notification dispatch via **Nodemailer** SMTP, and deterministic server-side PDF rendering via **pdf-lib**.

## 3. Tech Stack

| Layer | Technology |
| --- | --- |
| Frontend UI | React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons |
| Backend Runtime | Node.js, Express 4, `tsx`, `esbuild` |
| Database & ODM | MongoDB Atlas, Mongoose 9 |
| Authentication & Crypto | JWT (`jsonwebtoken`), `bcryptjs`, Node `crypto` (HMAC-SHA256, `timingSafeEqual`) |
| Document Storage | Cloudinary (`access_mode: 'authenticated'`) + Multer memory storage |
| PDF Generation | `pdf-lib` (pure JavaScript, deterministic server-side rendering) |
| Email Transport | Nodemailer (SMTP) |
| Test Runner | Node.js native test runner (`node:test` via `tsx --test`) |

## 4. User Roles & Permissions

- **Administrator (`admin`)**: Bootstrapped once via `ADMIN_BOOTSTRAP_KEY`. Reviews student & NGO verification queues, previews private proofs securely, logs manual official-source verification evidence, imports/rolls back official MCA CSV/JSON dataset snapshots, governs NGO signatory authorization (`certificateIssuanceAuthorized`), approves/rejects/requests extra documents, reissues temporary credentials, and audits `AuditLog` trails.
- **NGO Organizer (`ngo`)**: Registers with legal credentials and authorized signatory details. Once verified & approved, manages organization/signatory profile, creates and transitions volunteering events (`draft -> published -> ongoing -> completed | cancelled`), approves/rejects student applicants atomically within capacity, assigns tasks, marks and verifies volunteer attendance, reviews event credit summaries, and issues/revokes/downloads certificates.
- **Student Volunteer (`student`)**: Registers with institutional ID/bonafide proofs. Once approved, updates non-verified profile fields, discovers published events, submits/cancels applications, tracks assigned tasks, views marked vs. verified attendance hours, audits credit ledger transactions, downloads issued certificates, and manages notifications.

## 5. Core Features by Portal

- **Public Portal**: Landing overview, health indicator panel (`GET /api/health`), and Public Certificate Verification (`/verify` & `/verify/:certificateCode`) showing authentic vs. revoked vs. tampered/not-found certificate status.
- **Student Portal**: Overview dashboard (verified hours, credit balance, approved events, completed tasks), Event Discovery (keyword, category, location, skill, remote/on-site, open spots, sorting), My Registrations, My Tasks, Attendance & Verified Hours (clearly separating `verified` vs. `marked` unverified hours), Append-only Credits & Ledger, My Certificates (PDF download & public verification links), Edit Profile, and Notification Bell.
- **NGO Portal**: Operations Dashboard, Event Creation & Lifecycle Management, Volunteer Applicant Queue, Task Allocation & Progress, Attendance Roster (`mark` -> `verify` workflow), Event Credit Summary, Certificate Management (individual issue, bulk issue, PDF download, revocation with mandatory reason), Organization & Authorised Signatory Settings, and Notification Bell.
- **Admin Portal**: Verification Queue (students & NGOs), Private Document Preview proxy, Official-Source NGO Verification Workbench (Manual Official-Source Verification + Optional MCA Snapshot Lookup), NGO Signatory Governance (enable/suspend certificate issuance), MCA CSV/JSON Dataset Snapshot Importer & Rollback, Append-only Audit Log Explorer, System Diagnostics (`GET /api/admin/health`), and Notification Bell.

## 6. NGO Verification Policy — Manual Official-Source Verification Only

VOLUNTEERLY **does not require** external government API credentials (`NGO_DARPAN_API_*`, `FCRA_API_*`, etc. are not required and live NGO Darpan / FCRA / State Society scraping is intentionally disabled).
- Startup never blocks on government registry credentials.
- NGOs submit legal identifiers (CIN for Section 8 Companies, Society/Trust registration IDs, NGO Darpan ID, optional FCRA details) and private supporting proofs.
- Administrators manually verify applicants against official government portals (MCA, NGO Darpan, State Registrar of Societies, Charity Commissioner / Sub-Registrar, MHA FCRA Online) and record mandatory reference numbers, evidence, and remarks via `POST /api/admin/verifications/:userId/ngo-log` before approving.
- For Section 8 Companies, administrators may optionally import authentic official MCA Company Master Data CSV/JSON snapshots (`AdminVerificationDashboard` -> MCA Snapshot Importer) or configure optional `data.gov.in` parameters as non-live verification aids; snapshot matches never auto-approve NGOs.

## 7. Certificate Governance, Signatory Controls & Integrity

- **Authorised Signatory Governance**: Every NGO profile stores `authorizedSignatoryName`, `authorizedSignatoryDesignation`, and `certificateIssuanceAuthorized` (default `true`). Both NGO registration and `PATCH /api/ngo/profile` manage signatory details, while Administrators can authorize or suspend certificate issuance (`PATCH /api/admin/verifications/:userId/signatory`) with mandatory suspension reasons, audit logs, and notifications. Suspended NGOs are blocked (`HTTP 403`) from issuing new individual or bulk certificates while historical records stay intact.
- **Deterministic Issuance**: Certificates (`VOL-CERT-YYYY-NNNNNN`) require a `completed` event, approved registration, `present` + `verified` attendance (`hoursServed > 0`), positive net active ledger credits, authorized NGO signatory (`certificateIssuanceAuthorized !== false` and non-empty signatory fields), and duplicate prevention via unique `{eventId, studentUserId}` index.
- **Cryptographic Tamper Detection**: Every certificate stores an HMAC-SHA256 `verificationHash` bound to certificate code, entity IDs, verified hours/credits, issue timestamp, and signatory snapshot fields, checked via constant-time comparison (`timingSafeEqual`) during public verification and PDF download.
- **Automatic Consistency Revocation**: Reversing verified attendance to `absent`/`excused` or reversing credits automatically revokes any issued certificate, logs an `AuditLog` entry, notifies the student, and flips public verification to `revoked`.

## 8. Verified vs. Unverified Hours & Immutable Ledger

- **Strict Separation**: Marking attendance (`verificationStatus: 'marked'`) logs preliminary attendance without awarding credits or incrementing `totalHoursServed`. Only `verificationStatus: 'verified'` + `status: 'present'` triggers `calculateVolunteerCredits()` (`per_event` or capped `per_hour`), appends a `CreditTransaction` (`type: 'earned'`), reconciles `StudentProfile.totalCredits`, and counts toward Student Dashboard Verified Hours.
- **Immutable Collections**: `AuditLog`, `CreditTransaction`, and `Certificate` snapshot fields are locked by Mongoose pre-hooks against modification, replacement, and deletion (with only controlled revocation status fields mutable on `Certificate`).

## 9. Repository Structure

```text
.
├── backend/
│   ├── config/          # env.ts, db.ts, cloudinary.ts, mailer.ts
│   ├── controllers/     # auth, admin, student, event, ngoProfile, certificate, notification, health, mcaDataset
│   ├── middleware/      # auth, rateLimit, security, upload, errorHandler, asyncHandler
│   ├── models/          # 15 Mongoose schemas (User, Profiles, Events, Attendance, Credits, Certificates, Logs)
│   ├── routes/          # 8 Express routers under /api/*
│   ├── scripts/         # demoSafety.ts, seedDemo.ts, resetDemo.ts
│   ├── services/        # certificate, certificatePdf, credit, mcaDataset, mcaRegistry + verification adapters
│   ├── utils/           # credentials, creditCalculator, eventLifecycle, sanitize, transaction, verificationPolicy
│   └── server.ts        # Express entry point (port 3000)
├── frontend/
│   └── src/
│       ├── components/  # Portals (Student, NGO, Admin), AuthViews, Certificate views, NotificationBell, Panels
│       ├── context/     # AuthContext.tsx
│       ├── services/    # api.ts (typed REST client)
│       └── App.tsx      # Navigation & view orchestration
├── docs/                # Detailed architecture, ER, Use Case, DFD, Sequence, API & security guides (01–10)
├── tests/               # 14 automated unit, domain, PDF, API, security & E2E test suites
├── .env.example         # Documented environment variables (no secrets)
├── package.json         # Scripts and dependencies
└── vite.config.ts       # Vite + Tailwind v4 configuration
```

## 10. Prerequisites

- **Node.js**: v20+ (tested cleanly with Node 22)
- **MongoDB Atlas**: Primary database cluster URI (`MONGODB_URI`, dbName `volunteerly`)
- **Cloudinary Account**: Private document storage credentials
- **SMTP Server**: Email delivery credentials for onboarding & notifications

## 11. Environment Variables Reference

Copy `.env.example` to `.env` (never commit `.env` to source control):

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | No (3000) | Express server port |
| `NODE_ENV` | Yes | `development` or `production` |
| `APP_URL` | Yes | Canonical public URL used for origin checks, email links, and certificate verification URLs |
| `MONGODB_URI` | Yes | MongoDB Atlas connection string (`dbName: 'volunteerly'`) |
| `JWT_SECRET` | Yes | Signing key for JWT auth cookies (>= 16 chars) |
| `CERTIFICATE_SIGNING_SECRET` | No | Optional dedicated HMAC-SHA256 secret for certificates (falls back to `JWT_SECRET`; >= 16 chars if set) |
| `ADMIN_BOOTSTRAP_KEY` | Yes | One-time secret for initializing the sole bootstrap Admin |
| `CLOUDINARY_CLOUD_NAME` | Yes | Cloudinary cloud identifier for private proofs |
| `CLOUDINARY_API_KEY` | Yes | Cloudinary server API key |
| `CLOUDINARY_API_SECRET` | Yes | Cloudinary server API secret |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Yes | Nodemailer SMTP credentials |
| `DATA_GOV_IN_API_KEY`, `DATA_GOV_IN_MCA_RESOURCE_ID` | No | Optional data.gov.in MCA resource config (not required at startup) |
| `ALLOW_DEMO_SEED`, `DEMO_MONGODB_URI` | No | Opt-in non-production demo database target (`*_demo` database name only) |

## 12. Local Development Setup

```bash
npm install
cp .env.example .env
# Populate required variables in .env
npm run dev
```

The Express backend and Vite frontend middleware serve together on `http://localhost:3000`.

## 13. Production Build & Startup

```bash
npm run lint
npm test
npm run build
NODE_ENV=production npm start
```

`npm run build` compiles the Vite frontend into `dist/` and bundles `backend/server.ts` with `esbuild` into `build/server.mjs`.

## 14. Synthetic Demo Dataset (`seed:demo` & `demo:reset`)

Both `backend/scripts/seedDemo.ts` and `backend/scripts/resetDemo.ts` enforce **four hard safety guards** before opening any database connection:
1. `NODE_ENV` must **not** equal `'production'`.
2. `ALLOW_DEMO_SEED` must strictly equal `'true'`.
3. `DEMO_MONGODB_URI` must be configured and target an explicit database name ending in `_demo` (e.g. `.../volunteerly_demo`).
4. `DEMO_MONGODB_URI` must **never** match or target the same host/database path as `MONGODB_URI`.

All seeded accounts use synthetic `@demo.volunteerly.local` emails, dynamically `bcrypt`-hashed passwords (via `DEMO_SEED_PASSWORD` or generated at runtime), synthetic NGOs across registration types, all **15** volunteering event categories, marked vs. verified attendance hours, positive + reversal credit ledger rows, HMAC-signed issued & revoked certificates, verification logs, notifications, and audit logs.

```bash
# Seed synthetic demo database
ALLOW_DEMO_SEED=true DEMO_MONGODB_URI="mongodb://localhost:27017/volunteerly_demo" npm run seed:demo

# Selectively remove demo-seeded records only
ALLOW_DEMO_SEED=true DEMO_MONGODB_URI="mongodb://localhost:27017/volunteerly_demo" npm run demo:reset
```

## 15. Testing & Verification

```bash
npm run lint   # TypeScript typechecking (tsc --noEmit)
npm test       # Runs all suites under tests/*.test.ts
npm run build  # Full Vite frontend + esbuild backend verification
```

## 16. Security Architecture Summary

- HTTP-only `SameSite` JWT cookies + `tokenVersion` session invalidation on password rotation/reissue
- Server-derived RBAC (`requireAuth`, `requireRole`, `event.ngoUserId` ownership checks)
- CSRF Origin/Host check (`csrfOriginGuard`) + Helmet security headers
- Rate limiting on bootstrap, auth, resubmission, health, and public certificate verification
- Authenticated Cloudinary assets proxied securely via backend authorization checks
- Pure-JS `pdf-lib` certificate rendering with control-character sanitization and `X-Content-Type-Options: nosniff` + `Content-Disposition: attachment`

## 17. API Overview

See `/docs/06-api-reference.md` for complete request/response schemas across:
- `/api/health`
- `/api/auth/*`
- `/api/admin/*`
- `/api/student/*`
- `/api/events/*`
- `/api/ngo/*`
- `/api/certificates/*`
- `/api/notifications/*`

## 18. Documentation Index

1. [`docs/01-system-architecture.md`](docs/01-system-architecture.md) — System Architecture & Topology
2. [`docs/02-database-schema-and-er.md`](docs/02-database-schema-and-er.md) — MongoDB Collections, Indexes & ER Diagram
3. [`docs/03-use-cases-and-roles.md`](docs/03-use-cases-and-roles.md) — Roles, Permissions & Use Case Diagram
4. [`docs/04-data-flow-diagrams.md`](docs/04-data-flow-diagrams.md) — Context & Level-1 Data Flow Diagrams
5. [`docs/05-workflow-sequences.md`](docs/05-workflow-sequences.md) — End-to-End Sequence Diagrams
6. [`docs/06-api-reference.md`](docs/06-api-reference.md) — Complete REST API Reference
7. [`docs/07-ngo-verification-and-signatory-governance.md`](docs/07-ngo-verification-and-signatory-governance.md) — NGO Verification & Signatory Governance
8. [`docs/08-security-architecture.md`](docs/08-security-architecture.md) — Security Controls & Threat Mitigations
9. [`docs/09-testing-deployment-and-demo-data.md`](docs/09-testing-deployment-and-demo-data.md) — Testing, Deployment Checklist & Demo Data
10. [`docs/10-user-guides.md`](docs/10-user-guides.md) — Portal User & Public Verifier Guides

## 19. Release Status

Prepared for release readiness with complete modular portals, manual official-source NGO verification, authorized signatory governance, immutable audit/credit/certificate guarantees, synthetic `_demo` data tooling, and full documentation.
