const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");

function loadEnvironmentFile() {
  const environmentFile = path.join(__dirname, ".env");
  if (!fs.existsSync(environmentFile)) return;
  fs.readFileSync(environmentFile, "utf8").split(/\r?\n/).forEach((line) => {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, "");
  });
}
loadEnvironmentFile();

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || "CHANGE_THIS_SECRET_BEFORE_PRODUCTION";
const IS_VERCEL_DEMO = Boolean(process.env.VERCEL) && process.env.DEMO_MODE !== "false";
const DEMO_USER_ID = 1;
const DEMO_EMAIL = "demo@amahle.example";
const TWO_FACTOR_CODE_TTL_MS = process.env.NODE_ENV === "test" ? Math.max(50, Number(process.env.TWO_FACTOR_CODE_TTL_MS) || 5 * 60 * 1000) : 5 * 60 * 1000;
const TWO_FACTOR_RESEND_COOLDOWN_MS = process.env.NODE_ENV === "test" ? Math.max(50, Number(process.env.TWO_FACTOR_RESEND_COOLDOWN_MS) || 60 * 1000) : 60 * 1000;
const TWO_FACTOR_MAX_ATTEMPTS = 5;
const dataDir = process.env.DATA_DIR || (process.env.VERCEL ? path.join("/tmp", "amahle-invoice-solutions") : path.join(__dirname, "data"));
const dataFile = path.join(dataDir, "data.json");
const TYPES = {
  invoice: { label: "Invoice", prefix: "INV" },
  quotation: { label: "Quotation", prefix: "QUO" },
  sales_order: { label: "Sales Order", prefix: "SO" },
  delivery_note: { label: "Delivery Note", prefix: "DN" },
  receipt: { label: "Receipt", prefix: "REC" }
};
const TEMPLATE_NAMES = ["amahle-classic", "amahle-edge", "amahle-executive", "amahle-south", "amahle-minimal"];
const SUBSCRIPTION_PLANS = {
  starter: {
    id: "starter", name: "Amahle Starter", monthly_price: 149, currency: "ZAR", trial_days: 30,
    audience: "Individuals and very small start-up businesses.",
    features: ["Professional invoices", "Tax invoices", "Quotations", "Customer management", "PDF / Print documents", "Payment tracking"], coming_soon: []
  },
  solo: {
    id: "solo", name: "Amahle Solo", monthly_price: 349, currency: "ZAR", trial_days: 30,
    audience: "Sole traders, new businesses and self-employed users.",
    features: ["Everything in Starter", "Sales Orders", "Delivery Notes", "Receipts", "Invoice tracking", "More complete document workflow"], coming_soon: []
  },
  business: {
    id: "business", name: "Amahle Business", monthly_price: 479, currency: "ZAR", trial_days: 30,
    audience: "Established businesses of all sizes.",
    features: ["Everything in Solo", "Full business document workflow", "Advanced invoice and payment tracking"], coming_soon: ["Purchase Orders", "Credit Notes", "Monthly Reports"]
  }
};
const PAYFAST_MODE = process.env.PAYFAST_MODE === "production" ? "production" : "sandbox";
const PAYFAST_URLS = {
  sandbox: { process: "https://sandbox.payfast.co.za/eng/process", validate: "https://sandbox.payfast.co.za/eng/query/validate" },
  production: { process: "https://www.payfast.co.za/eng/process", validate: "https://www.payfast.co.za/eng/query/validate" }
};
const VALID_STATUSES = {
  invoice: ["DRAFT", "ISSUED", "CANCELLED"],
  quotation: ["DRAFT", "ISSUED", "ACCEPTED", "DECLINED"],
  sales_order: ["DRAFT", "CONFIRMED", "PROCESSING", "FULFILLED", "CANCELLED"],
  delivery_note: ["DRAFT", "ISSUED", "DELIVERED", "CANCELLED"],
  receipt: ["ISSUED", "CANCELLED"]
};
const COLLECTIONS = ["users", "customers", "invoices", "invoice_items", "documents", "document_items", "payments", "sequences"];

fs.mkdirSync(dataDir, { recursive: true });
let db = { users: [], customers: [], invoices: [], invoice_items: [], documents: [], document_items: [], payments: [], sequences: [] };
const pendingLoginSessions = new Map();
function demoDatabase() {
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const dueDate = new Date(now);
  dueDate.setUTCDate(dueDate.getUTCDate() + 7);
  const quoteDueDate = new Date(now);
  quoteDueDate.setUTCDate(quoteDueDate.getUTCDate() + 30);
  const demoUser = {
    id: DEMO_USER_ID, name: "Amahle Demo", email: DEMO_EMAIL, business_name: "Amahle Demo Studio", phone: "+27 10 555 0100", address: "Cape Town, South Africa", created_at: date + "T09:00:00.000Z",
    business_settings: { businessName: "Amahle Demo Studio", contactName: "Amahle Demo", email: DEMO_EMAIL, phone: "+27 10 555 0100", address: "Cape Town, South Africa", vatNumber: "", bankName: "", accountName: "", accountNumber: "", branchCode: "", accountType: "", paymentTerms: "Payment due within 7 days.", defaultVatRate: 15, currency: "ZAR", footer: "Thank you for your business.", terms: "", defaultTemplate: "amahle-classic" },
    subscription: { plan_id: "business", status: "ACTIVE", trial_start_date: date, trial_end_date: date, subscription_start_date: date, next_billing_date: null, cancelled_at: null, billing_history: [] }
  };
  const customers = [
    { id: 1, user_id: DEMO_USER_ID, name: "Lerato Mokoena", company: "Mokoena Creative", email: "lerato@example.test", phone: "+27 10 555 0101", address: "Johannesburg, South Africa", created_at: date + "T09:00:00.000Z" },
    { id: 2, user_id: DEMO_USER_ID, name: "Sibusiso Dlamini", company: "Dlamini Projects", email: "sibusiso@example.test", phone: "+27 10 555 0102", address: "Durban, South Africa", created_at: date + "T09:00:00.000Z" }
  ];
  const documents = [
    { id: 1, user_id: DEMO_USER_ID, customer_id: 1, type: "invoice", document_number: "INV-0001", issue_date: date, due_date: dueDate.toISOString().slice(0, 10), status: "ISSUED", template: "amahle-classic", currency: "ZAR", vat_rate: 15, subtotal_cents: 800000, discount_cents: 0, vat_cents: 120000, total_cents: 920000, amount_paid_cents: 0, notes: "Sample invoice for demonstration only.", terms: "", payment_terms: "Payment due within 7 days.", show_pricing: true, customer_snapshot: { name: customers[0].name, company: customers[0].company, email: customers[0].email, phone: customers[0].phone, address: customers[0].address }, business_snapshot: demoUser.business_settings, created_at: date + "T09:00:00.000Z", updated_at: date + "T09:00:00.000Z" },
    { id: 2, user_id: DEMO_USER_ID, customer_id: 2, type: "quotation", document_number: "QUO-0001", issue_date: date, due_date: quoteDueDate.toISOString().slice(0, 10), status: "ISSUED", template: "amahle-edge", currency: "ZAR", vat_rate: 15, subtotal_cents: 1250000, discount_cents: 0, vat_cents: 187500, total_cents: 1437500, amount_paid_cents: 0, notes: "Sample quotation for demonstration only.", terms: "", payment_terms: "", show_pricing: true, customer_snapshot: { name: customers[1].name, company: customers[1].company, email: customers[1].email, phone: customers[1].phone, address: customers[1].address }, business_snapshot: demoUser.business_settings, created_at: date + "T09:00:00.000Z", updated_at: date + "T09:00:00.000Z" }
  ];
  return { users: [demoUser], customers, invoices: [], invoice_items: [], documents, document_items: [
    { id: 1, document_id: 1, type: "invoice", description: "Brand design services", quantity: 1, unit_price_cents: 800000, discount: 0, line_subtotal_cents: 800000, discount_cents: 0, line_total_cents: 800000 },
    { id: 2, document_id: 2, type: "quotation", description: "Website content package", quantity: 1, unit_price_cents: 1250000, discount: 0, line_subtotal_cents: 1250000, discount_cents: 0, line_total_cents: 1250000 }
  ], payments: [], sequences: [{ id: 1, user_id: DEMO_USER_ID, type: "invoice", next_number: 2 }, { id: 2, user_id: DEMO_USER_ID, type: "quotation", next_number: 2 }] };
}
if (IS_VERCEL_DEMO) {
  db = demoDatabase();
} else if (fs.existsSync(dataFile)) {
  try { db = JSON.parse(fs.readFileSync(dataFile, "utf8")); } catch { /* retain the safe default database */ }
}

