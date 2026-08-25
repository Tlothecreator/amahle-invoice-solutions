const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const testDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "amahle-subscription-test-"));
process.env.DATA_DIR = testDataDir;

let source = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
source = source.replace(/if \(require\.main === module\) \{[\s\S]*?\n\}\n\nmodule\.exports = app;/, "module.exports = app;");
source += `
const activeUser = { id: 991, created_at: "2026-08-23T00:00:00.000Z" };
const expiredUser = {
  id: 992,
  subscription: {
    plan_id: "standard", status: "TRIAL", trial_start_date: "2000-01-01", trial_end_date: "2000-01-31",
    subscription_start_date: null, next_billing_date: null, cancelled_at: null, billing_history: []
  }
};
db.users.push(activeUser, expiredUser);
const active = publicSubscription(activeUser);
assert.equal(active.status, "TRIAL");
assert.equal(active.plan.id, "starter");
assert.deepEqual(active.plans.map((plan) => [plan.id, plan.monthly_price]), [["starter", 149], ["solo", 349], ["business", 479]]);
assert.equal(active.trial_start_date, "2026-08-23");
assert.equal(active.trial_end_date, "2026-09-22");
assert.equal(active.access_active, true);
let guardResult = { next: false, status: null };
requireActiveSubscription(
  { user: { id: expiredUser.id } },
  { status: (status) => { guardResult.status = status; return { json: (body) => { guardResult.body = body; } }; } },
  () => { guardResult.next = true; }
);
assert.equal(guardResult.next, false);
assert.equal(guardResult.status, 402);
assert.equal(guardResult.body.subscription.status, "EXPIRED");
console.log("Subscription lifecycle guard test passed.");
`;

try {
  eval(source);
} finally {
  fs.rmSync(testDataDir, { recursive: true, force: true });
}