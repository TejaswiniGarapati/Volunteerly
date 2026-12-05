# Database Schema & Entity-Relationship Model

VOLUNTEERLY stores all platform state in MongoDB Atlas across **15 Mongoose collections**.

## 1. Entity-Relationship Diagram

```mermaid
erDiagram
    User ||--o| StudentProfile : "has"
    User ||--o| NgoProfile : "has"
    User ||--o{ Notification : "receives"
    User ||--o{ AuditLog : "actor / target"
    User ||--o{ Event : "organizes (ngoUserId)"
    NgoProfile ||--o{ VerificationLog : "audited by"
    McaDatasetImport ||--o{ McaDatasetRecord : "contains"
    Event ||--o{ Registration : "accepts"
    User ||--o{ Registration : "applies (studentUserId)"
    Event ||--o{ Task : "tracks"
    User ||--o{ Task : "assigned (assignedToStudentId)"
    Event ||--o{ Attendance : "logs"
    User ||--o{ Attendance : "recorded for"
    Attendance ||--o{ CreditTransaction : "triggers"
    Event ||--o{ Certificate : "awards"
    User ||--o{ Certificate : "earned by (studentUserId)"
    Attendance ||--|| Certificate : "backs"
    Registration ||--|| Certificate : "backs"

    User {
        ObjectId _id PK
        string email UK
        string role
        string uniquePlatformId UK
        string status
        number tokenVersion
        boolean isBootstrapAdmin
        boolean mustChangePassword
    }
    StudentProfile {
        ObjectId _id PK
        ObjectId userId FK
        string fullName
        string institutionNormalized
        string rollNumberNormalized
        number totalCredits
    }
    NgoProfile {
        ObjectId _id PK
        ObjectId userId FK
        string organizationName
        string registrationNumberNormalized UK
        string organizationType
        string authorizedSignatoryName
        string authorizedSignatoryDesignation
        boolean certificateIssuanceAuthorized
    }
    Event {
        ObjectId _id PK
        ObjectId ngoUserId FK
        string title
        string category
        string status
        date startDate
        date endDate
        number maxVolunteers
        number registeredCount
        string creditAwardMode
        number creditsOffered
        number maxCreditsPerEvent
    }
    Registration {
        ObjectId _id PK
        ObjectId eventId FK
        ObjectId studentUserId FK
        string status
        date registeredAt
    }
    Attendance {
        ObjectId _id PK
        ObjectId eventId FK
        ObjectId studentUserId FK
        string status
        string verificationStatus
        number hoursServed
    }
    CreditTransaction {
        ObjectId _id PK
        ObjectId studentUserId FK
        ObjectId eventId FK
        ObjectId attendanceId FK
        number credits
        string type
        ObjectId reversedTransactionId FK
    }
    Certificate {
        ObjectId _id PK
        string certificateCode UK
        ObjectId eventId FK
        ObjectId studentUserId FK
        ObjectId ngoUserId FK
        ObjectId attendanceId FK
        ObjectId registrationId FK
        string signatoryName
        string signatoryDesignation
        number hoursServed
        number creditsEarned
        string verificationHash
        string status
        string revocationReason
    }
```

## 2. Key Indexes & Integrity Constraints

| Collection | Key Indexes & Invariants |
| --- | --- |
| `users` | Unique `email`; partial unique `uniquePlatformId` (`$type: 'string'`); partial unique `isBootstrapAdmin: true` (guarantees at most 1 bootstrap admin); compound `{ role, status }`. |
| `studentprofiles` | Unique `userId`; compound unique `{ institutionNormalized, rollNumberNormalized }` preventing duplicate institutional roll numbers; requires `>= 1` authenticated proof document. |
| `ngoprofiles` | Unique `userId`; unique `registrationNumberNormalized`; stores `authorizedSignatoryName`, `authorizedSignatoryDesignation`, `certificateIssuanceAuthorized`. |
| `events` | Pre-validate hooks enforce `endDate > startDate`, `registrationDeadline <= endDate`, `maxCreditsPerEvent >= creditsOffered`, `registeredCount <= maxVolunteers`. |
| `registrations` | Unique compound `{ eventId, studentUserId }`; indexes on `{ eventId, status }` and `{ studentUserId, status, createdAt }`. |
| `tasks` | Indexes on `{ eventId, assignedToStudentId, status }` and `{ assignedToStudentId, status, createdAt }`. |
| `attendances` | Unique compound `{ eventId, studentUserId }`; pre-validate requires `hoursServed > 0` when `status === 'present'`, and `hoursServed === 0` when `absent`/`excused`. |
| `credittransactions` | **Immutable append-only** (blocks all Mongoose updates, replacements, deletions, `bulkWrite`). Partial unique `{ eventId, studentUserId, type }` for `type: 'earned'`; partial unique `{ reversedTransactionId }` for reversals. |
| `certificates` | **Immutable snapshot** (only `status: 'revoked'`, `revokedAt`, `revokedByUserId`, `revocationReason` allowed in controlled revocation updates; deletions/replacements blocked). Unique `certificateCode`, unique `{ eventId, studentUserId }`, indexed `verificationHash`. |
| `auditlogs` | **Immutable append-only** (blocks save-on-existing, updates, replacements, deletions, `bulkWrite`). |
| `mcadatasetimports` & `mcadatasetrecords` | Tracks official CSV/JSON batch SHA-256, dataset date, status (`staging`, `validating`, `active`, `superseded`, `failed`, `rolled_back`), unique `{ importId, cinNormalized }`, partial unique active CIN index. |
| `verificationlogs` | Tracks official-source checks, manual review references, standardized statuses (`VERIFIED_MATCH`, `MISMATCH`, `SOURCE_UNAVAILABLE`, `MANUAL_VERIFICATION_REQUIRED`), and remarks. |
| `counters` | Atomic sequence counters (`student_platform_id_YYYY`, `ngo_platform_id_YYYY`, `certificate_code_YYYY`). |
| `notifications` | Indexed by `{ recipientUserId, createdAt }`; tracks `isRead`, `type`, `relatedEntityId`. |