const idFor = (list) => list.length ? Math.max(...list.map((x) => Number(x.id) || 0)) + 1 : 1;
const find = (list, id) => list.find((x) => Number(x.id) === Number(id));
const text = (value, max = 5000) => String(value == null ? "" : value).trim().slice(0, max);
const today = () => new Date().toISOString().slice(0, 10);
const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) && !Number.isNaN(new Date(String(value) + "T12:00:00").getTime());
const cents = (value) => {
  const number = typeof value === "number" ? value : Number(String(value || "").replace(/,/g, ""));
  return Number.isFinite(number) ? Math.round(number * 100) : null;
};
const money = (value) => (Number(value) || 0) / 100;
const numberPart = (value) => {
  const match = String(value || "").match(/(\d+)(?!.*\d)/);
  return match ? Number(match[1]) : 0;
};
const addCalendarDays = (dateValue, days) => {
  const date = new Date(String(dateValue) + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const paymentTermDays = (paymentTerms) => {
  const match = String(paymentTerms || "").match(/\b(?:due\s+within|net)\s+(\d+)\s+days?\b/i);
  return match ? Number(match[1]) : 7;
};
const monthAfter = (dateValue) => addCalendarDays(dateValue, 30);
function payfastConfig() {
  return {
    mode: PAYFAST_MODE,
    merchantId: text(process.env.PAYFAST_MERCHANT_ID, 80),
    merchantKey: text(process.env.PAYFAST_MERCHANT_KEY, 160),
    passphrase: text(process.env.PAYFAST_PASSPHRASE, 500),
    appUrl: text(process.env.APP_URL || `http://localhost:${PORT}`, 500).replace(/\/$/, ""),
    sourceValidation: process.env.PAYFAST_SOURCE_VALIDATION !== "false",
    validationUrl: process.env.NODE_ENV === "test" && process.env.PAYFAST_VALIDATE_URL ? text(process.env.PAYFAST_VALIDATE_URL, 500) : PAYFAST_URLS[PAYFAST_MODE].validate
  };
}
function hasPayfastCredentials(config = payfastConfig()) {
  return Boolean(config.merchantId && config.merchantKey && config.passphrase);
}
function payfastEncode(value) {
  return encodeURIComponent(String(value == null ? "" : value).trim()).replace(/[!'()~]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`).replace(/%20/g, "+");
}
function payfastParameterString(fields, passphrase) {
  const pairs = Object.entries(fields).filter(([key, value]) => key !== "signature" && value !== "" && value != null).map(([key, value]) => `${key}=${payfastEncode(value)}`);
  if (passphrase) pairs.push(`passphrase=${payfastEncode(passphrase)}`);
  return pairs.join("&");
}
function payfastCheckoutParameterString(fields) {
  return Object.entries(fields).filter(([, value]) => value !== "" && value != null).map(([key, value]) => `${key}=${payfastEncode(value)}`).join("&");
}
function payfastSignature(fields, passphrase) {
  return crypto.createHash("md5").update(payfastParameterString(fields, passphrase)).digest("hex");
}
function secureEqual(left, right) {
  const expected = Buffer.from(String(left || "").toLowerCase());
  const received = Buffer.from(String(right || "").toLowerCase());
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}
function twoFactorEmailMode() {
  return text(process.env.EMAIL_MODE || "smtp", 30).toLowerCase();
}
async function sendTwoFactorCode(user, code) {
  if (twoFactorEmailMode() === "console") {
    console.log(`[Amahle 2FA] Security code for ${user.email}: ${code}`);
    return;
  }
  const host = text(process.env.SMTP_HOST, 160);
  const port = Number(process.env.SMTP_PORT || 587);
  const username = text(process.env.SMTP_USER, 160);
  const configuredPassword = String(process.env.SMTP_PASSWORD || process.env.SMTP_PASS || "");
  const password = host.toLowerCase() === "smtp.gmail.com" ? configuredPassword.replace(/\s/g, "") : configuredPassword;
  const configuredFrom = text(process.env.EMAIL_FROM, 160);
  const from = host.toLowerCase() === "smtp.gmail.com" ? username : configuredFrom;
  if (!host || !Number.isInteger(port) || port < 1 || !username || !password || !from) throw new Error("Email delivery is not configured.");
  const transport = nodemailer.createTransport({ host, port, secure: process.env.SMTP_SECURE === "true", auth: { user: username, pass: password } });
  await transport.sendMail({ from, to: user.email, subject: "Your Amahle security code", text: `Your Amahle security code is ${code}. It expires in 5 minutes. Do not share this code.` });
}
function invalidatePendingLoginSessions(userId) {
  for (const [sessionId, session] of pendingLoginSessions) {
    if (session.user_id === userId) pendingLoginSessions.delete(sessionId);
  }
}
async function beginTwoFactorLogin(user) {
  invalidatePendingLoginSessions(user.id);
  const sessionId = crypto.randomUUID();
  const code = String(crypto.randomInt(100000, 1000000));
  const now = Date.now();
  const session = { user_id: user.id, otp_hash: await bcrypt.hash(code, 12), expires_at: now + TWO_FACTOR_CODE_TTL_MS, attempts: 0, resend_available_at: now + TWO_FACTOR_RESEND_COOLDOWN_MS, used: false };
  await sendTwoFactorCode(user, code);
  pendingLoginSessions.set(sessionId, session);
  const pendingToken = jwt.sign({ type: "pending-2fa", session_id: sessionId, id: user.id }, JWT_SECRET, { expiresIn: "5m" });
  return { pending_token: pendingToken, expires_in_seconds: TWO_FACTOR_CODE_TTL_MS / 1000, resend_available_in_seconds: TWO_FACTOR_RESEND_COOLDOWN_MS / 1000 };
}
function pendingLoginFromRequest(req) {
  const pendingToken = text(req.body.pending_token, 4000);
  try {
    const payload = jwt.verify(pendingToken, JWT_SECRET);
    if (payload.type !== "pending-2fa" || !payload.session_id || !payload.id) return null;
    const session = pendingLoginSessions.get(payload.session_id);
    if (!session || session.user_id !== payload.id) return null;
    return { payload, session };
  } catch {
    return null;
  }
}
function checkoutSessions(subscription) {
  if (!Array.isArray(subscription.checkout_sessions)) subscription.checkout_sessions = [];
  return subscription.checkout_sessions;
}
const subscriptionStartDate = (user) => validDate(user.created_at && user.created_at.slice(0, 10)) ? user.created_at.slice(0, 10) : today();
function defaultSubscription(user) {
  const plan = SUBSCRIPTION_PLANS.starter;
  const start = subscriptionStartDate(user);
  return { plan_id: plan.id, status: "TRIAL", trial_start_date: start, trial_end_date: addCalendarDays(start, plan.trial_days), subscription_start_date: null, next_billing_date: null, cancelled_at: null, billing_history: [] };
}
function subscriptionFor(user) {
  if (user.subscription && user.subscription.plan_id === "standard") user.subscription.plan_id = "starter";
  if (!user.subscription || !SUBSCRIPTION_PLANS[user.subscription.plan_id]) user.subscription = defaultSubscription(user);
  if (!Array.isArray(user.subscription.billing_history)) user.subscription.billing_history = [];
  checkoutSessions(user.subscription);
  return user.subscription;
}
function subscriptionStatus(subscription) {
  if (subscription.status === "TRIAL" && subscription.trial_end_date < today()) return "EXPIRED";
  return subscription.status;
}
function hasActiveSubscription(user) {
  const subscription = subscriptionFor(user);
  return subscription.status === "ACTIVE" || (subscription.status === "TRIAL" && subscription.trial_end_date >= today());
}
function publicSubscription(user) {
  const subscription = subscriptionFor(user);
  const plan = SUBSCRIPTION_PLANS[subscription.plan_id];
  const status = subscriptionStatus(subscription);
  const daysRemaining = status === "TRIAL" ? Math.max(0, Math.ceil((new Date(subscription.trial_end_date + "T23:59:59Z") - new Date(today() + "T00:00:00Z")) / 86400000)) : null;
  const { checkout_sessions, ...safeSubscription } = subscription;
  return { ...safeSubscription, status, plan, plans: Object.values(SUBSCRIPTION_PLANS), days_remaining: daysRemaining, access_active: hasActiveSubscription(user), payfast_mode: PAYFAST_MODE };
}

function save() {
  const temporary = dataFile + ".tmp";
  const backup = dataFile + ".backup";
  if (fs.existsSync(dataFile)) {
    try { fs.copyFileSync(dataFile, backup); } catch { /* best-effort last-good backup */ }
  }
  fs.writeFileSync(temporary, JSON.stringify(db, null, 2));
  fs.renameSync(temporary, dataFile);
}
function business(user) {
  const settings = user.business_settings || {};
  const template = TEMPLATE_NAMES.includes(settings.defaultTemplate) ? settings.defaultTemplate : "amahle-classic";
  return {
    logo: text(settings.logo, 750000),
    businessName: text(settings.businessName || user.business_name, 160),
    contactName: text(settings.contactName || user.name, 160),
    email: text(settings.email || user.email, 160),
    phone: text(settings.phone || user.phone, 80),
    address: text(settings.address || user.address, 500),
    vatNumber: text(settings.vatNumber, 80),
    bankName: text(settings.bankName, 120),
    accountName: text(settings.accountName, 160),
    accountNumber: text(settings.accountNumber, 80),
    branchCode: text(settings.branchCode, 40),
    accountType: text(settings.accountType, 80),
    paymentTerms: text(settings.paymentTerms || "Payment due within 7 days.", 500),
    defaultVatRate: Math.max(0, Math.min(100, Number(settings.defaultVatRate == null ? 15 : settings.defaultVatRate) || 0)),
    currency: text(settings.currency || "ZAR", 3).toUpperCase(),
    footer: text(settings.footer || "Thank you for supporting a South African business.", 500),
    terms: text(settings.terms, 5000),
    defaultTemplate: template
  };
}
function allocateNumber(userId, type) {
  let sequence = db.sequences.find((item) => item.user_id === userId && item.type === type);
  if (!sequence) {
    const maximum = Math.max(0, ...db.documents.filter((item) => item.user_id === userId && item.type === type).map((item) => numberPart(item.document_number)));
    sequence = { id: idFor(db.sequences), user_id: userId, type, next_number: maximum + 1 };
    db.sequences.push(sequence);
  }
  const result = TYPES[type].prefix + "-" + String(sequence.next_number).padStart(4, "0");
  sequence.next_number += 1;
  return result;
}
function customerSnapshot(customer) {
  return { name: customer.name || "", company: customer.company || "", email: customer.email || "", phone: customer.phone || "", address: customer.address || "" };
}
function invoiceStatus(document) {
  if (document.status === "CANCELLED") return "CANCELLED";
  if (document.total_cents > 0 && document.amount_paid_cents >= document.total_cents) return "PAID";
  if (document.amount_paid_cents > 0) return "PARTIALLY PAID";
  if (document.due_date && document.due_date < today()) return "OVERDUE";
  return document.status === "DRAFT" ? "DRAFT" : "ISSUED";
}
function currentStatus(document) {
  if (document.type === "invoice") return invoiceStatus(document);
  if (document.type === "quotation") {
    if (["DRAFT", "ACCEPTED", "DECLINED"].includes(document.status)) return document.status;
    return document.due_date && document.due_date < today() ? "EXPIRED" : "ISSUED";
  }
  return document.status || "ISSUED";
}
function presentItem(item) {
  return { ...item, unit_price: money(item.unit_price_cents), line_subtotal: money(item.line_subtotal_cents), discount_amount: money(item.discount_cents), line_total: money(item.line_total_cents) };
}
function presentDocument(document, includeDetails = false) {
  const customer = document.customer_snapshot || {};
  const presented = {
    ...document,
    status: currentStatus(document),
    customer_name: customer.name || "",
    customer_company: customer.company || "",
    customer_email: customer.email || "",
    customer_phone: customer.phone || "",
    customer_address: customer.address || "",
    subtotal: money(document.subtotal_cents),
    discount_total: money(document.discount_cents),
    vat: money(document.vat_cents),
    total: money(document.total_cents),
    amount_paid: money(document.amount_paid_cents),
    balance: money(Math.max(0, document.total_cents - document.amount_paid_cents)),
    purchase_order_number: document.purchase_order_number || ""
  };
  if (document.type === "receipt") {
    presented.invoice_total = money(document.invoice_total_cents);
    presented.amount_received = money(document.amount_received_cents);
    presented.remaining_balance = money(document.remaining_balance_cents);
    presented.linked_invoice_number = document.linked_invoice_number || "";
    presented.payment_method = document.payment_method || "Other";
    presented.payment_reference = document.payment_reference || "";
  }
  if (document.type === "delivery_note" && document.source_document_id) {
    const source = db.documents.find((item) => item.id === Number(document.source_document_id) && item.user_id === document.user_id && item.type === "sales_order");
    presented.sales_order_number = source ? source.document_number : "";
  }
  if (includeDetails) {
    presented.items = db.document_items.filter((item) => item.document_id === document.id).map(presentItem);
    presented.payments = db.payments.filter((payment) => payment.document_id === document.id).map((payment) => ({ ...payment, amount: money(payment.amount_cents) }));
    if (document.payment_id) {
      const sourcePayment = db.payments.find((payment) => payment.id === document.payment_id && payment.user_id === document.user_id);
      if (sourcePayment) presented.source_payment = { ...sourcePayment, amount: money(sourcePayment.amount_cents) };
    }
  }
  return presented;
}
function parseItems(rawItems, type) {
  if (!Array.isArray(rawItems) || !rawItems.length) return { error: "Add at least one line item." };
  const items = [];
  for (const raw of rawItems) {
    const description = text(raw.description, 500);
    const quantity = Number(raw.quantity);
    const unitPriceCents = cents(raw.unitPrice);
    const discount = Number(raw.discount || 0);
    if (!description || !Number.isFinite(quantity) || quantity <= 0 || unitPriceCents == null || unitPriceCents < 0 || !Number.isFinite(discount) || discount < 0 || discount > 100) {
      return { error: "Each line needs a description, positive quantity, valid unit price, and a discount from 0 to 100%." };
    }
    const lineSubtotalCents = Math.round(quantity * unitPriceCents);
    const discountCents = Math.round(lineSubtotalCents * discount / 100);
    items.push({ description, quantity, unit_price_cents: unitPriceCents, discount, line_subtotal_cents: lineSubtotalCents, discount_cents: discountCents, line_total_cents: lineSubtotalCents - discountCents, type });
  }
  return { items };
}
function createDocument(userId, body) {
  const type = String(body.type || "invoice");
  if (!TYPES[type]) return { error: "Choose a valid document type." };
  const customer = db.customers.find((item) => item.id === Number(body.customerId) && item.user_id === userId);
  if (!customer) return { error: "Choose one of your customers." };
  const issueDate = body.issueDate || today();
  const owner = find(db.users, userId);
  const businessSnapshot = business(owner);
  const paymentTerms = text(body.paymentTerms || businessSnapshot.paymentTerms, 500);
  const dueDate = body.dueDate || (type === "invoice" ? addCalendarDays(issueDate, paymentTermDays(paymentTerms)) : issueDate);
  if (!validDate(issueDate) || !validDate(dueDate) || dueDate < issueDate) return { error: "Enter valid dates with the due date on or after the issue date." };
  const itemResult = type === "receipt" ? { items: [] } : parseItems(body.items, type);
  if (itemResult.error) return itemResult;
  const template = TEMPLATE_NAMES.includes(body.template) ? body.template : businessSnapshot.defaultTemplate;
  if (type === "receipt") {
    const invoiceTotalCents = Number.isInteger(body.invoiceTotalCents) ? body.invoiceTotalCents : cents(body.invoiceTotal);
    const amountReceivedCents = Number.isInteger(body.amountReceivedCents) ? body.amountReceivedCents : cents(body.amountReceived);
    const remainingBalanceCents = Number.isInteger(body.remainingBalanceCents) ? body.remainingBalanceCents : Math.max(0, (invoiceTotalCents || 0) - (amountReceivedCents || 0));
    const receipt = {
      id: idFor(db.documents), user_id: userId, customer_id: customer.id, type, document_number: allocateNumber(userId, type),
      issue_date: issueDate, due_date: issueDate, status: (remainingBalanceCents || 0) <= 0 ? "PAID" : "PARTIALLY PAID", template, currency: businessSnapshot.currency,
      vat_rate: 0, subtotal_cents: 0, discount_cents: 0, vat_cents: 0, total_cents: amountReceivedCents || 0, amount_paid_cents: amountReceivedCents || 0,
      invoice_total_cents: Math.max(0, invoiceTotalCents || 0), amount_received_cents: Math.max(0, amountReceivedCents || 0), remaining_balance_cents: Math.max(0, remainingBalanceCents),
      linked_invoice_number: text(body.linkedInvoiceNumber, 80), payment_method: text(body.paymentMethod || "Other", 80), payment_reference: text(body.paymentReference, 160),
      notes: text(body.notes, 5000), terms: "", payment_terms: "", show_pricing: false, customer_snapshot: customerSnapshot(customer), business_snapshot: businessSnapshot,
      source_document_id: body.sourceDocumentId || null, payment_id: body.paymentId || null, created_at: new Date().toISOString(), updated_at: new Date().toISOString()
    };
    db.documents.push(receipt);
    return { document: receipt };
  }
  const vatRate = Math.max(0, Math.min(100, Number(body.vatRate == null ? businessSnapshot.defaultVatRate : body.vatRate) || 0));
  const subtotalCents = itemResult.items.reduce((sum, item) => sum + item.line_subtotal_cents, 0);
  const discountCents = itemResult.items.reduce((sum, item) => sum + item.discount_cents, 0);
  const vatCents = type === "delivery_note" ? 0 : Math.round((subtotalCents - discountCents) * vatRate / 100);
  const requestedStatus = text(body.status || (type === "sales_order" ? "DRAFT" : "ISSUED"), 30).toUpperCase();
  const initialStatus = VALID_STATUSES[type].includes(requestedStatus) ? requestedStatus : "ISSUED";
  const document = {
    id: idFor(db.documents), user_id: userId, customer_id: customer.id, type,
    document_number: allocateNumber(userId, type), issue_date: issueDate, due_date: dueDate, status: initialStatus,
    template, currency: businessSnapshot.currency, vat_rate: type === "delivery_note" ? 0 : vatRate,
    subtotal_cents: subtotalCents, discount_cents: discountCents, vat_cents: vatCents, total_cents: subtotalCents - discountCents + vatCents, amount_paid_cents: 0,
    notes: text(body.notes, 5000), terms: text(body.terms || businessSnapshot.terms, 5000), payment_terms: paymentTerms,
    show_pricing: body.showPricing == null ? type !== "delivery_note" : Boolean(body.showPricing),
    customer_snapshot: customerSnapshot(customer), business_snapshot: businessSnapshot, purchase_order_number: text(body.purchaseOrderNumber, 120), source_document_id: body.sourceDocumentId || null, created_at: new Date().toISOString(), updated_at: new Date().toISOString()
  };
  db.documents.push(document);
  itemResult.items.forEach((item) => db.document_items.push({ id: idFor(db.document_items), document_id: document.id, ...item }));
  return { document };
}
function migrateLegacyData() {
  let changed = false;
  COLLECTIONS.forEach((name) => { if (!Array.isArray(db[name])) { db[name] = []; changed = true; } });
  db.users.forEach((user) => {
    if (!user.business_settings) { user.business_settings = business(user); changed = true; }
    if (!user.subscription) { user.subscription = defaultSubscription(user); changed = true; }
    else if (user.subscription.plan_id === "standard") { user.subscription.plan_id = "starter"; changed = true; }
    else if (!SUBSCRIPTION_PLANS[user.subscription.plan_id]) { user.subscription = defaultSubscription(user); changed = true; }
    if (!Array.isArray(user.subscription.billing_history)) { user.subscription.billing_history = []; changed = true; }
    if (!Array.isArray(user.subscription.checkout_sessions)) { user.subscription.checkout_sessions = []; changed = true; }
  });
  db.invoices.forEach((invoice) => {
    if (db.documents.some((document) => document.legacy_invoice_id === invoice.id)) return;
    const owner = find(db.users, invoice.user_id);
    if (!owner) return;
    const documentId = idFor(db.documents);
    const sourceItems = db.invoice_items.filter((item) => Number(item.invoice_id) === Number(invoice.id));
    const items = sourceItems.map((item) => {
      const priceCents = cents(item.unit_price) || 0;
      const totalCents = cents(item.line_total);
      const lineCents = totalCents == null ? Math.round((Number(item.quantity) || 0) * priceCents) : totalCents;
      return { id: idFor(db.document_items), document_id: documentId, type: "invoice", description: text(item.description, 500), quantity: Number(item.quantity) || 0, unit_price_cents: priceCents, discount: 0, line_subtotal_cents: lineCents, discount_cents: 0, line_total_cents: lineCents };
    });
    db.documents.push({
      id: documentId, legacy_invoice_id: invoice.id, user_id: invoice.user_id, customer_id: invoice.customer_id, type: "invoice",
      document_number: invoice.invoice_number || "INV-" + String(invoice.id).padStart(4, "0"), issue_date: invoice.issue_date || today(), due_date: invoice.due_date || invoice.issue_date || today(),
      status: invoice.status === "UNPAID" ? "ISSUED" : invoice.status, template: "amahle-classic", currency: "ZAR", vat_rate: Number(invoice.vat_rate) || 0,
      subtotal_cents: cents(invoice.subtotal) || 0, discount_cents: 0, vat_cents: cents(invoice.vat) || 0, total_cents: cents(invoice.total) || 0, amount_paid_cents: cents(invoice.amount_paid) || 0,
      notes: text(invoice.notes, 5000), terms: "", payment_terms: "", show_pricing: true, customer_snapshot: customerSnapshot(find(db.customers, invoice.customer_id) || {}), business_snapshot: business(owner),
      created_at: invoice.created_at || new Date().toISOString(), updated_at: invoice.created_at || new Date().toISOString()
    });
    db.document_items.push(...items);
    changed = true;
  });
  db.documents.filter((document) => document.type === "receipt").forEach((receipt) => {
    const payment = db.payments.find((item) => item.id === receipt.payment_id);
    const invoice = db.documents.find((item) => item.id === receipt.source_document_id && item.type === "invoice");
    let receiptChanged = false;
    if (invoice && !receipt.linked_invoice_number) { receipt.linked_invoice_number = invoice.document_number; receiptChanged = true; }
    if (payment) {
      if (receipt.amount_received_cents == null) { receipt.amount_received_cents = payment.amount_cents; receiptChanged = true; }
      if (!receipt.payment_method) { receipt.payment_method = payment.method || "Other"; receiptChanged = true; }
      if (!receipt.payment_reference) { receipt.payment_reference = payment.reference || ""; receiptChanged = true; }
    }
    if (receipt.invoice_total_cents == null) { receipt.invoice_total_cents = invoice ? invoice.total_cents : receipt.total_cents || 0; receiptChanged = true; }
    if (receipt.amount_received_cents == null) { receipt.amount_received_cents = receipt.total_cents || 0; receiptChanged = true; }
    const remaining = Math.max(0, receipt.invoice_total_cents - receipt.amount_received_cents);
    if (receipt.remaining_balance_cents !== remaining) { receipt.remaining_balance_cents = remaining; receiptChanged = true; }
    const receiptStatus = remaining === 0 ? "PAID" : "PARTIALLY PAID";
    if (receipt.status !== receiptStatus) { receipt.status = receiptStatus; receiptChanged = true; }
    if (receipt.show_pricing !== false) { receipt.show_pricing = false; receiptChanged = true; }
    if (receiptChanged) changed = true;
  });
  if (changed) save();
}
migrateLegacyData();

function auth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Please log in." });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    if (payload.type !== "authenticated") throw new Error("Invalid session type");
    req.user = payload;
    next();
  } catch {
    return res.status(401).json({ error: "Your session has expired." });
  }
}
function requireActiveSubscription(req, res, next) {
  const user = find(db.users, req.user.id);
  if (!user) return res.status(404).json({ error: "User not found." });
  if (!hasActiveSubscription(user)) return res.status(402).json({ error: "Your Amahle trial has ended. Subscribe to continue managing your business documents.", subscription: publicSubscription(user) });
  next();
}
function publicUser(user) {
  const settings = business(user);
  return { id: user.id, name: user.name, email: user.email, businessName: settings.businessName, phone: settings.phone, address: settings.address, business: settings, subscription: publicSubscription(user), demo: IS_VERCEL_DEMO && user.id === DEMO_USER_ID };
}
function listDocuments(userId, type) {
  return db.documents.filter((item) => item.user_id === userId && (!type || item.type === type)).sort((a, b) => b.id - a.id).map((item) => presentDocument(item));
}
function recordPayment(userId, id, body) {
  const invoice = db.documents.find((item) => item.id === Number(id) && item.user_id === userId && item.type === "invoice");
  if (!invoice) return { error: "Invoice not found." };
  if (currentStatus(invoice) === "CANCELLED") return { error: "A cancelled invoice cannot receive a payment." };
  const amountCents = cents(body.amount);
  if (amountCents == null || amountCents <= 0) return { error: "Enter a valid payment amount." };
  const outstanding = Math.max(0, invoice.total_cents - invoice.amount_paid_cents);
  if (amountCents > outstanding) return { error: "The payment exceeds the outstanding balance." };
  const paymentMethods = ["EFT", "Cash", "Card", "Bank Deposit", "Other"];
  const method = paymentMethods.includes(text(body.method, 80)) ? text(body.method, 80) : "Other";
  const payment = { id: idFor(db.payments), document_id: invoice.id, user_id: userId, amount_cents: amountCents, payment_date: validDate(body.paymentDate) ? body.paymentDate : today(), method, reference: text(body.reference, 160), notes: text(body.notes, 1000), created_at: new Date().toISOString() };
  db.payments.push(payment);
  invoice.amount_paid_cents += amountCents;
  invoice.updated_at = new Date().toISOString();
  const receiptResult = createDocument(userId, {
    type: "receipt", customerId: invoice.customer_id, issueDate: payment.payment_date, status: "ISSUED", template: invoice.template,
    invoiceTotalCents: invoice.total_cents, amountReceivedCents: amountCents, remainingBalanceCents: Math.max(0, invoice.total_cents - invoice.amount_paid_cents),
    linkedInvoiceNumber: invoice.document_number, paymentMethod: payment.method, paymentReference: payment.reference, paymentId: payment.id, sourceDocumentId: invoice.id,
    notes: payment.notes || "Payment received for " + invoice.document_number
  });
  if (!receiptResult.error) { receiptResult.document.source_document_id = invoice.id; receiptResult.document.payment_id = payment.id; }
  save();
  return { payment, invoice, receipt: receiptResult.document };
}
function payfastCheckoutDetails(user, planId) {
  const subscription = subscriptionFor(user);
  const plan = SUBSCRIPTION_PLANS[planId];
  if (!plan) return { error: "Choose a valid subscription plan." };
  const vatRate = Math.max(0, Math.min(100, Number(business(user).defaultVatRate) || 0));
  const subtotal = plan.monthly_price;
  return { subscription, plan, vatRate, subtotal, vat: 0, total: subtotal, totalCents: cents(subtotal) };
}
function locatePayfastSession(paymentId) {
  for (const user of db.users) {
    const subscription = subscriptionFor(user);
    const session = checkoutSessions(subscription).find((item) => item.payment_id === paymentId);
    if (session) return { user, subscription, session };
  }
  return null;
}
async function validatePayfastSource(rawBody, config) {
  if (!config.sourceValidation) return true;
  try {
    const response = await fetch(config.validationUrl, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Amahle-Invoice-Solutions/1.0" }, body: rawBody });
    return response.ok && (await response.text()).trim() === "VALID";
  } catch {
    return false;
  }
}

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));

app.use("/api", (req, res, next) => {
  if (IS_VERCEL_DEMO && req.method !== "GET" && req.method !== "HEAD" && req.path !== "/auth/demo") return res.status(403).json({ error: "This shared demonstration is read-only." });
  next();
});

app.use("/api/dashboard", auth, requireActiveSubscription);
app.use("/api/customers", auth, requireActiveSubscription);
app.use("/api/documents", auth, requireActiveSubscription);
app.use("/api/invoices", auth, requireActiveSubscription);

app.post("/api/auth/demo", (req, res) => {
  if (!IS_VERCEL_DEMO) return res.status(404).json({ error: "Demo access is unavailable." });
  const demoUser = find(db.users, DEMO_USER_ID);
  const token = jwt.sign({ type: "authenticated", id: DEMO_USER_ID, email: DEMO_EMAIL, demo: true }, JWT_SECRET, { expiresIn: "8h" });
  res.json({ token, user: publicUser(demoUser) });
});

app.post("/api/auth/register", async (req, res) => {
  const name = text(req.body.name, 160), email = text(req.body.email, 160).toLowerCase(), password = String(req.body.password || ""), businessName = text(req.body.businessName, 160);
  if (!name || !email || !password || !businessName) return res.status(400).json({ error: "Name, email, password and business name are required." });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Enter a valid email address." });
  if (password.length < 8) return res.status(400).json({ error: "Password must be at least 8 characters." });
  if (db.users.some((user) => user.email === email)) return res.status(409).json({ error: "That email is already registered." });
  const user = { id: idFor(db.users), name, email, password: await bcrypt.hash(password, 12), business_name: businessName, phone: "", address: "", created_at: new Date().toISOString() };
  user.business_settings = business(user);
  user.subscription = defaultSubscription(user);
  db.users.push(user); save();
  try {
    const pending = await beginTwoFactorLogin(user);
    res.status(201).json(pending);
  } catch {
    res.status(503).json({ error: "We could not send a security code. Please try again later." });
  }
});
app.post("/api/auth/login", async (req, res) => {
  const email = text(req.body.email, 160).toLowerCase();
  const user = db.users.find((item) => item.email === email);
  if (!user || !(await bcrypt.compare(String(req.body.password || ""), user.password))) return res.status(401).json({ error: "Unable to sign in with those credentials." });
  try {
    res.json(await beginTwoFactorLogin(user));
  } catch {
    res.status(503).json({ error: "We could not send a security code. Please try again later." });
  }
});
app.post("/api/auth/2fa/verify", async (req, res) => {
  const pending = pendingLoginFromRequest(req);
  if (!pending || pending.session.used || pending.session.expires_at <= Date.now() || pending.session.blocked) return res.status(401).json({ error: "This verification attempt is no longer valid. Sign in again." });
  const code = String(req.body.code || "");
  if (!/^\d{6}$/.test(code) || !(await bcrypt.compare(code, pending.session.otp_hash))) {
    pending.session.attempts += 1;
    if (pending.session.attempts >= TWO_FACTOR_MAX_ATTEMPTS) pending.session.blocked = true;
    return res.status(401).json({ error: pending.session.blocked ? "Too many incorrect codes. Sign in again." : "That security code is incorrect." });
  }
  const user = find(db.users, pending.payload.id);
  if (!user) return res.status(401).json({ error: "This verification attempt is no longer valid. Sign in again." });
  pending.session.used = true;
  pendingLoginSessions.delete(pending.payload.session_id);
  const token = jwt.sign({ type: "authenticated", id: user.id, email: user.email }, JWT_SECRET, { expiresIn: "7d" });
  res.json({ token, user: publicUser(user) });
});
app.post("/api/auth/2fa/resend", async (req, res) => {
  const pending = pendingLoginFromRequest(req);
  if (!pending || pending.session.used || pending.session.expires_at <= Date.now()) return res.status(401).json({ error: "This verification attempt is no longer valid. Sign in again." });
  const waitMs = pending.session.resend_available_at - Date.now();
  if (waitMs > 0) return res.status(429).json({ error: `Please wait ${Math.ceil(waitMs / 1000)} seconds before requesting another code.` });
  const user = find(db.users, pending.payload.id);
  if (!user) return res.status(401).json({ error: "This verification attempt is no longer valid. Sign in again." });
  try {
    res.json(await beginTwoFactorLogin(user));
  } catch {
    res.status(503).json({ error: "We could not send a security code. Please try again later." });
  }
});
app.get("/api/me", auth, (req, res) => {
  const user = find(db.users, req.user.id);
  if (!user) return res.status(404).json({ error: "User not found." });
  res.json(publicUser(user));
});
app.put("/api/me", auth, (req, res) => {
  const user = find(db.users, req.user.id);
  if (!user) return res.status(404).json({ error: "User not found." });
  const incoming = req.body.business || req.body;
  user.name = text(req.body.name == null ? (incoming.contactName || user.name) : req.body.name, 160);
  user.business_name = text(req.body.businessName == null ? (incoming.businessName || user.business_name) : req.body.businessName, 160);
  user.phone = text(req.body.phone == null ? (incoming.phone || user.phone) : req.body.phone, 80);
  user.address = text(req.body.address == null ? (incoming.address || user.address) : req.body.address, 500);
  const old = business(user);
  user.business_settings = { ...old, ...incoming, businessName: text(incoming.businessName || user.business_name, 160), contactName: text(incoming.contactName || user.name, 160), email: text(incoming.email || user.email, 160), phone: text(incoming.phone || user.phone, 80), address: text(incoming.address || user.address, 500), defaultVatRate: Math.max(0, Math.min(100, Number(incoming.defaultVatRate == null ? old.defaultVatRate : incoming.defaultVatRate) || 0)), currency: text(incoming.currency || old.currency, 3).toUpperCase(), defaultTemplate: TEMPLATE_NAMES.includes(incoming.defaultTemplate) ? incoming.defaultTemplate : old.defaultTemplate };
  save(); res.json(publicUser(user));
});

app.get("/api/subscription", auth, (req, res) => {
  const user = find(db.users, req.user.id);
  if (!user) return res.status(404).json({ error: "User not found." });
  res.json({ business_name: business(user).businessName, subscription: publicSubscription(user) });
});
app.post("/api/subscription/checkout-preparation", auth, (req, res) => {
  const user = find(db.users, req.user.id);
  if (!user) return res.status(404).json({ error: "User not found." });
  const subscription = publicSubscription(user);
  const planId = text(req.body.planId || subscription.plan.id, 40);
  const plan = SUBSCRIPTION_PLANS[planId];
  if (!plan) return res.status(400).json({ error: "Choose a valid subscription plan." });
  const vatRate = Math.max(0, Math.min(100, Number(business(user).defaultVatRate) || 0));
  const subtotal = plan.monthly_price;
  const vat = Math.round(subtotal * vatRate) / 100;
  res.json({ plan, vat_rate: vatRate, subtotal, vat, total: subtotal + vat, message: "Online subscription payments are being configured. Your current trial remains active." });
});
app.post("/api/subscriptions/checkout", auth, (req, res) => {
  const user = find(db.users, req.user.id);
  if (!user) return res.status(404).json({ error: "User not found." });
  const config = payfastConfig();
  if (!hasPayfastCredentials(config)) return res.status(503).json({ error: "PayFast sandbox is not configured. Set PAYFAST_MERCHANT_ID, PAYFAST_MERCHANT_KEY and PAYFAST_PASSPHRASE on the server before continuing." });
  const details = payfastCheckoutDetails(user, text(req.body.plan_id, 40));
  if (details.error) return res.status(400).json({ error: details.error });
  const paymentId = `SUB-${user.id}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  const billingDate = today();
  const fields = {
    merchant_id: config.merchantId,
    merchant_key: config.merchantKey,
    return_url: `${config.appUrl}/payment/success`,
    cancel_url: `${config.appUrl}/payment/cancelled`,
    notify_url: `${config.appUrl}/api/payfast/itn`,
    name_first: text(user.name.split(" ")[0], 100),
    name_last: text(user.name.split(" ").slice(1).join(" "), 100),
    email_address: user.email,
    m_payment_id: paymentId,
    amount: details.total.toFixed(2),
    item_name: `${details.plan.name} monthly subscription`,
    item_description: `Amahle subscription for ${business(user).businessName}`,
    custom_str1: String(user.id),
    custom_str2: details.plan.id,
    subscription_type: "1",
    recurring_amount: details.total.toFixed(2),
    frequency: "3",
    cycles: "12"
  };
  fields.signature = payfastSignature(fields, config.passphrase);
  checkoutSessions(details.subscription).push({ payment_id: paymentId, plan_id: details.plan.id, expected_amount_cents: details.totalCents, billing_date: billingDate, status: "PENDING", created_at: new Date().toISOString() });
  save();
  res.status(201).json({ mode: config.mode, test_mode: config.mode === "sandbox", redirect_url: `${PAYFAST_URLS[config.mode].process}?${payfastCheckoutParameterString(fields)}`, payment_id: paymentId });
});
app.post("/api/payfast/itn", express.urlencoded({ extended: false, verify: (req, res, buffer) => { req.rawBody = buffer.toString("utf8"); } }), async (req, res) => {
  const config = payfastConfig();
  if (!hasPayfastCredentials(config)) return res.status(503).send("PayFast is not configured.");
  const receivedSignature = req.body.signature;
  if (!secureEqual(payfastSignature(req.body, config.passphrase), receivedSignature)) return res.status(400).send("Invalid signature.");
  if (String(req.body.merchant_id || "") !== config.merchantId) return res.status(400).send("Invalid merchant.");
  const located = locatePayfastSession(text(req.body.m_payment_id, 160));
  if (!located) return res.status(404).send("Unknown payment.");
  const { subscription, session } = located;
  if (cents(req.body.amount_gross) !== session.expected_amount_cents) return res.status(400).send("Invalid amount.");
  if (req.body.custom_str2 && req.body.custom_str2 !== session.plan_id) return res.status(400).send("Invalid plan.");
  if (!(await validatePayfastSource(req.rawBody, config))) return res.status(400).send("Source validation failed.");
  const transactionId = text(req.body.pf_payment_id, 160);
  const existing = subscription.billing_history.find((item) => item.provider === "payfast" && item.provider_transaction_id === transactionId);
  if (existing) return res.status(200).send("OK");
  const recurringCharge = session.status === "COMPLETE";
  if (String(req.body.payment_status || "").toUpperCase() !== "COMPLETE") {
    if (!recurringCharge) {
      session.status = "FAILED";
      session.updated_at = new Date().toISOString();
    }
    save();
    return res.status(200).send("OK");
  }
  const paidAt = validDate(req.body.payment_date) ? req.body.payment_date : today();
  subscription.plan_id = session.plan_id;
  subscription.status = "ACTIVE";
  subscription.subscription_start_date = subscription.subscription_start_date || paidAt;
  subscription.next_billing_date = monthAfter(recurringCharge ? paidAt : (session.billing_date || paidAt));
  subscription.payfast_subscription_token = text(req.body.token || req.body.subscription_token, 500) || subscription.payfast_subscription_token || null;
  subscription.last_payment_date = paidAt;
  subscription.billing_history.push({ date: paidAt, plan_id: session.plan_id, plan_name: SUBSCRIPTION_PLANS[session.plan_id].name, description: `${SUBSCRIPTION_PLANS[session.plan_id].name} ${recurringCharge ? "recurring subscription" : "subscription"}`, amount: session.expected_amount_cents / 100, status: "PAID", reference: session.payment_id, receipt: "—", provider: "payfast", provider_transaction_id: transactionId });
  session.status = "COMPLETE";
  session.provider_transaction_id = session.provider_transaction_id || transactionId;
  session.updated_at = new Date().toISOString();
  save();
  res.status(200).send("OK");
});

app.get("/api/dashboard", auth, (req, res) => {
  const invoices = db.documents.filter((item) => item.user_id === req.user.id && item.type === "invoice");
  const quotes = db.documents.filter((item) => item.user_id === req.user.id && item.type === "quotation");
  const revenueCents = invoices.reduce((sum, item) => sum + item.amount_paid_cents, 0);
  const outstandingCents = invoices.reduce((sum, item) => sum + Math.max(0, item.total_cents - item.amount_paid_cents), 0);
  const overdueCents = invoices.filter((item) => currentStatus(item) === "OVERDUE").reduce((sum, item) => sum + Math.max(0, item.total_cents - item.amount_paid_cents), 0);
  res.json({ revenue: money(revenueCents), outstanding: money(outstandingCents), overdue: money(overdueCents), customers: db.customers.filter((item) => item.user_id === req.user.id).length, invoiceCount: invoices.length, quoteCount: quotes.length, recent: listDocuments(req.user.id, "invoice").slice(0, 6), recentQuotes: listDocuments(req.user.id, "quotation").slice(0, 5) });
});
app.get("/api/customers", auth, (req, res) => {
  const result = db.customers.filter((item) => item.user_id === req.user.id).sort((a, b) => a.name.localeCompare(b.name)).map((customer) => {
    const invoices = db.documents.filter((item) => item.user_id === req.user.id && item.customer_id === customer.id && item.type === "invoice");
    return { ...customer, invoice_count: invoices.length, balance: money(invoices.reduce((sum, item) => sum + Math.max(0, item.total_cents - item.amount_paid_cents), 0)) };
  });
  res.json(result);
});
app.get("/api/customers/:id/activity", auth, (req, res) => {
  const customer = db.customers.find((item) => item.id === Number(req.params.id) && item.user_id === req.user.id);
  if (!customer) return res.status(404).json({ error: "Customer not found." });
  const documents = db.documents.filter((item) => item.user_id === req.user.id && item.customer_id === customer.id).sort((a, b) => b.id - a.id).map((item) => presentDocument(item));
  const invoiceIds = new Set(documents.filter((item) => item.type === "invoice").map((item) => item.id));
  const payments = db.payments.filter((payment) => payment.user_id === req.user.id && invoiceIds.has(payment.document_id)).sort((a, b) => b.id - a.id).map((payment) => ({ ...payment, amount: money(payment.amount_cents) }));
  const balance = documents.filter((item) => item.type === "invoice").reduce((sum, item) => sum + Math.max(0, cents(item.balance) || 0), 0);
  res.json({ customer, documents, payments, balance: money(balance) });
});
app.post("/api/customers", auth, (req, res) => {
  const name = text(req.body.name, 160), email = text(req.body.email, 160);
  if (!name) return res.status(400).json({ error: "Customer name is required." });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Enter a valid customer email." });
  const customer = { id: idFor(db.customers), user_id: req.user.id, name, company: text(req.body.company, 160), email, phone: text(req.body.phone, 80), address: text(req.body.address, 500), created_at: new Date().toISOString() };
  db.customers.push(customer); save(); res.status(201).json({ id: customer.id, customer });
});
app.put("/api/customers/:id", auth, (req, res) => {
  const customer = db.customers.find((item) => item.id === Number(req.params.id) && item.user_id === req.user.id);
  const name = text(req.body.name, 160);
  if (!customer) return res.status(404).json({ error: "Customer not found." });
  if (!name) return res.status(400).json({ error: "Customer name is required." });
  const email = text(req.body.email, 160);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Enter a valid customer email." });
  Object.assign(customer, { name, company: text(req.body.company, 160), email, phone: text(req.body.phone, 80), address: text(req.body.address, 500), updated_at: new Date().toISOString() });
  save(); res.json({ customer });
});
app.delete("/api/customers/:id", auth, (req, res) => {
  const customer = db.customers.find((item) => item.id === Number(req.params.id) && item.user_id === req.user.id);
  if (!customer) return res.status(404).json({ error: "Customer not found." });
  if (db.documents.some((item) => item.user_id === req.user.id && item.customer_id === customer.id)) return res.status(409).json({ error: "This customer has documents and cannot be deleted." });
  db.customers = db.customers.filter((item) => item.id !== customer.id); save(); res.json({ ok: true });
});

app.get("/api/next-number", auth, (req, res) => {
  const type = String(req.query.type || "invoice");
  if (!TYPES[type]) return res.status(400).json({ error: "Invalid document type." });
  const sequence = db.sequences.find((item) => item.user_id === req.user.id && item.type === type);
  const next = sequence ? sequence.next_number : Math.max(0, ...db.documents.filter((item) => item.user_id === req.user.id && item.type === type).map((item) => numberPart(item.document_number))) + 1;
  res.json({ number: TYPES[type].prefix + "-" + String(next).padStart(4, "0") });
});
app.get("/api/documents", auth, (req, res) => {
  const type = req.query.type ? String(req.query.type) : null;
  if (type && !TYPES[type]) return res.status(400).json({ error: "Invalid document type." });
  res.json(listDocuments(req.user.id, type));
});
app.get("/api/documents/:id", auth, (req, res) => {
  const document = db.documents.find((item) => item.id === Number(req.params.id) && item.user_id === req.user.id);
  if (!document) return res.status(404).json({ error: "Document not found." });
  res.json(presentDocument(document, true));
});
app.patch("/api/documents/:id/status", auth, (req, res) => {
  const document = db.documents.find((item) => item.id === Number(req.params.id) && item.user_id === req.user.id);
  if (!document) return res.status(404).json({ error: "Document not found." });
  const status = text(req.body.status, 30).toUpperCase();
  if (!VALID_STATUSES[document.type] || !VALID_STATUSES[document.type].includes(status)) return res.status(400).json({ error: "That status is not valid for this document." });
  if (document.type === "invoice" && document.amount_paid_cents > 0 && status === "CANCELLED") return res.status(409).json({ error: "An invoice with payments cannot be cancelled. Reverse the payment first or keep the invoice active." });
  document.status = status;
  document.updated_at = new Date().toISOString();
  save();
  res.json(presentDocument(document, true));
});
app.post("/api/documents", auth, (req, res) => {
  const result = createDocument(req.user.id, req.body);
  if (result.error) return res.status(400).json({ error: result.error });
  save(); res.status(201).json(presentDocument(result.document, true));
});
function convertedDocument(userId, sourceId, targetType) {
  return db.documents.find((document) => document.user_id === userId && document.type === targetType && Number(document.source_document_id) === Number(sourceId));
}
function createFromSource(userId, source, targetType, body = {}) {
  const existing = convertedDocument(userId, source.id, targetType);
  if (existing) return { error: "This " + TYPES[source.type].label.toLowerCase() + " has already been converted to " + TYPES[targetType].label.toLowerCase() + ".", status: 409, document: existing };
  const items = db.document_items.filter((item) => item.document_id === source.id).map((item) => ({ description: item.description, quantity: item.quantity, unitPrice: money(item.unit_price_cents), discount: item.discount }));
  const issueDate = body.issueDate || today();
  return createDocument(userId, { type: targetType, customerId: source.customer_id, issueDate, dueDate: body.dueDate, vatRate: source.vat_rate, template: source.template, notes: source.notes, terms: source.terms, paymentTerms: source.payment_terms, purchaseOrderNumber: source.purchase_order_number, sourceDocumentId: source.id, status: body.status || (targetType === "sales_order" ? "CONFIRMED" : "ISSUED"), items });
}
app.post("/api/documents/:id/convert-to-sales-order", auth, (req, res) => {
  const quote = db.documents.find((document) => document.id === Number(req.params.id) && document.user_id === req.user.id && document.type === "quotation");
  if (!quote) return res.status(404).json({ error: "Quotation not found." });
  const result = createFromSource(req.user.id, quote, "sales_order", req.body);
  if (result.error) return res.status(result.status || 400).json({ error: result.error, document: result.document && presentDocument(result.document, true) });
  quote.status = "ACCEPTED"; quote.updated_at = new Date().toISOString(); save();
  res.status(201).json(presentDocument(result.document, true));
});
app.post("/api/documents/:id/convert-to-invoice", auth, (req, res, next) => {
  const source = db.documents.find((document) => document.id === Number(req.params.id) && document.user_id === req.user.id && document.type === "sales_order");
  if (!source) return next();
  const result = createFromSource(req.user.id, source, "invoice", req.body);
  if (result.error) return res.status(result.status || 400).json({ error: result.error, document: result.document && presentDocument(result.document, true) });
  source.status = "PROCESSING"; source.updated_at = new Date().toISOString(); save();
  res.status(201).json(presentDocument(result.document, true));
});
app.post("/api/documents/:id/convert-to-delivery-note", auth, (req, res) => {
  const source = db.documents.find((document) => document.id === Number(req.params.id) && document.user_id === req.user.id && document.type === "sales_order");
  if (!source) return res.status(404).json({ error: "Sales Order not found." });
  const result = createFromSource(req.user.id, source, "delivery_note", req.body);
  if (result.error) return res.status(result.status || 400).json({ error: result.error, document: result.document && presentDocument(result.document, true) });
  source.status = "FULFILLED"; source.updated_at = new Date().toISOString(); save();
  res.status(201).json(presentDocument(result.document, true));
});
app.post("/api/documents/:id/payments", auth, (req, res) => {
  const result = recordPayment(req.user.id, req.params.id, req.body);
  if (result.error) return res.status(400).json({ error: result.error });
  res.status(201).json({ payment: { ...result.payment, amount: money(result.payment.amount_cents) }, receipt: presentDocument(result.receipt, true), invoice: presentDocument(result.invoice, true) });
});
app.post("/api/documents/:id/convert-to-invoice", auth, (req, res) => {
  const quote = db.documents.find((item) => item.id === Number(req.params.id) && item.user_id === req.user.id && item.type === "quotation");
  if (!quote) return res.status(404).json({ error: "Quotation not found." });
  const existing = convertedDocument(req.user.id, quote.id, "invoice");
  if (existing) return res.status(409).json({ error: "This quotation has already been converted to an invoice.", document: presentDocument(existing, true) });
  const items = db.document_items.filter((item) => item.document_id === quote.id).map((item) => ({ description: item.description, quantity: item.quantity, unitPrice: money(item.unit_price_cents), discount: item.discount }));
  const result = createDocument(req.user.id, { type: "invoice", customerId: quote.customer_id, issueDate: today(), dueDate: req.body.dueDate, vatRate: quote.vat_rate, template: quote.template, notes: quote.notes, terms: quote.terms, paymentTerms: quote.payment_terms, sourceDocumentId: quote.id, items });
  if (result.error) return res.status(400).json({ error: result.error });
  quote.status = "ACCEPTED"; quote.updated_at = new Date().toISOString(); save();
  res.status(201).json(presentDocument(result.document, true));
});

// Compatibility endpoints retain the original invoice API while the interface uses /api/documents.
app.get("/api/invoices", auth, (req, res) => res.json(listDocuments(req.user.id, "invoice")));
app.post("/api/invoices", auth, (req, res) => {
  const result = createDocument(req.user.id, { ...req.body, type: "invoice" });
  if (result.error) return res.status(400).json({ error: result.error });
  save(); res.status(201).json({ id: result.document.id, invoiceNumber: result.document.document_number });
});
app.get("/api/invoices/:id", auth, (req, res) => {
  const document = db.documents.find((item) => item.id === Number(req.params.id) && item.user_id === req.user.id && item.type === "invoice");
  if (!document) return res.status(404).json({ error: "Invoice not found." });
  res.json(presentDocument(document, true));
});
app.post("/api/invoices/:id/payment", auth, (req, res) => {
  const result = recordPayment(req.user.id, req.params.id, req.body);
  if (result.error) return res.status(400).json({ error: result.error });
  res.json({ ok: true, amountPaid: money(result.invoice.amount_paid_cents), status: currentStatus(result.invoice), receiptId: result.receipt && result.receipt.id });
});

app.get(["/payment/success", "/payment/cancelled"], (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.get("*", (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

if (require.main === module) {
  app.listen(PORT, () => console.log("Amahle Invoice Solutions running at http://localhost:" + PORT));
}

module.exports = app;
