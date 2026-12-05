# NGO Verification & Authorised Signatory Governance

## 1. Official Policy: Manual Official-Source Verification

Government registries in India (**NGO Darpan / NITI Aayog**, **MHA FCRA Online**, **State Registrars of Societies**, and **Sub-Registrars / Charity Commissioners**) do not issue unrestricted public programmatic APIs for third-party portals. VOLUNTEERLY therefore enforces **manual official-source verification** by platform administrators:

- **No government API keys required**: `NGO_DARPAN_API_URL`, `NGO_DARPAN_API_KEY`, `FCRA_API_URL`, and `FCRA_API_KEY` are intentionally excluded from runtime dependencies and startup checks.
- **Pluggable Adapters (`backend/services/verification/`)**: `ngoDarpanService.ts`, `fcraRegistryService.ts`, `stateSocietyRegistryService.ts`, and `trustRegistryService.ts` perform offline identifier format validation and return `MANUAL_VERIFICATION_REQUIRED` with the exact official portal URL (`officialSourceUrl`) and verification checklist rather than performing unauthorized scraping.
- **Section 8 Companies (`mcaRegistryService.ts` + `mcaDatasetService.ts`)**:
  - Administrators can upload official MCA Company Master Data exports (`.csv` or `.json`, max 25 MB) downloaded from `mca.gov.in` / `data.gov.in` into the staging/active `McaDatasetImport` pipeline.
  - Matching against an imported snapshot produces `VERIFIED_MATCH` / `MISMATCH` metadata tagged explicitly with `verificationOrigin: 'imported_dataset_snapshot'` and `isLiveVerification: false` (never auto-approving an NGO).
  - Admins can also optionally configure `DATA_GOV_IN_API_KEY` and `DATA_GOV_IN_MCA_RESOURCE_ID` for periodic `data.gov.in` dataset lookups, or verify manually on `mca.gov.in`.

## 2. NGO Registration Types & Requirements

| Legal Type | Primary Identifier |
| --- | --- |
| `Section 8 Company` | 21-character Corporate Identification Number (CIN, e.g. `U85300MH2020NPL...`) |
| `Registered Society` | State Society Registration Number + State / District + Registering Authority |
| `Registered Trust` | Trust Deed / Sub-Registrar Registration Number + State / District |
| `NGO with NGO Darpan ID` | Unique Darpan ID (`XX/YYYY/NNNNNNN`) |
| `FCRA Registered Association` | MHA FCRA Registration Number + validity / category metadata |

## 3. Approval Gate (`backend/utils/verificationPolicy.ts`)

An NGO application **cannot be approved** until:
1. Legal documents have been uploaded and stored privately (`access_mode: 'authenticated'`).
2. An Administrator has reviewed the proofs and recorded at least one `VerificationLog` confirming official-source legitimacy (`verified` / `VERIFIED_MATCH` or audited manual review with `referenceNumber`, `referenceDetails`, `supportingEvidence`, `adminRemarks`, and `dateChecked`).

## 4. Authorised Signatory Governance

Certificates carry institutional authority only when issued under an explicit, authorized NGO signatory:
- **Profile Fields (`NgoProfile.ts`)**:
  - `authorizedSignatoryName` (defaults cleanly to `contactPersonName` if omitted at signup, editable via `PATCH /api/ngo/profile` or `PATCH /api/admin/verifications/:userId/signatory`)
  - `authorizedSignatoryDesignation` (e.g. `Program Director`, `General Secretary`, `Managing Trustee`)
  - `certificateIssuanceAuthorized` (`boolean`, default `true`)
- **Enforcement (`certificateService.ts`)**:
  - Single-issue (`POST /api/ngo/events/:eventId/certificates/issue`) and bulk-issue (`POST /api/ngo/events/:eventId/certificates/bulk-issue`) reject issuance with **HTTP 403** if `certificateIssuanceAuthorized === false`, and require non-empty signatory name & designation.
  - Every issued `Certificate` snapshot permanently freezes `signatoryName` and `signatoryDesignation` inside its **HMAC-SHA256 `verificationHash`** payload so later signatory edits cannot silently rewrite historical certificates.
- **Administrator Governance (`PATCH /api/admin/verifications/:userId/signatory`)**:
  - Admins can authorize or suspend certificate issuance and update signatory details.
  - Suspending issuance (`certificateIssuanceAuthorized: false`) requires a mandatory `reason`, appends an `AuditLog` (`ADMIN_NGO_SIGNATORY_UPDATED`), and dispatches an in-app `Notification` to the NGO.
