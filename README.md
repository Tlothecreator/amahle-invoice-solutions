# Amahle Invoice Solutions — Real MVP

## Important
This version is designed for your Windows PC and **does not require Visual Studio Build Tools**. The previous version used `better-sqlite3`, which is a native module and caused the Visual Studio installation error you saw.

This version uses a local JSON data file instead, so `npm install` can complete without compiling native code.

## Run

Open the VS Code terminal in this folder and run:

```bash
npm install
```

Then:

```bash
npm start
```

Open:

http://localhost:3000

## PayFast Sandbox Setup

Subscription checkout is server-side and remains unavailable until sandbox credentials are configured. Copy `.env.example` to `.env`, then supply your PayFast sandbox Merchant ID, Merchant Key, Passphrase, and a public HTTPS `APP_URL` that PayFast can reach for the ITN callback. Keep `.env` private; it is ignored by Git.

Use `PAYFAST_MODE=sandbox` for testing. A PayFast browser return is informational only: Amahle activates a subscription only after the server verifies PayFast's signed ITN, merchant ID, expected amount, source validation response, and an unused provider transaction ID.

Create an account and test customers, invoices, VAT, payments and printable invoices.

The application data is stored in:

`data/data.json`

## Deploy To Vercel

The repository includes `vercel.json`, so import the repository into Vercel as an existing Node.js project. Do not set a build command or output directory. Add these environment variables in Vercel before deploying:

```text
JWT_SECRET=<a-long-random-secret>
APP_URL=https://<your-vercel-domain>
```

For live two-factor email delivery, set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_SECURE`, and `EMAIL_FROM` instead of `EMAIL_MODE=console`. To enable PayFast, also add `PAYFAST_MODE`, `PAYFAST_MERCHANT_ID`, `PAYFAST_MERCHANT_KEY`, and `PAYFAST_PASSPHRASE`.

By default, a Vercel deployment runs as a read-only demonstration. It serves only hard-coded fictional sample records, offers a passwordless `Continue as Demo` option, and does not read, expose, or write the local `data/data.json` records. Payment checkout, registration, settings changes, and document changes are disabled in this mode. Set `DEMO_MODE=false` only after moving the app to a managed database and configuring the production services.

For a real public commercial launch, the next step is to move this data to PostgreSQL/cloud storage and add HTTPS, email verification, password reset, backups, audit logs, POPIA documents and a payment gateway.
