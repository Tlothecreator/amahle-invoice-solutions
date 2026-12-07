let token = localStorage.getItem("amahle_token");
let user = null;
let customers = [];
let documentsByType = { invoice: [], quotation: [], sales_order: [], delivery_note: [], receipt: [] };
let pendingLogo = "";
let selectedTemplate = "amahle-classic";
let subscriptionInfo = null;
let selectedCheckoutPlanId = null;
let pendingAuthenticationToken = sessionStorage.getItem("amahle_pending_authentication");

const $ = (id) => document.getElementById(id);
const TYPES = {
  invoice: { label: "Invoice", plural: "Invoices", prefix: "INV" },
  quotation: { label: "Quotation", plural: "Quotations", prefix: "QUO" },
  sales_order: { label: "Sales Order", plural: "Sales Orders", prefix: "SO" },
  delivery_note: { label: "Delivery Note", plural: "Delivery notes", prefix: "DN" },
  receipt: { label: "Receipt", plural: "Receipts", prefix: "REC" }
};
const TEMPLATES = [
  { id: "amahle-classic", name: "Amahle Classic", note: "Warm, balanced and familiar" },
  { id: "amahle-edge", name: "Amahle Edge", note: "Bold geometry for modern teams" },
  { id: "amahle-executive", name: "Amahle Executive", note: "Formal confidence, quietly premium" },
  { id: "amahle-south", name: "Amahle South", note: "Rooted, warm and distinctly local" },
  { id: "amahle-minimal", name: "Amahle Minimal", note: "Clean space for clear decisions" }
];

const money = (amount, currency = "ZAR") => new Intl.NumberFormat("en-ZA", { style: "currency", currency, minimumFractionDigits: 2 }).format(Number(amount) || 0);
const dateLabel = (value) => {
  if (!value) return "—";
  const date = new Date(value + "T12:00:00");
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("en-ZA", { day: "numeric", month: "short", year: "numeric" }).format(date);
};
const esc = (value) => String(value == null ? "" : value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[character]));
const isoDate = (date = new Date()) => {
  const copy = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return copy.toISOString().slice(0, 10);
};
const addDays = (days) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return isoDate(date);
};
const api = async (url, options = {}) => {
  options.headers = { ...(options.headers || {}), ...(token ? { Authorization: "Bearer " + token } : {}) };
  if (options.body && typeof options.body !== "string") {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(options.body);
  }
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || "The server could not complete that request.");
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
};
function toast(message) {
  const element = document.createElement("div");
  element.className = "toast";
  element.textContent = message;
  $("toast").appendChild(element);
  setTimeout(() => element.remove(), 3500);
}
function showRegister() { $("twoFactorForm").classList.add("hidden"); $("loginForm").classList.add("hidden"); $("registerForm").classList.remove("hidden"); }
function showLogin() { $("twoFactorForm").classList.add("hidden"); $("registerForm").classList.add("hidden"); $("loginForm").classList.remove("hidden"); }
function beginTwoFactorVerification(data) {
  pendingAuthenticationToken = data.pending_token;
  sessionStorage.setItem("amahle_pending_authentication", pendingAuthenticationToken);
  $("loginForm").classList.add("hidden");
  $("registerForm").classList.add("hidden");
  $("twoFactorForm").classList.remove("hidden");
  $("twoFactorCode").value = "";
  $("twoFactorMessage").textContent = "";
  $("twoFactorCode").focus();
}
function sanitizeTwoFactorCode() { $("twoFactorCode").value = $("twoFactorCode").value.replace(/\D/g, "").slice(0, 6); }
function togglePassword(id, button) {
  const input = $(id);
  const visible = input.type === "text";
  input.type = visible ? "password" : "text";
  button.textContent = visible ? "Show" : "Hide";
  button.setAttribute("aria-label", visible ? "Show password" : "Hide password");
}
function initPromoCarousel() {
  const carousel = document.querySelector(".promo-carousel");
  if (!carousel) return;
  const slides = [...carousel.querySelectorAll(".promo-slide")];
  const dots = [...carousel.querySelectorAll(".promo-dot")];
  let current = 0;
  let timer;
  const show = (index) => {
    current = (index + slides.length) % slides.length;
    slides.forEach((slide, position) => slide.classList.toggle("active", position === current));
    dots.forEach((dot, position) => { dot.classList.toggle("active", position === current); dot.setAttribute("aria-current", position === current ? "true" : "false"); });
  };
  const restart = () => { clearInterval(timer); timer = setInterval(() => show(current + 1), 5000); };
  carousel.querySelector(".promo-prev").addEventListener("click", () => { show(current - 1); restart(); });
  carousel.querySelector(".promo-next").addEventListener("click", () => { show(current + 1); restart(); });
  dots.forEach((dot, position) => dot.addEventListener("click", () => { show(position); restart(); }));
  carousel.addEventListener("mouseenter", () => clearInterval(timer));
  carousel.addEventListener("mouseleave", restart);
  show(0); restart();
}
initPromoCarousel();
async function register() {
  try {
    const data = await api("/api/auth/register", { method: "POST", body: { name: $("regName").value, businessName: $("regBusiness").value, email: $("regEmail").value, password: $("regPassword").value } });
    beginTwoFactorVerification(data);
  } catch (error) { toast(error.message); }
}
async function login() {
  try {
    const data = await api("/api/auth/login", { method: "POST", body: { email: $("loginEmail").value, password: $("loginPassword").value } });
    beginTwoFactorVerification(data);
  } catch (error) { toast(error.message); }
}
async function continueAsDemo() {
  try {
    const data = await api("/api/auth/demo", { method: "POST" });
    token = data.token;
    localStorage.setItem("amahle_token", token);
    user = data.user;
    await startApp();
    toast("Demo workspace loaded. Changes are disabled.");
  } catch (error) { toast(error.message); }
}
async function verifyTwoFactorLogin() {
  const code = $("twoFactorCode").value;
  if (!/^\d{6}$/.test(code)) { $("twoFactorMessage").textContent = "Enter the 6-digit security code."; return; }
  try {
    const data = await api("/api/auth/2fa/verify", { method: "POST", body: { pending_token: pendingAuthenticationToken, code } });
    sessionStorage.removeItem("amahle_pending_authentication");
    pendingAuthenticationToken = null;
    token = data.token; localStorage.setItem("amahle_token", token); user = data.user; startApp(); toast("Welcome back.");
  } catch (error) { $("twoFactorMessage").textContent = error.message; }
}
async function resendTwoFactorCode() {
  try {
    const data = await api("/api/auth/2fa/resend", { method: "POST", body: { pending_token: pendingAuthenticationToken } });
    beginTwoFactorVerification(data);
    $("twoFactorMessage").textContent = "A new security code was sent to your registered email.";
  } catch (error) { $("twoFactorMessage").textContent = error.message; }
}
function cancelTwoFactorLogin() {
  sessionStorage.removeItem("amahle_pending_authentication");
  pendingAuthenticationToken = null;
  $("twoFactorCode").value = "";
  showLogin();
}
function logout() { localStorage.removeItem("amahle_token"); token = null; location.reload(); }
async function boot() {
  if (!token) {
    if (pendingAuthenticationToken) beginTwoFactorVerification({ pending_token: pendingAuthenticationToken });
    return;
  }
  try { await startApp(); } catch { logout(); }
}
async function startApp() {
  $("authScreen").classList.add("hidden"); $("app").classList.remove("hidden");
  user = await api("/api/me");
  document.body.classList.toggle("demo-mode", Boolean(user.demo));
  $("userName").textContent = user.name.split(" ")[0] || "there";
  $("topbarBusiness").textContent = user.business.businessName || "Amahle workspace";
  $("todayLabel").textContent = new Intl.DateTimeFormat("en-ZA", { weekday: "long", day: "numeric", month: "long" }).format(new Date());
  selectedTemplate = user.business.defaultTemplate || "amahle-classic";
  await loadSubscription();
  loadSettings();
  handlePaymentReturn();
  if (!hasActiveSubscription()) { showSubscriptionRequired(); return; }
  await Promise.all([loadCustomers(), loadAllDocuments(), loadDashboard()]);
}
boot();

