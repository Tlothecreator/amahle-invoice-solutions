const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const testDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "amahle-payfast-test-"));
const port = 33000 + Math.floor(Math.random() * 1000);
const baseUrl = `http://127.0.0.1:${port}`;
const credentials = { merchantId: "10000100", merchantKey: "sandbox-test-key", passphrase: "sandbox-test-passphrase" };
const deliveredCodes = [];

const encode = (value) => encodeURIComponent(String(value == null ? "" : value).trim()).replace(/%20/g, "+");
const signature = (fields) => {
  const values = Object.entries(fields).filter(([key, value]) => key !== "signature" && value !== "" && value != null).map(([key, value]) => `${key}=${encode(value)}`);
  values.push(`passphrase=${encode(credentials.passphrase)}`);
  return crypto.createHash("md5").update(values.join("&")).digest("hex");
};
const request = async (url, options = {}) => {
  const response = await fetch(baseUrl + url, options);
  const body = await response.text();
  return { status: response.status, body: body ? JSON.parse(body) : null };
};
async function waitForServer() {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try { if ((await fetch(baseUrl)).ok) return; } catch { /* server still starting */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Temporary PayFast test server did not start.");
}
async function checkout(token, planId) {
  const result = await request("/api/subscriptions/checkout", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ plan_id: planId }) });
  assert.equal(result.status, 201);
  assert.equal(result.body.mode, "sandbox");
  assert.match(result.body.redirect_url, /^https:\/\/sandbox\.payfast\.co\.za\/eng\/process\?/);
  return Object.fromEntries(new URL(result.body.redirect_url).searchParams.entries());
}
async function itn(fields) {
  const payload = { ...fields };
  payload.signature = signature(payload);
  const response = await fetch(baseUrl + "/api/payfast/itn", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(payload) });
  return { status: response.status, body: await response.text(), payload };
}
async function deliveredCodeAfter(index) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (deliveredCodes.length > index) return deliveredCodes[index];
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Expected a console-only two-factor code.");
}

const validationServer = http.createServer((request, response) => {
  let body = "";
  request.on("data", (chunk) => { body += chunk; });
  request.on("end", () => response.end(body.includes("PF-SOURCE-INVALID") ? "INVALID" : "VALID"));
});
let server;

