# Security Specification & Payload-First Verification

## 1. Data Invariants
1. **Default-Deny Safety Net**: All unmatched Firestore paths are denied (`allow read, write: if false`).
2. **Identity & Email Verification**: All administrative reads/writes require `request.auth != null && request.auth.token.email_verified == true`.
3. **RBAC Isolation**: Users cannot self-assign or escalate roles in `/admins/{uid}` or `/admin_directory/{email}`. Only Super Admins (`emsrkl1669@gmail.com`, `nagning@gmail.com`, or verified active `Super Admin` records) can grant or modify admin roles.
4. **PII Isolation**: Confidential applicant data (`/volunteers`), emergency reporter PII (`/contacts`), donation slips/notes (`/donations`), `/audit_logs`, `/backups`, and `/error_logs` are never readable by unauthenticated users. Public donor listing reads solely from `/public_donations` (sanitized, verified-only, zero slip URLs).
5. **Immutable Audit Trail & Temporal Integrity**: `/audit_logs` records cannot be updated or deleted once created; timestamps (`request.time`) are server-verified on creation.
6. **Public Form Sandboxing**: Public submissions to `/donations`, `/volunteers`, and `/contacts` can only create initial records (`status == 'pending'` or `'new'`, `adminNote == ''`) with strict allowlisted keys and field size caps.

## 2. The "Dirty Dozen" Attack Payloads
1. **Shadow Field Injection (Settings)**: Adding `isSuperAdmin: true` to `/site_settings/main` -> blocked by `keys().hasOnly(...)`.
2. **Unverified Email Spoofing**: Authenticated user with matching admin email but `email_verified: false` -> blocked by `request.auth.token.email_verified == true`.
3. **Self-Privilege Escalation**: Regular user creating `/admins/{uid}` with `role: 'Super Admin'` -> blocked by `admin_directory` check & bootstrap email check.
4. **Cross-Role Write Escalation**: `'ประชาสัมพันธ์'` role writing to `/donations/{id}` -> blocked by `hasRole(['Super Admin', 'Admin', 'การเงิน'])`.
5. **ID Poisoning**: Creating `/executives/` with a 1500-char or slash-containing ID -> blocked by `isValidId()` (`^[a-zA-Z0-9_\-]+$`, `<= 128`).
6. **Public Volunteer PII Scrape**: Unauthenticated `get` or `list` on `/volunteers` -> blocked (`hasRole(...)`).
7. **Public Donation Slip Leak**: Unauthenticated `get` on `/donations/{id}` -> blocked (`hasRole(...)`).
8. **Pre-Approved Public Submission**: Public user creating `/donations/{id}` with `status: 'verified'` -> blocked by `isValidDonationCreate` requiring `status == 'pending'`.
9. **Audit Log Tampering**: Admin attempting `update` or `delete` on `/audit_logs/{id}` -> blocked (`allow update, delete: if false`).
10. **Client Timestamp Forgery**: Creating `/audit_logs/{id}` with backdated `timestamp` instead of `request.time` -> blocked (`incoming().timestamp == request.time`).
11. **Array Exhaustion (Denial of Wallet)**: Creating `/news/{id}` with `galleryUrls` containing > 30 items or non-string entries -> blocked by `galleryUrls.size() <= 30` and first-element type guard.
12. **Visitor Counter Manipulation**: Public user setting `visitorCount` to `999999` or negative -> blocked by `incoming().visitorCount == existing().visitorCount + 1`.
13. **Cloud Media Spoofing & Oversized Chunk Attack**: Public unauthenticated upload claiming video MIME or exceeding 15MB/35 chunks, or orphan chunk without existing `/media_blobs/{blobId}`, or chunk overwrite (`update`) -> blocked by `isValidMediaBlob`, `isValidMediaBlobChunk`, `exists(...)` parent check, and `allow update: if false`.
14. **Cloud Slip/Document Enumeration**: Public `list` query against `/media_blobs` or `get` on `isPublicUpload == true` confidential slips/docs -> blocked by `allow list: if isAnyAdmin()` and `allow get` gate.