document.querySelectorAll(".nav").forEach((button) => button.addEventListener("click", () => navigate(button.dataset.page)));
function navigate(page) {
  if (!hasActiveSubscription() && !["subscription", "settings", "subscription-required"].includes(page)) page = "subscription-required";
  const destination = $(page);
  if (!destination) return;
  document.querySelectorAll(".page").forEach((element) => element.classList.remove("active-page"));
  destination.classList.add("active-page");
  document.querySelectorAll(".nav").forEach((element) => element.classList.toggle("active", element.dataset.page === page));
  $("topbarSection").textContent = page === "dashboard" ? "Overview" : page === "subscription" ? "Subscription" : page === "subscription-required" ? "Subscription required" : (TYPES[page.replace("-", "_")] || { plural: page.replace("-", " ") }).plural;
  document.querySelector(".sidebar").classList.remove("open");
}
function toggleSidebar() { document.querySelector(".sidebar").classList.toggle("open"); }

function hasActiveSubscription() { return Boolean(subscriptionInfo && subscriptionInfo.subscription && subscriptionInfo.subscription.access_active); }
async function loadSubscription() {
  subscriptionInfo = await api("/api/subscription");
  user.subscription = subscriptionInfo.subscription;
  renderSubscription();
}
function renderSubscription() {
  if (!subscriptionInfo) return;
  const subscription = subscriptionInfo.subscription;
  const plan = subscription.plan;
  $("subscriptionPlanName").textContent = plan.name;
  $("subscriptionPrice").innerHTML = `${money(plan.monthly_price, plan.currency)} <span>/ month</span>`;
  $("subscriptionStatus").className = "status status-" + subscription.status.toLowerCase();
  $("subscriptionStatus").textContent = subscription.status.replace("_", " ");
  $("subscriptionBusiness").textContent = subscriptionInfo.business_name;
  const dates = subscription.status === "TRIAL" ? [["Trial start", dateLabel(subscription.trial_start_date)], ["Trial ends", dateLabel(subscription.trial_end_date)], ["Days remaining", subscription.days_remaining + (subscription.days_remaining === 1 ? " day" : " days")]] : [["Subscription start", dateLabel(subscription.subscription_start_date)], ["Next billing", dateLabel(subscription.next_billing_date)], ["Cancelled", dateLabel(subscription.cancelled_at)]];
  $("subscriptionDates").innerHTML = dates.map(([label, value]) => `<div><span>${esc(label)}</span><b>${esc(value)}</b></div>`).join("");
  $("planChoices").innerHTML = subscription.plans.map((option) => subscriptionPlanCard(option, subscription.plan_id)).join("");
  const history = subscription.billing_history || [];
  $("billingHistory").innerHTML = history.length ? history.map((entry) => `<tr><td>${dateLabel(entry.date)}</td><td>${esc(entry.plan_name || plan.name)}</td><td>${esc(entry.description)}</td><td>${money(entry.amount, plan.currency)}</td><td>${statusBadge(entry.status)}</td><td>${esc(entry.reference || "—")}</td><td>${esc(entry.receipt || "—")}</td></tr>`).join("") : emptyRow(7, "No subscription payments yet.");
  renderSubscriptionWarning();
  renderSettingsSubscription();
}
function subscriptionPlanCard(plan, currentPlanId) {
  const current = plan.id === currentPlanId;
  const features = (plan.features || []).map((feature) => `<li>${esc(feature)}</li>`).join("");
  const comingSoon = (plan.coming_soon || []).map((feature) => `<li class="coming-soon"><span>${esc(feature)}</span><em>Coming soon</em></li>`).join("");
  return `<article class="plan-choice panel ${current ? "current-plan" : ""}">${plan.id === "solo" ? `<span class="popular-plan">Popular</span>` : ""}<div class="plan-choice-head"><p class="eyebrow">${current ? "Current plan" : "Amahle plan"}</p><h3>${esc(plan.name)}</h3><p class="plan-price">${money(plan.monthly_price, plan.currency)} <span>/ month</span></p><p class="plan-audience">${esc(plan.audience)}</p></div><ul class="plan-feature-list">${features}${comingSoon}</ul><button class="btn ${current ? "btn-quiet" : "btn-primary"} btn-block" onclick="openCheckoutModal('${esc(plan.id)}')">${current ? "Review current plan" : "Choose " + esc(plan.name.replace("Amahle ", ""))}</button></article>`;
}
function renderSubscriptionWarning() {
  const subscription = subscriptionInfo && subscriptionInfo.subscription;
  const banner = $("trialWarning");
  if (!subscription || subscription.status !== "TRIAL" || subscription.days_remaining > 14) { banner.classList.add("hidden"); return; }
  const days = subscription.days_remaining;
  const message = days <= 3 ? `Your trial ends in ${days} day${days === 1 ? "" : "s"}. Subscribe to keep uninterrupted access.` : days <= 7 ? `${days} days left in your Amahle trial.` : `Your Amahle free trial ends in ${days} days.`;
  banner.innerHTML = `<span>${esc(message)}</span><button class="link-button" onclick="navigate('subscription')">Manage subscription</button>`;
  banner.classList.remove("hidden");
}
function renderSettingsSubscription() {
  const subscription = subscriptionInfo && subscriptionInfo.subscription;
  if (!subscription) return;
  $("settingsSubscription").innerHTML = `<div><p class="eyebrow">Amahle subscription</p><h2>${esc(subscription.plan.name)}</h2><p class="muted">Keep your workspace billing details close at hand.</p></div><div class="settings-subscription-details"><span>Plan<b>${esc(subscription.plan.name)}</b></span><span>Status${statusBadge(subscription.status)}</span><span>Trial end<b>${dateLabel(subscription.trial_end_date)}</b></span><span>Next billing<b>${dateLabel(subscription.next_billing_date)}</b></span></div><button type="button" class="btn btn-quiet" onclick="navigate('subscription')">Manage subscription</button>`;
}
function showSubscriptionRequired() {
  document.body.classList.add("subscription-locked");
  navigate("subscription-required");
}
async function openCheckoutModal(planId) {
  try {
    const checkout = await api("/api/subscription/checkout-preparation", { method: "POST", body: { planId: planId || subscriptionInfo.subscription.plan_id } });
    $("checkoutTitle").textContent = checkout.plan.name;
    $("checkoutPrice").textContent = money(checkout.plan.monthly_price, checkout.plan.currency) + " / month";
    $("checkoutSummary").innerHTML = `<p><span>Monthly subscription</span><b>${money(checkout.subtotal, checkout.plan.currency)}</b></p><p><span>VAT (${checkout.vat_rate}%)</span><b>${money(checkout.vat, checkout.plan.currency)}</b></p><p class="grand-total"><span>Total</span><b>${money(checkout.total, checkout.plan.currency)}</b></p>`;
    $("checkoutMessage").textContent = "";
    selectedCheckoutPlanId = checkout.plan.id;
    $("starterPayShap").open = false;
    $("starterPayShap").classList.toggle("hidden", checkout.plan.id !== "starter" || checkout.total !== 149);
    $("payfastTestMode").classList.toggle("hidden", subscriptionInfo.subscription.payfast_mode !== "sandbox");
    $("checkoutModal").classList.remove("hidden");
  } catch (error) { toast(error.message); }
}
async function continueToPayment() {
  try {
    const checkout = await api("/api/subscriptions/checkout", { method: "POST", body: { plan_id: selectedCheckoutPlanId } });
    const checkoutUrl = new URL(checkout.redirect_url);
    const form = document.createElement("form");
    form.method = "post";
    form.action = `${checkoutUrl.origin}${checkoutUrl.pathname}`;
    for (const [name, value] of checkoutUrl.searchParams) {
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = name;
      input.value = value;
      form.appendChild(input);
    }
    document.body.appendChild(form);
    form.submit();
  } catch (error) {
    $("checkoutMessage").textContent = error.message;
  }
}
function handlePaymentReturn() {
  if (location.pathname === "/payment/success") {
    navigate("subscription");
    toast("Payment was submitted to PayFast and is being verified. Your subscription will activate only after confirmation.");
  } else if (location.pathname === "/payment/cancelled") {
    navigate("subscription");
    toast("Payment was not completed. Your current Amahle trial remains active.");
  }
}

