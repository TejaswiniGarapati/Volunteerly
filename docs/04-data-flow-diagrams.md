# Data Flow Diagrams (DFD)

## 1. Context Diagram (Level 0 DFD)

```mermaid
flowchart LR
    Student[Student Volunteer]
    NGO[NGO Organizer]
    Admin[Administrator]
    Verifier[Public Certificate Verifier]

    System((VOLUNTEERLY\nPlatform Core))

    Cloudinary[(Cloudinary\nPrivate Document Vault)]
    SMTP[(SMTP Mail Server)]
    MCAData[(Official MCA CSV/JSON\nDataset Export)]

    Student -->|Registration, Proofs, Applications, Task Updates| System
    System -->|Verified Hours, Credit Ledger, Certificate PDF| Student

    NGO -->|Legal Proofs, Events, Attendance, Signatory, Cert Actions| System
    System -->|Roster, Credit Summaries, Certificate PDF| NGO

    Admin -->|Review Decisions, Manual Registry Evidence, Signatory Hold| System
    System -->|Verification Queue, Private Previews, AuditLogs| Admin

    Verifier -->|Certificate Code| System
    System -->|Signed Validity / Revocation Status| Verifier

    System <-->|Authenticated Upload & Retrieval| Cloudinary
    System -->|Credentials & Alerts| SMTP
    MCAData -->|Admin Batch Import| System
```

## 2. Level-1 Data Flow Diagram

```mermaid
flowchart TB
    Admin[Admin]
    NGO[NGO]
    Student[Student]
    Public[Public Verifier]

    P1((1.0 Onboarding &\nVerification))
    P2((2.0 Event &\nRegistration Ops))
    P3((3.0 Attendance &\nCredit Ledger))
    P4((4.0 Certificate &\nPDF Engine))

    D1[(Users & Profiles)]
    D2[(VerificationLogs &\nMCA Snapshots)]
    D3[(Events, Registrations\n& Tasks)]
    D4[(Attendance &\nCreditTransactions)]
    D5[(Certificates &\nAuditLogs)]

    Student -->|Signup + Proofs| P1
    NGO -->|Signup + Signatory + Proofs| P1
    Admin -->|Manual Check + Decision + Signatory Governance| P1
    P1 <--> D1
    P1 <--> D2
    P1 -->|Audit Trail| D5

    NGO -->|Create / Transition Events| P2
    Student -->|Discover / Apply / Update Tasks| P2
    P2 <--> D3
    P2 -->|Audit Trail| D5

    NGO -->|Mark & Verify Attendance| P3
    D3 -->|Approved Registration Check| P3
    P3 <--> D4
    P3 -->|Update Total Balance| D1
    P3 -->|Attendance Reversal Triggers Revoke| P4

    NGO -->|Issue / Bulk-Issue / Revoke| P4
    D1 -->|Verify NGO Signatory Authorized| P4
    D4 -->|Verified Hours & Net Credits > 0| P4
    P4 <--> D5
    Public -->|Code Lookup| P4
    P4 -->|PDF / Integrity Result| Student
    P4 -->|PDF| NGO
```