(async () => {
  try {
    await new Promise((resolve) => validationServer.listen(0, "127.0.0.1", resolve));
    const validationUrl = `http://127.0.0.1:${validationServer.address().port}/validate`;
    server = spawn(process.execPath, [path.join(__dirname, "server.js")], {
      env: { ...process.env, NODE_ENV: "test", DATA_DIR: testDataDir, PORT: String(port), APP_URL: baseUrl, EMAIL_MODE: "console", PAYFAST_MODE: "sandbox", PAYFAST_MERCHANT_ID: credentials.merchantId, PAYFAST_MERCHANT_KEY: credentials.merchantKey, PAYFAST_PASSPHRASE: credentials.passphrase, PAYFAST_SOURCE_VALIDATION: "true", PAYFAST_VALIDATE_URL: validationUrl },
      stdio: ["ignore", "pipe", "ignore"]
    });
    server.stdout.on("data", (chunk) => {
      const match = chunk.toString().match(/Security code for payfast-test@example\.test: (\d{6})/);
      if (match) deliveredCodes.push(match[1]);
    });
    await waitForServer();
    const registrationCodeIndex = deliveredCodes.length;
    const registration = await request("/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "PayFast Test", businessName: "PayFast Test Workspace", email: "payfast-test@example.test", password: "TestPass123!" }) });
    assert.equal(registration.status, 201);
    const verification = await request("/api/auth/2fa/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pending_token: registration.body.pending_token, code: await deliveredCodeAfter(registrationCodeIndex) }) });
    assert.equal(verification.status, 200);
    const token = verification.body.token;

    const starter = await checkout(token, "starter");
    const solo = await checkout(token, "solo");
    const business = await checkout(token, "business");
    assert.equal(starter.amount, "149.00");
    assert.equal(solo.amount, "349.00");
    assert.equal(business.amount, "479.00");

    const cancelled = await fetch(baseUrl + "/payment/cancelled");
    assert.equal(cancelled.status, 200);
    const beforeFailure = await request("/api/subscription", { headers: { Authorization: `Bearer ${token}` } });
    const failure = await itn({ merchant_id: credentials.merchantId, m_payment_id: starter.m_payment_id, amount_gross: starter.amount, payment_status: "FAILED", custom_str2: "starter", pf_payment_id: "PF-FAILED-1" });
    assert.equal(failure.status, 200);
    const afterFailure = await request("/api/subscription", { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(afterFailure.body.subscription.status, "TRIAL");
    assert.equal(afterFailure.body.subscription.trial_start_date, beforeFailure.body.subscription.trial_start_date);
    assert.equal(afterFailure.body.subscription.trial_end_date, beforeFailure.body.subscription.trial_end_date);

    const invalidSignature = await fetch(baseUrl + "/api/payfast/itn", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ merchant_id: credentials.merchantId, m_payment_id: solo.m_payment_id, amount_gross: solo.amount, payment_status: "COMPLETE", custom_str2: "solo", pf_payment_id: "PF-BAD-SIGNATURE", signature: "invalid" }) });
    assert.equal(invalidSignature.status, 400);
    const wrongAmount = await itn({ merchant_id: credentials.merchantId, m_payment_id: solo.m_payment_id, amount_gross: "1.00", payment_status: "COMPLETE", custom_str2: "solo", pf_payment_id: "PF-WRONG-AMOUNT" });
    assert.equal(wrongAmount.status, 400);
    const invalidSource = await itn({ merchant_id: credentials.merchantId, m_payment_id: business.m_payment_id, amount_gross: business.amount, payment_status: "COMPLETE", custom_str2: "business", pf_payment_id: "PF-SOURCE-INVALID" });
    assert.equal(invalidSource.status, 400);

    const successful = await itn({ merchant_id: credentials.merchantId, m_payment_id: solo.m_payment_id, amount_gross: solo.amount, payment_status: "COMPLETE", custom_str2: "solo", pf_payment_id: "PF-COMPLETE-1", subscription_token: "safe-sandbox-token" });
    assert.equal(successful.status, 200);
    const active = await request("/api/subscription", { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(active.body.subscription.status, "ACTIVE");
    assert.equal(active.body.subscription.plan_id, "solo");
    assert.equal(active.body.subscription.billing_history.length, 1);
    assert.equal(active.body.subscription.billing_history[0].provider_transaction_id, "PF-COMPLETE-1");
    const duplicate = await itn({ merchant_id: credentials.merchantId, m_payment_id: solo.m_payment_id, amount_gross: solo.amount, payment_status: "COMPLETE", custom_str2: "solo", pf_payment_id: "PF-COMPLETE-1", subscription_token: "safe-sandbox-token" });
    assert.equal(duplicate.status, 200);
    const afterDuplicate = await request("/api/subscription", { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(afterDuplicate.body.subscription.billing_history.length, 1);
    const recurring = await itn({ merchant_id: credentials.merchantId, m_payment_id: solo.m_payment_id, amount_gross: solo.amount, payment_status: "COMPLETE", custom_str2: "solo", pf_payment_id: "PF-RECURRING-2", subscription_token: "safe-sandbox-token" });
    assert.equal(recurring.status, 200);
    const afterRecurring = await request("/api/subscription", { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(afterRecurring.body.subscription.status, "ACTIVE");
    assert.equal(afterRecurring.body.subscription.billing_history.length, 2);
    assert.equal(afterRecurring.body.subscription.billing_history[1].description, "Amahle Solo recurring subscription");
    console.log("PayFast sandbox checkout and ITN test passed.");
  } finally {
    server?.kill();
    await new Promise((resolve) => validationServer.close(resolve));
    fs.rmSync(testDataDir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});