async function loadDashboard() {
  const data = await api("/api/dashboard");
  $("statRevenue").textContent = money(data.revenue);
  $("statOutstanding").textContent = money(data.outstanding);
  $("statOverdue").textContent = money(data.overdue);
  $("statCustomers").textContent = data.customers;
  $("statInvoices").textContent = data.invoiceCount;
  $("recentInvoices").innerHTML = data.recent.length ? data.recent.map((document) => dashboardInvoiceRow(document)).join("") : emptyRow(6, "No invoices yet. Create your first invoice.");
  $("recentQuotes").innerHTML = data.recentQuotes.length ? data.recentQuotes.map((document) => `<button class="mini-document" onclick="viewDocument(${document.id})"><span class="doc-mark">◇</span><span><b>${esc(document.document_number)}</b><small>${esc(document.customer_name)}</small></span><strong>${money(document.total, document.currency)}</strong></button>`).join("") : `<div class="empty-state">No quotations yet.</div>`;
}
function dashboardInvoiceRow(document) {
  return `<tr><td><b>${esc(document.document_number)}</b></td><td>${esc(document.customer_name)}</td><td>${dateLabel(document.due_date)}</td><td><b>${money(document.total, document.currency)}</b></td><td>${statusBadge(document.status)}</td><td><button class="table-action" onclick="viewDocument(${document.id})">View</button></td></tr>`;
}
async function loadCustomers() {
  customers = await api("/api/customers");
  renderCustomers();
  fillCustomerSelect();
}
function renderCustomers() {
  const query = ($("customerSearch") ? $("customerSearch").value : "").toLowerCase();
  const list = customers.filter((customer) => (customer.name + " " + customer.company + " " + customer.email).toLowerCase().includes(query));
  $("customerGrid").innerHTML = list.length ? list.map((customer) => `<article class="customer-card"><div class="customer-avatar">${esc((customer.name || "?").slice(0, 1))}</div><div class="customer-main"><h3>${esc(customer.name)}</h3><p>${esc(customer.company || "Individual customer")}</p><a href="mailto:${esc(customer.email)}">${esc(customer.email || "No email")}</a></div><div class="customer-balance"><span>Outstanding</span><strong>${money(customer.balance)}</strong></div><div class="customer-meta"><span>${esc(customer.phone || "No phone")}</span><span>${customer.invoice_count} invoice${customer.invoice_count === 1 ? "" : "s"}</span></div><div class="customer-actions"><button class="table-action" onclick="openCustomerActivity(${customer.id})">Activity</button><button class="table-action" onclick="openCustomerModalById(${customer.id})">Edit</button><button class="table-action danger-action" onclick="deleteCustomer(${customer.id})">Delete</button></div></article>`).join("") : `<div class="empty-card"><h3>No customers found</h3><p>Add a customer before preparing a document.</p></div>`;
}
function fillCustomerSelect() {
  $("documentCustomer").innerHTML = customers.length ? customers.map((customer) => `<option value="${customer.id}">${esc(customer.name)}${customer.company ? " — " + esc(customer.company) : ""}</option>`).join("") : `<option value="">Add a customer first</option>`;
}
function fillReceiptInvoiceSelect() {
  const customerId = Number($("documentCustomer").value);
  const invoices = documentsByType.invoice.filter((invoice) => invoice.customer_id === customerId && Number(invoice.balance) > 0 && !["CANCELLED", "DRAFT"].includes(invoice.status));
  $("receiptInvoice").innerHTML = invoices.length ? `<option value="">Choose an invoice</option>${invoices.map((invoice) => `<option value="${invoice.id}">${esc(invoice.document_number)} — ${money(invoice.balance, invoice.currency)} outstanding</option>`).join("")}` : `<option value="">No outstanding invoices</option>`;
  handleReceiptInvoiceChange();
}
function handleCustomerChange() {
  if ($("documentType").value === "receipt") fillReceiptInvoiceSelect();
  updateLivePreview();
}
function openCustomerModal(customer = null) {
  $("customerId").value = customer ? customer.id : "";
  $("customerName").value = customer ? customer.name : "";
  $("customerCompany").value = customer ? customer.company : "";
  $("customerEmail").value = customer ? customer.email : "";
  $("customerPhone").value = customer ? customer.phone : "";
  $("customerAddress").value = customer ? customer.address : "";
  $("customerModalTitle").textContent = customer ? "Edit customer" : "Add customer";
  $("customerModal").classList.remove("hidden");
}
function openCustomerModalById(id) { openCustomerModal(customers.find((customer) => customer.id === id)); }
function closeModal(id) { $(id).classList.add("hidden"); }
async function saveCustomer() {
  try {
    const id = $("customerId").value;
    const body = { name: $("customerName").value, company: $("customerCompany").value, email: $("customerEmail").value, phone: $("customerPhone").value, address: $("customerAddress").value };
    await api(id ? "/api/customers/" + id : "/api/customers", { method: id ? "PUT" : "POST", body });
    closeModal("customerModal"); await loadCustomers(); toast(id ? "Customer updated." : "Customer added.");
  } catch (error) { toast(error.message); }
}
async function deleteCustomer(id) {
  if (!confirm("Delete this customer? This is only possible when they have no documents.")) return;
  try { await api("/api/customers/" + id, { method: "DELETE" }); await loadCustomers(); toast("Customer deleted."); } catch (error) { toast(error.message); }
}
async function openCustomerActivity(id) {
  try {
    const data = await api("/api/customers/" + id + "/activity");
    $("customerActivityTitle").textContent = data.customer.name;
    $("customerActivitySummary").innerHTML = `<div><span>Company</span><b>${esc(data.customer.company || "Individual customer")}</b></div><div><span>Outstanding</span><b>${money(data.balance)}</b></div><div><span>Documents</span><b>${data.documents.length}</b></div><div><span>Payments</span><b>${data.payments.length}</b></div>`;
    $("customerActivityList").innerHTML = data.documents.length ? data.documents.map((document) => `<button class="activity-row" onclick="closeModal('customerActivityModal');viewDocument(${document.id})"><span><b>${esc(document.document_number)}</b><small>${esc((TYPES[document.type] || {label:'Document'}).label)} · ${dateLabel(document.issue_date)}</small></span><span>${statusBadge(document.status)}<strong>${document.type === 'delivery_note' ? '' : money(document.total, document.currency)}</strong></span></button>`).join("") : `<div class="empty-state">No documents for this customer yet.</div>`;
    $("customerActivityModal").classList.remove("hidden");
  } catch (error) { toast(error.message); }
}

