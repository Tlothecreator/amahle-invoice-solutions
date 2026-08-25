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

For a real public commercial launch, the next step is to move this data to PostgreSQL/cloud storage and add HTTPS, email verification, password reset, backups, audit logs, POPIA documents and a payment gateway.
