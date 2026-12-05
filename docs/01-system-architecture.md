# System Architecture

## 1. High-Level Topology

VOLUNTEERLY uses a single-process full-stack Node.js + Express architecture (`backend/server.ts`) paired with a React 19 + TypeScript SPA (`frontend/`). In development, Express mounts Vite middleware (`vite.middlewares`); in production, Express serves precompiled static assets from `dist/` and API routes from `/api/*`.

```mermaid
flowchart TB
    Browser[Web Client\nReact 19 + Tailwind CSS v4]
    Express[Express Server\nPort 3000 + Helmet + CSRF + RateLimit]
    Vite[Vite Dev Middleware / Static dist]
    AuthCtrl[Controllers Layer\nAuth / Admin / Student / NGO / Event / Cert / Notification]
    Services[Domain Services\nCertificate / PDF / Credit / Verification / MCA Dataset]
    Mongo[(MongoDB Atlas\n15 Mongoose Collections)]
    Cloudinary[(Cloudinary Private Storage\nAuthenticated Proofs)]
    SMTP[(SMTP Mailer\nNodemailer)]
    MCAFile[(Official MCA CSV/JSON Export\nAdmin Snapshot Upload)]

    Browser -->|HTTPS / Cookies + Bearer JWT| Express
    Express -->|SPA Assets| Vite
    Express -->|/api/*| AuthCtrl
    AuthCtrl --> Services
    Services --> Mongo
    AuthCtrl --> Mongo
    Services -->|Private Document Upload / Fetch| Cloudinary
    Services -->|Credential & Alert Emails| SMTP
    MCAFile -->|Admin Upload| Services
```

## 2. Backend Module Layout

- **Entry & Configuration (`backend/server.ts`, `backend/config/`)**:
  - `env.ts`: Loads and exposes runtime configuration without requiring government API credentials.
  - `db.ts`: Manages MongoDB Atlas connectivity (`dbName: 'volunteerly'`) and health diagnostics.
  - `cloudinary.ts` & `mailer.ts`: Optional-safe service integrations reporting live readiness to `/api/health` and `/api/admin/health`.
- **Middleware (`backend/middleware/`)**:
  - `security.ts`: CSP, XSS/Frame/NoSniff headers (`createSecurityHeadersMiddleware`), strict `isAllowedOrigin` + `csrfOriginGuard`.
  - `auth.ts`: `requireAuth`, `requireAuthAllowPasswordChange`, `requireRole(...)`, `requireDatabaseReady`. Validates JWT, database user approval status, and `tokenVersion`.
  - `rateLimit.ts`: Endpoint-specific rate limiters for login, bootstrap, registration, resubmission, health, and public certificate verification.
  - `upload.ts`: Multer memory storage filters enforcing MIME/extension and file size caps for verification documents (5 MB, max 5 files) and MCA datasets (25 MB CSV/JSON).
  - `errorHandler.ts`: Secret-redacting error formatting and log sanitization.
- **Services (`backend/services/`)**:
  - `certificateService.ts`: Eligibility verification, atomic sequential code allocation, HMAC-SHA256 signing & constant-time verification, bulk issuance, and automatic consistency revocation.
  - `certificatePdfService.ts`: Pure-JS `pdf-lib` deterministic A4 certificate generator reading exclusively from persisted certificate snapshots.
  - `creditService.ts`: Idempotent credit calculation (`per_event` / `per_hour`), append-only ledger writes, linked reversals, and `StudentProfile.totalCredits` reconciliation.
  - `mcaDatasetService.ts` & `mcaRegistryService.ts`: Official MCA CSV/JSON batch staging, validation, non-destructive upsert, rollback, and field-level comparison.
  - `verification/*`: Pluggable registry verification adapters and `verificationOrchestrator.ts` routing NGO types to manual official-source review workflows.

## 3. Frontend Module Layout (`frontend/src/`)

- `App.tsx`: Public overview, navigation, role-based portal routing, and `/verify/:certificateCode` deep-link handler.
- `context/AuthContext.tsx`: Authenticated session state (`/api/auth/me`), login/logout, password rotation gating, and session refresh.
- `services/api.ts`: Typed fetch client handling credentials, CSRF headers, and PDF blob downloads.
- `components/`:
  - `AuthViews.tsx`: Role registration forms (including NGO authorized signatory fields), login, forced initial password change, and document resubmission.
  - `StudentPortal.tsx` & `StudentCertificatesSection.tsx`
  - `NgoPortal.tsx` & `NgoCertificateManagement.tsx`
  - `AdminVerificationDashboard.tsx` & `McaDatasetImportPanel.tsx`
  - `CertificateVerificationView.tsx`, `NotificationBell.tsx`, `HealthStatusPanel.tsx`
