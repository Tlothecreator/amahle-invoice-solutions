# Amahle continuation notes

This package continues from the Codex-edited MVP without rebuilding the project.

## Added in this continuation
- Safer JSON persistence: the previous data file is copied to `data/data.json.backup` before each write.
- Strict document lifecycle status validation on the server.
- Invoice actions to issue drafts and cancel unpaid invoices.
- Quotation actions to issue drafts, mark declined, and convert to invoices.
- Delivery notes can be marked delivered.
- Quotations now support 30 / 60 / 90 day validity with a custom-date option.
- Standard quote creation now produces an issued quotation instead of silently saving a draft.
- Payment receipts are driven from invoice payments rather than a disconnected “new receipt” flow.
- Invoice previews show payment history; generated receipts show the linked payment method/reference.
- Customer activity view shows documents, payments, counts, and outstanding balance.
- Customer email validation is applied on edits as well as creation.
- Printing temporarily uses the document number as the browser/PDF document title.
- A clean pre-continuation data backup is included as `data/data.backup-before-chatgpt.json`.

## Validation performed here
- `node --check server.js`
- `node --check public/app.js`
- Verified every JavaScript `$()` DOM id reference exists in `public/index.html`.
- Verified there are no duplicate HTML ids.

## Still recommended before public launch
- Move JSON persistence to PostgreSQL or another transactional database.
- Set a strong production `JWT_SECRET` environment variable.
- Add password reset/email verification, HTTPS, rate limiting, backups, audit logs, POPIA/privacy pages, and production monitoring.
- Add automated browser/API tests and deployment configuration.
