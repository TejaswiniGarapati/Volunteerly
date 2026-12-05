# Workflow Sequence Diagrams

## 1. NGO Verification & Onboarding Sequence (Manual Official-Source Policy)

```mermaid
sequenceDiagram
    actor NGO as NGO Applicant
    participant API as Express Auth/Admin API
    participant Cloud as Cloudinary (Private)
    participant Admin as Administrator
    participant DB as MongoDB Atlas
    participant Mail as SMTP Mailer

    NGO->>API: POST /api/auth/register/ngo (legal info, signatory, docs)
    API->>Cloud: Upload docs (access_mode: authenticated)
    API->>DB: Create User (pending), NgoProfile, VerificationLog (automated_precheck)
    API-->>NGO: 201 Pending Administrator Review

    Admin->>API: GET /api/admin/verifications?role=ngo
    Admin->>API: GET /api/admin/verifications/:id/documents/:docId/preview
    API->>Cloud: Stream private proof asset (admin-authorized)
    Note over Admin: Admin verifies NGO manually on MCA / Darpan / State Portal<br/>(or optionally checks imported MCA snapshot)
    Admin->>API: POST /api/admin/verifications/:id/ngo-log (source, ref, evidence, remarks)
    API->>DB: Save VerificationLog + AuditLog
    Admin->>API: PATCH /api/admin/verifications/:id/approve
    API->>DB: Assign VOL-NGO-YYYY-NNNN, bcrypt tempPasswordHash, status=approved
    API->>Mail: Dispatch approval + temporary credentials email
    API->>DB: Create Notification + AuditLog
```

## 2. Event Registration, Attendance Verification & Immutable Credit Ledger

```mermaid
sequenceDiagram
    actor Student as Approved Student
    actor NGO as Approved NGO
    participant API as Event/Student/NGO API
    participant DB as MongoDB Atlas

    NGO->>API: POST /api/ngo/events + PATCH /publish
    Student->>API: POST /api/events/:eventId/register
    API->>DB: Create Registration (pending)
    NGO->>API: PATCH /api/ngo/registrations/:regId/approve
    API->>DB: Atomic $inc registeredCount (if < maxVolunteers) & Registration=approved

    NGO->>API: POST /api/ngo/events/:eventId/attendance (status=present, hours=4)
    API->>DB: Save Attendance (verificationStatus='marked', 0 credits issued)

    NGO->>API: PATCH /api/ngo/attendance/:attId/verify
    API->>DB: Set verificationStatus='verified'
    API->>DB: Calculate credits -> Append CreditTransaction (type='earned')
    API->>DB: Reconcile StudentProfile.totalCredits & create Notification + AuditLog
```

## 3. Certificate Issuance, Signatory Governance, PDF Rendering & Reversal Consistency

```mermaid
sequenceDiagram
    actor NGO as NGO Coordinator
    actor Public as Public Verifier / Student
    participant API as Certificate Controller & Services
    participant DB as MongoDB Atlas

    NGO->>API: POST /api/ngo/events/:eventId/certificates/issue
    API->>DB: Check event=completed, registration=approved, attendance=present+verified
    API->>DB: Check CreditTransaction net > 0 & NgoProfile.certificateIssuanceAuthorized=true
    alt Signatory Suspended or Missing
        API-->>NGO: 403 Forbidden (Issuance blocked)
    else Eligible
        API->>API: Allocate VOL-CERT-YYYY-NNNNNN & compute HMAC-SHA256 verificationHash
        API->>DB: Persist immutable Certificate snapshot + Notification + AuditLog
        API-->>NGO: 201 Certificate Issued
    end

    Public->>API: GET /api/certificates/verify/:certificateCode
    API->>DB: Load Certificate + verifyCertificateHashIntegrity (timingSafeEqual)
    API-->>Public: 200 Authentic (valid) / Revoked / Invalid Hash

    Public->>API: GET /api/student/certificates/:id/pdf (authorized owner)
    API->>API: Verify ownership, status=issued, HMAC integrity -> pdf-lib render
    API-->>Public: application/pdf attachment (sanitized text, nosniff headers)

    NGO->>API: PATCH /api/ngo/attendance/:attId/verify (correct to absent + reversalReason)
    API->>DB: Append negative CreditTransaction (reversal) + auto-revoke issued Certificate
```
