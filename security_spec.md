# Security Specification — SiKeu Maritim (SMK Maritim Nusantara Kupang)

## 1. Data Invariants
1. **Strict RBAC & Bootstrapped Admin**: Only verified users (`request.auth.token.email_verified == true`) with an active profile in `/users/{uid}` (or the bootstrapped admin `lagadethan@gmail.com`) may access school financial collections.
2. **No Self-Assigned Privilege Escalation**: Users registering their own `/users/{uid}` profile may only register as `auditor` (read-only), unless they are the bootstrapped admin (`lagadethan@gmail.com` with verified email). Only `admin` may change `role` or `active`.
3. **PII Isolation**: `/users/{userId}` can only be read by the owner or `admin`. Listing `/users` is restricted strictly to `admin`. Guardian WhatsApp phone numbers in `/cadets` are stored encrypted (`guardianPhoneEnc`) and only accessible to verified active school staff.
4. **Immutable Audit Trail**: `/auditLogs/{logId}` supports `create` and `read` by authorized staff only; `update` and `delete` are permanently denied (`false`) for all roles including `admin`.
5. **Relational Integrity**: Creating an `/invoices/{invoiceId}` document requires that the referenced `/cadets/{cadetId}` and `/categories/{categoryId}` exist. Creating a `/cashflows/{txId}` or `/budgets/{budgetId}` requires `/categories/{categoryId}` to exist.
6. **Terminal State Locking**: Once an invoice reaches `status == 'lunas'`, non-admin staff (`staf`, `bendahara`) cannot modify `paidAmount` or `status` further; only `admin` can perform corrections.
7. **Temporal Integrity**: `createdAt` must equal `request.time` on create and remain immutable on update; `updatedAt` must equal `request.time` on update.
8. **Strict Key & Size Enforcement**: Every entity uses `isValid[Entity]` with `hasAll` + `hasOnly`, strict `.size()` bounds on every string, regex validation on all IDs (`^[a-zA-Z0-9_\-]+$`), and numeric bounds (`amount > 0`, `paidAmount <= totalAmount`).

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Self-Promotion Attack**: Non-admin user tries `create /users/{uid}` with `role: "admin"`.
2. **Role Escalation Update**: `bendahara` tries `update /users/{uid}` changing `role` from `"bendahara"` to `"admin"`.
3. **Shadow Field Injection**: `bendahara` tries `create /cashflows/{id}` with extra ghost field `isApproved: true`.
4. **Spoofed Email (Unverified)**: Unverified token with `email: "lagadethan@gmail.com"`, `email_verified: false` attempts read/write.
5. **Audit Tampering**: `admin` or `bendahara` tries `delete /auditLogs/{logId}` or `update /auditLogs/{logId}`.
6. **Auditor Write Attempt**: User with `role: "auditor"` tries `create /cashflows/{txId}` or `update /invoices/{invoiceId}`.
7. **Staf Category Mutation**: User with `role: "staf"` tries `create /categories/{catId}` or `update /budgets/{budgetId}`.
8. **ID Poisoning**: `bendahara` tries `create /cashflows/invalid$id!with*badchars` or 200-char ID.
9. **Overpayment / Negative Amount**: `staf` tries `update /invoices/{invoiceId}` with `paidAmount > totalAmount` or negative amount.
10. **Terminal State Violation**: `staf` tries `update /invoices/{invoiceId}` after `existing().status == "lunas"`.
11. **Identity Spoofing**: `bendahara` tries `create /cashflows/{txId}` with `recordedBy: "other_uid"`.
12. **PII Blanket Read**: Non-admin `staf` tries `get /users/{otherUid}` or `list /users`.