async function loadAllDocuments() {
  const results = await Promise.allSettled(Object.keys(documentsByType).map(async (type) => [type, await api("/api/documents?type=" + type)]));
  results.forEach((result, index) => {
    const type = Object.keys(documentsByType)[index];
    if (result.status !== "fulfilled") {
      const count = $(type + "Count");
      if (count) count.textContent = "Unavailable";
      const list = $(type + "List");
      if (list) list.innerHTML = emptyRow(type === "invoice" ? 8 : type === "quotation" || type === "sales_order" ? 7 : 6, result.reason && result.reason.message ? result.reason.message : "Could not load documents.");
      return;
    }
    const [, documents] = result.value;
    documentsByType[type] = documents;
    renderDocumentList(type);
  });
}
function emptyRow(columns, message) { return `<tr><td colspan="${columns}" class="empty-row">${message}</td></tr>`; }
function statusBadge(status) { return `<span class="status status-${esc(status).toLowerCase()}">${esc(status.replace("_", " "))}</span>`; }
function renderDocumentList(type) {
  const input = $(type + "Search");
  const query = (input ? input.value : "").toLowerCase();
  const list = documentsByType[type].filter((document) => (document.document_number + " " + document.customer_name + " " + document.customer_company).toLowerCase().includes(query));
  $(type + "Count").textContent = list.length + " " + (list.length === 1 ? "document" : "documents");
  if (type === "invoice") {
    $("invoiceList").innerHTML = list.length ? list.map((document) => `<tr><td><b>${esc(document.document_number)}</b></td><td>${customerCell(document)}</td><td>${dateLabel(document.issue_date)}</td><td>${dateLabel(document.due_date)}</td><td><b>${money(document.total, document.currency)}</b></td><td>${money(document.balance, document.currency)}</td><td>${statusBadge(document.status)}</td><td>${documentActions(document)}</td></tr>`).join("") : emptyRow(8, "No invoices found.");
  } else if (type === "quotation") {
    $("quotationList").innerHTML = list.length ? list.map((document) => `<tr><td><b>${esc(document.document_number)}</b></td><td>${customerCell(document)}</td><td>${dateLabel(document.issue_date)}</td><td>${dateLabel(document.due_date)}</td><td><b>${money(document.total, document.currency)}</b></td><td>${statusBadge(document.status)}</td><td>${documentActions(document)}</td></tr>`).join("") : emptyRow(7, "No quotations found.");
  } else if (type === "sales_order") {
    $("sales_orderList").innerHTML = list.length ? list.map((document) => `<tr><td><b>${esc(document.document_number)}</b></td><td>${customerCell(document)}</td><td>${dateLabel(document.issue_date)}</td><td>${esc(document.purchase_order_number || "—")}</td><td><b>${money(document.total, document.currency)}</b></td><td>${statusBadge(document.status)}</td><td>${documentActions(document)}</td></tr>`).join("") : emptyRow(7, "No Sales Orders found.");
  } else if (type === "delivery_note") {
    $("delivery_noteList").innerHTML = list.length ? list.map((document) => `<tr><td><b>${esc(document.document_number)}</b></td><td>${customerCell(document)}</td><td>${dateLabel(document.issue_date)}</td><td>Delivery record</td><td>${statusBadge(document.status)}</td><td>${documentActions(document)}</td></tr>`).join("") : emptyRow(6, "No delivery notes found.");
  } else {
    $("receiptList").innerHTML = list.length ? list.map((document) => `<tr><td><b>${esc(document.document_number)}</b></td><td>${customerCell(document)}</td><td>${dateLabel(document.issue_date)}</td><td><b>${money(document.amount_received, document.currency)}</b></td><td>${statusBadge(document.status)}</td><td>${documentActions(document)}</td></tr>`).join("") : emptyRow(6, "No receipts found.");
  }
}
function customerCell(document) { return esc(document.customer_name) + (document.customer_company ? `<small>${esc(document.customer_company)}</small>` : ""); }
function documentActions(document) {
  let actions = `<button class="table-action" onclick="viewDocument(${document.id})">View</button>`;
  if (document.type === "invoice" && !["PAID", "CANCELLED", "DRAFT"].includes(document.status)) actions += `<button class="table-action" onclick="openPaymentModal(${document.id})">Payment</button>`;
  if (document.type === "quotation" && !["ACCEPTED", "DECLINED", "EXPIRED"].includes(document.status)) actions += `<button class="table-action" onclick="convertQuote(${document.id})">Invoice</button>`;
  if (document.type === "quotation" && !["ACCEPTED", "DECLINED", "EXPIRED"].includes(document.status)) actions += `<button class="table-action" onclick="convertQuoteToSalesOrder(${document.id})">Sales Order</button>`;
  if (document.type === "sales_order" && document.status !== "CANCELLED") actions += `<button class="table-action" onclick="convertSalesOrder(${document.id},'invoice')">Invoice</button>`;
  if (document.type === "sales_order" && !["CANCELLED", "FULFILLED"].includes(document.status)) actions += `<button class="table-action" onclick="convertSalesOrder(${document.id},'delivery-note')">Delivery note</button>`;
  return actions;
}

