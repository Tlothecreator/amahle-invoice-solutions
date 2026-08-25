const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const testDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "amahle-two-factor-test-"));
const port = 34000 + Math.floor(Math.random() * 1000);
const baseUrl = `http://127.0.0.1:${port}`;
const deliveredCodes = [];
let server;

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const request = async (url, options = {}) => {
  const response = await fetch(baseUrl + url, options);
  const body = await response.text();
  return { status: response.status, body: body ? JSON.parse(body) : null };
};
const post = (url, body) => request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
async function waitForServer() {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try { if ((await fetch(baseUrl)).ok) return; } catch { /* server still starting */ }
    await delay(100);
  }
  throw new Error("Temporary two-factor test server did not start.");
}
async function deliveredCodeAfter(index) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (deliveredCodes.length > index) return deliveredCodes[index];
    await delay(50);
  }
  throw new Error("Expected a console-only two-factor code.");
}
async function passwordLogin() {
  const codeIndex = deliveredCodes.length;
  const result = await post("/api/auth/login", { email: "two-factor@example.test", password: "TestPass123!" });
  assert.equal(result.status, 200);
  assert.ok(result.body.pending_token);
  assert.equal(result.body.token, undefined);
  return { pendingToken: result.body.pending_token, code: await deliveredCodeAfter(codeIndex) };
}

(async () => {
  try {
    server = spawn(process.execPath, [path.join(__dirname, "server.js")], {
      env: { ...process.env, NODE_ENV: "test", DATA_DIR: testDataDir, PORT: String(port), EMAIL_MODE: "console", TWO_FACTOR_CODE_TTL_MS: "5000", TWO_FACTOR_RESEND_COOLDOWN_MS: "1500" },
      stdio: ["ignore", "pipe", "pipe"]
    });
    server.stdout.on("data", (chunk) => {
      const match = chunk.toString().match(/Security code for two-factor@example\.test: (\d{6})/);
      if (match) deliveredCodes.push(match[1]);
    });
    await waitForServer();

    const registrationCodeIndex = deliveredCodes.length;
    const registration = await post("/api/auth/register", { name: "Two Factor Test", businessName: "Two Factor Test Workspace", email: "two-factor@example.test", password: "TestPass123!" });
    assert.equal(registration.status, 201);
    assert.ok(registration.body.pending_token);
    await deliveredCodeAfter(registrationCodeIndex);

    const wrongPassword = await post("/api/auth/login", { email: "two-factor@example.test", password: "not-the-password" });
    assert.equal(wrongPassword.status, 401);

    const firstLogin = await passwordLogin();
    const pendingAccess = await request("/api/me", { headers: { Authorization: `Bearer ${firstLogin.pendingToken}` } });
    assert.equal(pendingAccess.status, 401);
    const wrongCode = await post("/api/auth/2fa/verify", { pending_token: firstLogin.pendingToken, code: "000000" });
    assert.equal(wrongCode.status, 401);
    const verified = await post("/api/auth/2fa/verify", { pending_token: firstLogin.pendingToken, code: firstLogin.code });
    assert.equal(verified.status, 200);
    assert.ok(verified.body.token);
    const authenticatedAccess = await request("/api/me", { headers: { Authorization: `Bearer ${verified.body.token}` } });
    assert.equal(authenticatedAccess.status, 200);
    const reusedCode = await post("/api/auth/2fa/verify", { pending_token: firstLogin.pendingToken, code: firstLogin.code });
    assert.equal(reusedCode.status, 401);

    const expiringLogin = await passwordLogin();
    await delay(5100);
    const expiredCode = await post("/api/auth/2fa/verify", { pending_token: expiringLogin.pendingToken, code: expiringLogin.code });
    assert.equal(expiredCode.status, 401);

    const attemptsLogin = await passwordLogin();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const incorrect = await post("/api/auth/2fa/verify", { pending_token: attemptsLogin.pendingToken, code: "000000" });
      assert.equal(incorrect.status, 401);
    }
    const blockedCorrectCode = await post("/api/auth/2fa/verify", { pending_token: attemptsLogin.pendingToken, code: attemptsLogin.code });
    assert.equal(blockedCorrectCode.status, 401);

    const resendLogin = await passwordLogin();
    const rateLimitedResend = await post("/api/auth/2fa/resend", { pending_token: resendLogin.pendingToken });
    assert.equal(rateLimitedResend.status, 429);
    await delay(1600);
    const resendCodeIndex = deliveredCodes.length;
    const resent = await post("/api/auth/2fa/resend", { pending_token: resendLogin.pendingToken });
    assert.equal(resent.status, 200);
    const resentCode = await deliveredCodeAfter(resendCodeIndex);
    const oldCodeWithNewSession = await post("/api/auth/2fa/verify", { pending_token: resent.body.pending_token, code: resendLogin.code });
    assert.equal(oldCodeWithNewSession.status, 401);
    const resentVerification = await post("/api/auth/2fa/verify", { pending_token: resent.body.pending_token, code: resentCode });
    assert.equal(resentVerification.status, 200);

    assert.deepEqual(fs.readdirSync(testDataDir).sort(), ["data.json"]);
    console.log("Two-factor password login test passed.");
  } finally {
    server?.kill();
    fs.rmSync(testDataDir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});