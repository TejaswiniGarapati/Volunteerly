# User Guides

## 1. Platform Administrator Guide

1. **Initial Setup**: On first deployment, open Admin access and enter the server's `ADMIN_BOOTSTRAP_KEY` to create the sole Administrator account.
2. **Reviewing Applications (`Verification Queue`)**:
   - Filter by role (`Student` / `NGO`) and status (`Pending`, `More Docs Needed`, `Approved`, `Rejected`).
   - Click **Preview Proof** on uploaded documents to inspect private Cloudinary assets securely inside the modal.
3. **Manual Official-Source NGO Verification**:
   - Open the NGO application and click **Run Pre-Check / Snapshot Aid** if desired, or verify registration details manually against the official MCA, NGO Darpan, State Society, Trust, or MHA FCRA portal shown.
   - Open **Record Official-Source Verification Log**, choose the verification source, enter the official reference number, supporting evidence, remarks, and result (`Verified` / `Discrepancy Found`), then submit.
   - Once verified, click **Approve Application** to generate the `VOL-NGO-YYYY-NNNN` ID and dispatch temporary onboarding credentials.
4. **MCA Dataset Snapshots (Optional Section 8 Aid)**:
   - Under **MCA Snapshot Importer**, upload authentic `.csv` or `.json` Company Master Data exports from MCA / `data.gov.in` with official dataset date and source URL, or click **Rollback** on an active batch if needed.
5. **Signatory Governance**:
   - Under an approved NGO's **Certificate Signatory Governance** panel, update authorized signatory name/designation or toggle **Certificate Issuance Authorization** (suspending issuance requires an audit reason).

## 2. NGO Organizer Guide

1. **Onboarding & Profile**: Register with your legal registration number, supporting certificate PDF/image, primary contact, and authorized signatory details. Change your temporary password immediately upon first login.
2. **Organization & Signatory Settings**: Visit **Organization & Signatory** in the NGO Portal sidebar to keep your authorized signatory name and designation current and confirm active issuance status.
3. **Creating & Running Volunteering Events**:
   - Go to **Create Event**, choose category, location/remote mode, schedule, capacity, and credit mode (`Per Event` or capped `Per Hour`).
   - In **Manage Events**, transition events across `Publish -> Start Event -> Mark Completed` (or cancel with a mandatory reason before attendance/credits exist).
4. **Roster, Tasks & Attendance**:
   - **Applicants**: Approve or reject pending student applications (capacity is enforced atomically).
   - **Tasks**: Assign priority tasks with due dates to approved volunteers.
   - **Attendance**: Click **Mark** to record preliminary hours (`marked` / unverified), then click **Verify & Credit** (`verified`) to issue immutable volunteer credits. Use **Audit / Reverse** with a mandatory reason if attendance must be corrected afterward.
5. **Issuing & Managing Certificates**:
   - For completed events, open the **Certificates** tab (or **Certificates** in the main sidebar) to preview participant eligibility, issue individual or bulk certificates, download signed PDFs, or revoke issued certificates with a mandatory reason.

## 3. Student Volunteer Guide

1. **Onboarding**: Register with institutional details, roll number, and College ID/Bonafide document. Rotate your temporary password after admin approval.
2. **Discovering & Applying**: Use **Discover Events** filters (keyword, category, location, required skill, on-site/remote, open spots) and submit applications under **View & Apply**.
3. **Executing Tasks & Tracking Hours**:
   - Update assigned tasks (`Start Task`, `Mark Completed`) in **My Tasks**.
   - Check **Attendance** to confirm both NGO-marked hours (`Unverified`) and coordinator-verified hours (`Verified`). Only verified `Present` attendance contributes to **Verified Hours** and **Credit Balance**.
4. **Credits & Certificates**:
   - Inspect every append-only entry (`Earned`, `Reversal`) under **Credits & Ledger**.
   - Open **My Certificates** to download official A4 PDF certificates or copy/open public verification links.

## 4. Public Certificate Verifier Guide

1. Open `/verify` (or click **Verify Certificate** in the top navigation bar, or scan/open a direct `/verify/VOL-CERT-YYYY-NNNNNN` link).
2. Enter the certificate code (e.g., `VOL-CERT-2026-000001`).
3. Review the cryptographically verified result:
   - **Valid & Authentic**: Confirms volunteer name, student/NGO platform IDs, event title & dates, verified hours, credits earned, issue date, and authorized signatory (`Signed by <Name> (<Designation>)`).
   - **Revoked**: Prominently warns that the certificate was revoked along with revocation timestamp and reason.
   - **Not Found / Tampered**: Reports missing code or hash mismatch clearly.