function startPaymentFlow() {
  const outstanding = documentsByType.invoice.filter((document) => Number(document.balance) > 0 && !["CANCELLED", "DRAFT"].includes(document.status));
  if (!outstanding.length) { navigate("invoices"); toast("There are no issued invoices with an outstanding balance."); return; }
  if (outstanding.length === 1) { openPaymentModal(outstanding[0].id); return; }
  navigate("invoices"); toast("Choose Payment next to the invoice you received money for.");
}
function templateOptions() { return TEMPLATES.map((template) => `<option value="${template.id}">${template.name}</option>`).join(""); }
async function openDocumentEditor(type) {
  if (!customers.length) { toast("Add a customer before creating a document."); navigate("customers"); return; }
  const descriptor = TYPES[type];
  const number = await api("/api/next-number?type=" + type);
  $("documentType").value = type;
  $("documentNumber").value = number.number;
  $("documentIssueDate").value = isoDate();
  $("documentDueDate").value = type === "quotation" ? addDays(30) : type === "invoice" ? addDays(7) : isoDate();
  $("documentVatRate").value = type === "delivery_note" || type === "receipt" ? 0 : user.business.defaultVatRate;
  $("quotationValidityLabel").classList.toggle("hidden", type !== "quotation");
  $("quotationValidity").value = "30";
  $("documentIssueDateLabel").childNodes[0].nodeValue = type === "receipt" ? "Payment date" : "Issue date";
  $("documentDueDateLabel").childNodes[0].nodeValue = type === "quotation" ? "Valid until" : type === "delivery_note" ? "Delivery date" : "Due date";
  $("documentNotes").value = "";
  $("documentTerms").value = user.business.terms || "";
  $("documentTemplate").innerHTML = templateOptions();
  $("documentTemplate").value = selectedTemplate || user.business.defaultTemplate || "amahle-classic";
  $("purchaseOrderLabel").classList.toggle("hidden", type !== "sales_order");
  $("purchaseOrderNumber").value = "";
  $("editorEyebrow").textContent = descriptor.label + " workspace";
  $("editorTitle").textContent = "Create " + descriptor.label.toLowerCase();
  $("createDocumentButton").textContent = type === "delivery_note" ? "Create delivery note" : type === "receipt" ? "Create receipt" : "Create " + descriptor.label.toLowerCase();
  $("saveDraftButton").classList.toggle("hidden", type === "delivery_note" || type === "receipt");
  $("vatRateLabel").classList.toggle("hidden", type === "delivery_note" || type === "receipt");
  $("documentDueDateLabel").classList.toggle("hidden", type === "receipt");
  $("documentIssueDateLabel").classList.toggle("hidden", false);
  $("templateSelectLabel").classList.toggle("hidden", type === "receipt");
  $("showPricingWrap").classList.toggle("hidden", type !== "delivery_note");
  $("receiptFields").classList.toggle("hidden", type !== "receipt");
  $("lineItemsSection").classList.toggle("hidden", type === "receipt");
  $("documentTermsLabel").classList.toggle("hidden", type === "receipt");
  $("createDocumentButton").disabled = false;
  $("documentShowPricing").checked = type !== "delivery_note";
  $("itemRows").innerHTML = "";
  if (type !== "receipt") addItemRow();
  if (type === "receipt") {
    $("receiptAmount").value = "";
    $("receiptReference").value = "";
    $("receiptInvoiceTotal").value = "";
    $("receiptOutstanding").value = "";
    $("receiptBalanceMessage").textContent = "Choose an outstanding invoice to continue.";
    fillReceiptInvoiceSelect();
  }
  $("editorModal").classList.remove("hidden");
  updateLivePreview();
}
function handleIssueDateChange() {
  if ($("documentType").value === "quotation" && $("quotationValidity").value !== "custom") applyQuoteValidity($("quotationValidity").value);
  else updateLivePreview();
}
function selectedReceiptInvoice() {
  return documentsByType.invoice.find((invoice) => invoice.id === Number($("receiptInvoice").value));
}
function handleReceiptInvoiceChange() {
  const invoice = selectedReceiptInvoice();
  $("receiptInvoiceTotal").value = invoice ? money(invoice.total, invoice.currency) : "";
  $("receiptOutstanding").value = invoice ? money(invoice.balance, invoice.currency) : "";
  updateReceiptAmount();
}
function updateReceiptAmount() {
  const invoice = selectedReceiptInvoice();
  const amount = Number($("receiptAmount").value);
  const valid = invoice && Number.isFinite(amount) && amount > 0 && amount <= Number(invoice.balance);
  const remaining = invoice ? Math.max(0, Number(invoice.balance) - (Number.isFinite(amount) ? amount : 0)) : 0;
  if (!invoice) $("receiptBalanceMessage").textContent = "Choose an outstanding invoice to continue.";
  else if (!Number.isFinite(amount) || amount <= 0) $("receiptBalanceMessage").textContent = "Enter an amount greater than zero.";
  else if (amount > Number(invoice.balance)) $("receiptBalanceMessage").textContent = "Amount received cannot exceed the outstanding balance.";
  else $("receiptBalanceMessage").textContent = "Remaining balance: " + money(remaining, invoice.currency) + " · " + (remaining === 0 ? "PAID" : "PARTIALLY PAID");
  $("createDocumentButton").disabled = !valid;
  updateLivePreview();
}
function applyQuoteValidity(value) {
  if ($("documentType").value !== "quotation" || value === "custom") return;
  const days = Number(value);
  const issue = $("documentIssueDate").value ? new Date($("documentIssueDate").value + "T12:00:00") : new Date();
  issue.setDate(issue.getDate() + days);
  $("documentDueDate").value = isoDate(issue);
  updateLivePreview();
}
function addItemRow(description = "") {
  const row = document.createElement("div");
  row.className = "item-row";
  row.innerHTML = `<label class="item-description">Description<input class="item-desc" value="${esc(description)}" placeholder="Service or product" oninput="updateLivePreview()"></label><label>Qty<input class="item-qty" type="number" min="0.01" step="0.01" value="1" oninput="updateLivePreview()"></label><label>Unit price<input class="item-price" type="number" min="0" step="0.01" value="0" oninput="updateLivePreview()"></label><label>Discount %<input class="item-discount" type="number" min="0" max="100" step="0.01" value="0" oninput="updateLivePreview()"></label><button type="button" class="remove-line" aria-label="Remove line" onclick="removeItemRow(this)">×</button>`;
  $("itemRows").appendChild(row);
}
function removeItemRow(button) {
  const rows = document.querySelectorAll(".item-row");
  if (rows.length === 1) { toast("A document needs at least one line item."); return; }
  button.closest(".item-row").remove(); updateLivePreview();
}
function draftDocument() {
  const type = $("documentType").value;
  const customer = customers.find((item) => item.id === Number($("documentCustomer").value)) || {};
  if (type === "receipt") {
    const invoice = selectedReceiptInvoice();
    const amount = Number($("receiptAmount").value);
    const remaining = invoice ? Math.max(0, Number(invoice.balance) - (Number.isFinite(amount) ? amount : 0)) : 0;
    return { id: "preview", type, document_number: $("documentNumber").value, issue_date: $("documentIssueDate").value, currency: invoice ? invoice.currency : user.business.currency || "ZAR", customer_name: customer.name || "Customer name", customer_company: customer.company || "", customer_email: customer.email || "", customer_phone: customer.phone || "", customer_address: customer.address || "", business_snapshot: user.business, linked_invoice_number: invoice ? invoice.document_number : "", invoice_total: invoice ? invoice.total : 0, amount_received: Number.isFinite(amount) ? amount : 0, remaining_balance: remaining, payment_method: $("receiptMethod").value, payment_reference: $("receiptReference").value, status: invoice && remaining === 0 ? "PAID" : "PARTIALLY PAID", notes: $("documentNotes").value };
  }
  const items = [...document.querySelectorAll(".item-row")].map((row) => {
    const quantity = Number(row.querySelector(".item-qty").value) || 0;
    const unitPrice = Number(row.querySelector(".item-price").value) || 0;
    const discount = Math.max(0, Math.min(100, Number(row.querySelector(".item-discount").value) || 0));
    const lineSubtotal = quantity * unitPrice;
    const discountAmount = lineSubtotal * discount / 100;
    return { description: row.querySelector(".item-desc").value, quantity, unit_price: unitPrice, discount, line_subtotal: lineSubtotal, discount_amount: discountAmount, line_total: lineSubtotal - discountAmount };
  });
  const subtotal = items.reduce((sum, item) => sum + item.line_subtotal, 0);
  const discountTotal = items.reduce((sum, item) => sum + item.discount_amount, 0);
  const vatRate = type === "delivery_note" ? 0 : Number($("documentVatRate").value) || 0;
  const vat = (subtotal - discountTotal) * vatRate / 100;
  return {
    id: "preview", type, document_number: $("documentNumber").value, issue_date: $("documentIssueDate").value, due_date: $("documentDueDate").value, template: $("documentTemplate").value,
    currency: user.business.currency || "ZAR", customer_name: customer.name || "Customer name", customer_company: customer.company || "", customer_email: customer.email || "", customer_phone: customer.phone || "", customer_address: customer.address || "",
    business_snapshot: user.business, items, subtotal, discount_total: discountTotal, vat_rate: vatRate, vat, total: subtotal - discountTotal + vat, amount_paid: 0, balance: subtotal - discountTotal + vat,
    notes: $("documentNotes").value, terms: $("documentTerms").value, payment_terms: user.business.paymentTerms || "", show_pricing: $("documentShowPricing").checked, purchase_order_number: $("purchaseOrderNumber").value
  };
}
function updateLivePreview() {
  if (!$("editorModal") || $("editorModal").classList.contains("hidden")) return;
  $("livePreview").innerHTML = documentMarkup(draftDocument(), true);
}
async function submitDocument(event, saveDraft) {
  if (event) event.preventDefault();
  try {
    const preview = draftDocument();
    if (preview.type === "receipt") {
      const invoice = selectedReceiptInvoice();
      const amount = Number($("receiptAmount").value);
      if (!invoice || !Number.isFinite(amount) || amount <= 0 || amount > Number(invoice.balance)) throw new Error("Enter a valid payment amount within the outstanding balance.");
      const result = await api("/api/documents/" + invoice.id + "/payments", { method: "POST", body: { amount, paymentDate: preview.issue_date, method: preview.payment_method, reference: preview.payment_reference, notes: preview.notes } });
      closeModal("editorModal"); await Promise.all([loadAllDocuments(), loadDashboard(), loadCustomers()]); toast(result.receipt.document_number + " created."); viewDocument(result.receipt.id); return;
    }
    const body = {
      type: preview.type, customerId: Number($("documentCustomer").value), issueDate: preview.issue_date, dueDate: preview.due_date, template: preview.template,
      vatRate: preview.vat_rate, showPricing: preview.show_pricing, notes: preview.notes, terms: preview.terms, paymentTerms: preview.payment_terms,
      purchaseOrderNumber: preview.purchase_order_number,
      status: saveDraft ? "DRAFT" : preview.type === "sales_order" ? "CONFIRMED" : "ISSUED",
      items: preview.items.map((item) => ({ description: item.description, quantity: item.quantity, unitPrice: item.unit_price, discount: item.discount }))
    };
    const document = await api("/api/documents", { method: "POST", body });
    closeModal("editorModal"); await Promise.all([loadAllDocuments(), loadDashboard(), loadCustomers()]); toast(document.document_number + " created."); viewDocument(document.id);
  } catch (error) { toast(error.message); }
}
async function viewDocument(id) {
  try {
    const document = await api("/api/documents/" + id);
    $("documentPreview").innerHTML = documentMarkup(document, false);
    let actions = `<button class="btn btn-quiet" onclick="printDocument('${esc(document.document_number)}')">Print / Save PDF</button>`;
    if (document.type === "invoice" && !["PAID", "CANCELLED", "DRAFT"].includes(document.status)) actions += `<button class="btn btn-primary" onclick="openPaymentModal(${document.id})">Record payment</button>`;
    if (document.type === "invoice" && document.status === "DRAFT") actions += `<button class="btn btn-primary" onclick="setDocumentStatus(${document.id},'ISSUED')">Issue invoice</button>`;
    if (document.type === "invoice" && !["PAID", "CANCELLED"].includes(document.status) && Number(document.amount_paid) === 0) actions += `<button class="btn btn-danger" onclick="setDocumentStatus(${document.id},'CANCELLED')">Cancel invoice</button>`;
    if (document.type === "quotation" && document.status === "DRAFT") actions += `<button class="btn btn-primary" onclick="setDocumentStatus(${document.id},'ISSUED')">Issue quote</button>`;
    if (document.type === "quotation" && !["ACCEPTED", "DECLINED", "EXPIRED"].includes(document.status)) actions += `<button class="btn btn-primary" onclick="convertQuote(${document.id})">Convert to invoice</button><button class="btn btn-quiet" onclick="setDocumentStatus(${document.id},'DECLINED')">Mark declined</button>`;
    if (document.type === "quotation" && !["ACCEPTED", "DECLINED", "EXPIRED"].includes(document.status)) actions += `<button class="btn btn-primary" onclick="convertQuoteToSalesOrder(${document.id})">Create Sales Order</button>`;
    if (document.type === "sales_order" && document.status !== "CANCELLED") actions += `<button class="btn btn-primary" onclick="convertSalesOrder(${document.id},'invoice')">Create invoice</button>`;
    if (document.type === "sales_order" && !["FULFILLED", "CANCELLED"].includes(document.status)) actions += `<button class="btn btn-primary" onclick="convertSalesOrder(${document.id},'delivery-note')">Create delivery note</button>`;
    if (document.type === "sales_order" && document.status === "DRAFT") actions += `<button class="btn btn-primary" onclick="setDocumentStatus(${document.id},'CONFIRMED')">Confirm order</button>`;
    if (document.type === "sales_order" && document.status === "CONFIRMED") actions += `<button class="btn btn-primary" onclick="setDocumentStatus(${document.id},'PROCESSING')">Start processing</button>`;
    if (document.type === "delivery_note" && document.status !== "DELIVERED") actions += `<button class="btn btn-primary" onclick="setDocumentStatus(${document.id},'DELIVERED')">Mark delivered</button>`;
    $("viewActions").innerHTML = actions;
    $("viewModal").classList.remove("hidden");
  } catch (error) { toast(error.message); }
}
function receiptMarkup(document, isPreview) {
  const business = document.business_snapshot || user.business || {};
  const logo = `<img class="document-logo" src="/assets/amahle-logo.png" alt="Amahle Invoice Solutions">`;
  const details = [["Payment date", dateLabel(document.issue_date)], ["Linked invoice", document.linked_invoice_number || "Not linked"], ["Payment method", document.payment_method || "Other"], ["Reference", document.payment_reference || "—"]];
  const detailMarkup = details.map(([label, value]) => `<div><span>${label}</span><b>${esc(value)}</b></div>`).join("");
  return `<article class="document-paper receipt-paper ${isPreview ? "is-preview" : ""}"><header class="document-header"><div class="document-brand">${logo}<div><h1>${esc(business.businessName || "Your business")}</h1><p>${esc(business.contactName || "")}<br>${esc(business.address || "")}<br>${esc(business.email || "")}<br>${esc(business.phone || "")}</p></div></div><div class="document-type"><p>Receipt</p><h2>${esc(document.document_number || "DRAFT")}</h2></div></header><section class="receipt-recipient"><span>Received from</span><h3>${esc(document.customer_name || "Customer name")}</h3><p>${esc(document.customer_company || "")}<br>${esc(document.customer_address || "")}<br>${esc(document.customer_email || "")}<br>${esc(document.customer_phone || "")}</p></section><section class="receipt-details">${detailMarkup}</section><section class="receipt-amounts"><p><span>Invoice total</span><b>${money(document.invoice_total, document.currency)}</b></p><p><span>Amount received</span><b>${money(document.amount_received, document.currency)}</b></p><p><span>Remaining balance</span><b>${money(document.remaining_balance, document.currency)}</b></p></section><div class="receipt-status">Status: ${esc(document.status || "PAID")}</div>${document.notes ? `<section class="receipt-note"><span>Notes</span><p>${esc(document.notes)}</p></section>` : ""}<footer>${esc(business.footer || "Thank you for your payment.")}</footer></article>`;
}
function documentMarkup(document, isPreview) {
  if (document.type === "receipt") return receiptMarkup(document, isPreview);
  const business = document.business_snapshot || user.business || {};
  const type = TYPES[document.type] || { label: "Document" };
  const pricing = document.show_pricing !== false && document.type !== "delivery_note";
  const logo = `<img class="document-logo" src="/assets/amahle-logo.png" alt="Amahle Invoice Solutions">`;
  const items = (document.items || []).map((item) => `<tr><td><b>${esc(item.description || "Line item")}</b></td><td>${Number(item.quantity || 0)}</td>${pricing ? `<td>${money(item.unit_price, document.currency)}</td><td>${item.discount ? item.discount + "%" : "—"}</td><td class="amount">${money(item.line_total, document.currency)}</td>` : ""}</tr>`).join("");
  const totals = pricing ? `<div class="document-totals"><p><span>Subtotal</span><b>${money(document.subtotal, document.currency)}</b></p>${document.discount_total ? `<p><span>Discounts</span><b>−${money(document.discount_total, document.currency)}</b></p>` : ""}<p><span>VAT (${Number(document.vat_rate || 0)}%)</span><b>${money(document.vat, document.currency)}</b></p><p class="grand-total"><span>Total</span><b>${money(document.total, document.currency)}</b></p>${document.type === "invoice" ? `<p class="balance-line"><span>Balance due</span><b>${money(document.balance, document.currency)}</b></p>` : ""}</div>` : "";
  const bank = business.bankName || business.accountNumber ? `<div class="payment-block"><b>Payment details</b><span>${esc(business.bankName || "")}${business.accountName ? " · " + esc(business.accountName) : ""}</span><span>${business.accountNumber ? "Acc " + esc(business.accountNumber) : ""}${business.branchCode ? " · Branch " + esc(business.branchCode) : ""}</span></div>` : "";
  const paymentHistory = document.type === "invoice" && document.payments && document.payments.length ? `<div class="payment-history"><b>Payments received</b>${document.payments.map((payment) => `<span>${dateLabel(payment.payment_date)} · ${esc(payment.method || "Payment")}${payment.reference ? " · " + esc(payment.reference) : ""}<strong>${money(payment.amount, document.currency)}</strong></span>`).join("")}</div>` : "";
  const receiptDetails = document.type === "receipt" && document.source_payment ? `<div class="payment-history"><b>Payment confirmation</b><span>${dateLabel(document.source_payment.payment_date)} · ${esc(document.source_payment.method || "Payment")}${document.source_payment.reference ? " · " + esc(document.source_payment.reference) : ""}<strong>${money(document.source_payment.amount, document.currency)}</strong></span></div>` : "";
  const orderReference = document.purchase_order_number ? `<div class="payment-block"><b>Purchase order</b><span>${esc(document.purchase_order_number)}</span></div>` : "";
  return `<article class="document-paper template-${esc(document.template || "amahle-classic")} ${isPreview ? "is-preview" : ""}"><header class="document-header"><div class="document-brand">${logo}<div><h1>${esc(business.businessName || "Your business")}</h1><p>${esc(business.contactName || "")}</p></div></div><div class="document-type"><p>${esc(type.label)}</p><h2>${esc(document.document_number || "DRAFT")}</h2><span>${statusBadge(document.status || "DRAFT")}</span></div></header><section class="document-meta"><div><span>${document.type === "receipt" ? "Received from" : "Bill to"}</span><h3>${esc(document.customer_name || "Customer name")}</h3><p>${esc(document.customer_company || "")}<br>${esc(document.customer_address || "")}<br>${esc(document.customer_email || "")}<br>${esc(document.customer_phone || "")}</p></div><div class="date-box"><p><span>Issue date</span><b>${dateLabel(document.issue_date)}</b></p><p><span>${document.type === "quotation" ? "Valid until" : document.type === "delivery_note" ? "Delivery date" : document.type === "receipt" ? "Receipt date" : "Due date"}</span><b>${dateLabel(document.due_date)}</b></p>${document.type === "delivery_note" && document.sales_order_number ? `<p><span>Sales Order</span><b>${esc(document.sales_order_number)}</b></p>` : ""}${business.vatNumber ? `<p><span>VAT no.</span><b>${esc(business.vatNumber)}</b></p>` : ""}</div></section><table class="document-lines"><thead><tr><th>Description</th><th>Qty</th>${pricing ? "<th>Unit price</th><th>Disc.</th><th class='amount'>Amount</th>" : ""}</tr></thead><tbody>${items}</tbody></table><section class="document-lower"><div class="document-copy">${document.notes ? `<div><b>Notes</b><p>${esc(document.notes)}</p></div>` : ""}${document.payment_terms && document.type !== "receipt" ? `<div><b>Payment terms</b><p>${esc(document.payment_terms)}</p></div>` : ""}${document.type !== "receipt" ? bank : ""}${orderReference}${paymentHistory}${receiptDetails}</div>${totals}</section>${document.terms ? `<section class="document-terms"><b>Terms and conditions</b><p>${esc(document.terms)}</p></section>` : ""}<footer>${esc(business.footer || "")}</footer></article>`;
}
function printDocument(number) {
  const previousTitle = document.title;
  document.title = (number || "Amahle-document").replace(/[^a-z0-9_-]+/gi, "-");
  window.print();
  setTimeout(() => { document.title = previousTitle; }, 500);
}
async function setDocumentStatus(id, status) {
  if (status === "CANCELLED" && !confirm("Cancel this document?")) return;
  try {
    const updated = await api("/api/documents/" + id + "/status", { method: "PATCH", body: { status } });
    closeModal("viewModal");
    await Promise.all([loadAllDocuments(), loadDashboard(), loadCustomers()]);
    toast(updated.document_number + " updated to " + updated.status + ".");
    viewDocument(updated.id);
  } catch (error) { toast(error.message); }
}
function openPaymentModal(id) {
  const document = documentsByType.invoice.find((item) => item.id === id);
  $("paymentDocumentId").value = id;
  $("paymentTitle").textContent = document ? "Record payment for " + document.document_number : "Record payment";
  $("paymentAmount").value = document ? Number(document.balance).toFixed(2) : "";
  $("paymentDate").value = isoDate();
  $("paymentReference").value = ""; $("paymentNotes").value = "";
  closeModal("viewModal"); $("paymentModal").classList.remove("hidden");
}
async function recordPayment() {
  try {
    const id = $("paymentDocumentId").value;
    const result = await api("/api/documents/" + id + "/payments", { method: "POST", body: { amount: $("paymentAmount").value, paymentDate: $("paymentDate").value, method: $("paymentMethod").value, reference: $("paymentReference").value, notes: $("paymentNotes").value } });
    closeModal("paymentModal"); await Promise.all([loadAllDocuments(), loadDashboard(), loadCustomers()]); toast("Payment recorded. " + result.receipt.document_number + " is ready."); viewDocument(result.receipt.id);
  } catch (error) { toast(error.message); }
}
async function convertQuote(id) {
  if (!confirm("Convert this quotation into a new invoice?")) return;
  try {
    const document = await api("/api/documents/" + id + "/convert-to-invoice", { method: "POST", body: { dueDate: addDays(7) } });
    closeModal("viewModal"); await Promise.all([loadAllDocuments(), loadDashboard(), loadCustomers()]); toast("Invoice " + document.document_number + " created."); viewDocument(document.id);
  } catch (error) { toast(error.message); }
}
async function convertQuoteToSalesOrder(id) {
  if (!confirm("Convert this quotation into a Sales Order?")) return;
  try {
    const document = await api("/api/documents/" + id + "/convert-to-sales-order", { method: "POST", body: {} });
    closeModal("viewModal"); await Promise.all([loadAllDocuments(), loadDashboard(), loadCustomers()]); toast("Sales Order " + document.document_number + " created."); viewDocument(document.id);
  } catch (error) {
    if (error.status === 409 && error.data && error.data.document) {
      toast("This quotation already has " + error.data.document.document_number + ".");
      viewDocument(error.data.document.id);
      return;
    }
    toast(error.message);
  }
}
async function convertSalesOrder(id, target) {
  const label = target === "invoice" ? "invoice" : "delivery note";
  if (!confirm("Create a " + label + " from this Sales Order?")) return;
  try {
    const document = await api("/api/documents/" + id + "/convert-to-" + target, { method: "POST", body: {} });
    closeModal("viewModal"); await Promise.all([loadAllDocuments(), loadDashboard(), loadCustomers()]); toast(document.document_number + " created."); viewDocument(document.id);
  } catch (error) {
    if (error.status === 409 && error.data && error.data.document) {
      toast("This Sales Order already has " + error.data.document.document_number + ".");
      viewDocument(error.data.document.id);
      return;
    }
    toast(error.message);
  }
}

