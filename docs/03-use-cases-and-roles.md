# User Roles, Permissions & Use Cases

## 1. Role Capability Matrix

| Capability | Public | Student | NGO | Admin |
| --- | :---: | :---: | :---: | :---: |
| Bootstrap initial Admin (`ADMIN_BOOTSTRAP_KEY`) | Once | — | — | — |
| Register with private verification documents | Yes | — | — | — |
| Resubmit additional verification documents | Token | — | — | — |
| Public health & certificate authenticity lookup | Yes | Yes | Yes | Yes |
| Review verification queue & private document preview | — | — | — | Yes |
| Log manual NGO official-source checks & MCA snapshot import | — | — | — | Yes |
| Approve / reject / request docs / govern NGO signatory | — | — | — | Yes |
| View immutable platform AuditLogs | — | — | — | Yes |
| Create / edit / transition / cancel owned events | — | — | Yes | — |
| Discover published events & apply | — | Yes | Read | Read |
| Approve / reject applications (within capacity) | — | — | Owned Events | — |
| Allocate & manage volunteer tasks | — | Update Own Progress | Owned Events | — |
| Mark & verify attendance (triggers credits) | — | View Own | Owned Events | — |
| Update organization & authorised signatory profile | — | — | Own Profile | Governance |
| Issue / bulk-issue / revoke certificates | — | — | Owned & Authorized | — |
| Download earned certificate PDF | — | Own Only | Owned Events | — |

## 2. Use Case Diagram

```mermaid
flowchart LR
    Public([Public Verifier])
    Student([Student Volunteer])
    NGO([NGO Organizer])
    Admin([Platform Admin])

    UC1([Verify Certificate by Code])
    UC2([Register with Proof Docs])
    UC3([Discover & Apply to Events])
    UC4([Track Tasks, Verified Hours & Credits])
    UC5([Download Earned Certificate PDF])
    UC6([Manage Events & Approve Volunteers])
    UC7([Mark & Verify Attendance -> Issue Credits])
    UC8([Manage Authorised Signatory & Issue/Revoke Certs])
    UC9([Review Queue & Log Manual Official-Source Checks])
    UC10([Import/Rollback MCA Snapshot & Govern Signatories])

    Public --> UC1
    Student --> UC2
    Student --> UC3
    Student --> UC4
    Student --> UC5
    NGO --> UC2
    NGO --> UC6
    NGO --> UC7
    NGO --> UC8
    Admin --> UC9
    Admin --> UC10
```