function loadSettings() {
  const settings = user.business;
  selectedTemplate = settings.defaultTemplate || "amahle-classic";
  $("setBusiness").value = settings.businessName || "";
  $("setName").value = settings.contactName || user.name || "";
  $("setEmail").value = settings.email || user.email || "";
  $("setPhone").value = settings.phone || "";
  $("setAddress").value = settings.address || "";
  $("setVatNumber").value = settings.vatNumber || "";
  $("setBankName").value = settings.bankName || "";
  $("setAccountName").value = settings.accountName || "";
  $("setAccountNumber").value = settings.accountNumber || "";
  $("setBranchCode").value = settings.branchCode || "";
  $("setAccountType").value = settings.accountType || "";
  $("setDefaultVat").value = settings.defaultVatRate == null ? 15 : settings.defaultVatRate;
  $("setCurrency").value = settings.currency || "ZAR";
  $("setPaymentTerms").value = settings.paymentTerms || "";
  $("setFooter").value = settings.footer || "";
  $("setTerms").value = settings.terms || "";
  pendingLogo = settings.logo || "";
  renderLogoThumb(); renderTemplateChoices();
}
function renderTemplateChoices() {
  $("templateChoices").innerHTML = TEMPLATES.map((template) => `<button type="button" class="template-choice ${selectedTemplate === template.id ? "selected" : ""}" onclick="chooseTemplate('${template.id}')"><span class="template-swatch ${template.id}"><i></i><i></i><i></i></span><span><b>${template.name}</b><small>${template.note}</small></span><em>${selectedTemplate === template.id ? "Selected" : "Choose"}</em></button>`).join("");
}
function chooseTemplate(template) { selectedTemplate = template; renderTemplateChoices(); }
function renderLogoThumb() { $("logoThumb").innerHTML = `<img src="/assets/amahle-logo.png" alt="Amahle Invoice Solutions">`; }
function readLogo(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  if (file.size > 500000) { toast("Use a logo under 500 KB."); input.value = ""; return; }
  const reader = new FileReader();
  reader.onload = () => { pendingLogo = reader.result; renderLogoThumb(); };
  reader.readAsDataURL(file);
}
async function saveSettings(event) {
  event.preventDefault();
  try {
    const business = {
      logo: pendingLogo, businessName: $("setBusiness").value, contactName: $("setName").value, email: $("setEmail").value, phone: $("setPhone").value, address: $("setAddress").value,
      vatNumber: $("setVatNumber").value, bankName: $("setBankName").value, accountName: $("setAccountName").value, accountNumber: $("setAccountNumber").value, branchCode: $("setBranchCode").value, accountType: $("setAccountType").value,
      defaultVatRate: $("setDefaultVat").value, currency: $("setCurrency").value, paymentTerms: $("setPaymentTerms").value, footer: $("setFooter").value, terms: $("setTerms").value, defaultTemplate: selectedTemplate
    };
    user = await api("/api/me", { method: "PUT", body: { business } });
    $("userName").textContent = user.name.split(" ")[0] || "there"; $("topbarBusiness").textContent = user.business.businessName; loadSettings(); toast("Business settings saved.");
  } catch (error) { toast(error.message); }
}
