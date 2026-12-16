const KIND_LABEL = { income: "Income", spending: "Spending", savings: "Savings" };
const METHODS = [
  { id: "debit", label: "Debit", short: "Debit" },
  { id: "ben_mastercard", label: "Ben Mastercard", short: "Ben MC" },
  { id: "carly_mastercard", label: "Carly Mastercard", short: "Carly MC" },
];

const state = {
  screen: "add",
  kind: "spending",
  month: initialMonth(),
  monthLayout: initialLayout(),
  categories: [],
  transactions: [],
  method: initialMethod(),
  editing: null,
  categoryId: null,
  nav: [],
};

function todayISO() {
  const now = new Date();
  return isoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function currentMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
}

function initialMonth() {
  const stored = sessionStorage.getItem("budget-month");
  return /^\d{4}-\d{2}$/.test(stored || "") ? stored : currentMonth();
}

function initialLayout() {
  return sessionStorage.getItem("budget-month-layout") === "accounts" ? "accounts" : "together";
}

function initialMethod() {
  const stored = sessionStorage.getItem("budget-method");
  return METHODS.some((item) => item.id === stored) ? stored : "debit";
}

function isoDate(year, month, day) {
  return `${year}-${pad(month)}-${pad(day)}`;
}

function pad(value) {
  return String(value).padStart(2, "0");
}

function shiftMonth(ym, delta) {
  const [year, month] = ym.split("-").map(Number);
  const next = new Date(year, month - 1 + delta, 1);
  return `${next.getFullYear()}-${pad(next.getMonth() + 1)}`;
}

function monthTitle(ym) {
  const [year, month] = ym.split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString("en-CA", {
    month: "long",
    year: "numeric",
  });
}

function shortDate(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
  });
}

function dayLabel(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-CA", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function methodShort(id) {
  return METHODS.find((item) => item.id === id)?.short || "";
}

function toCents(amount) {
  const negative = String(amount).startsWith("-");
  const [whole, fraction = "00"] = String(amount).replace("-", "").split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0").slice(0, 2));
  return negative ? -cents : cents;
}

function moneyFromCents(cents) {
  const sign = cents < 0 ? "−" : "";
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100).toLocaleString("en-CA");
  const rem = String(abs % 100).padStart(2, "0");
  return `${sign}$${dollars}.${rem}`;
}

function money(amount) {
  return moneyFromCents(toCents(amount));
}

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {
      ...options,
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {}),
      },
    });
  } catch {
    throw new Error("Could not reach the budget site.");
  }
  if (response.status === 401 && !path.endsWith("/api/login")) {
    showLogin();
    throw new Error("Sign in required.");
  }
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!response.ok) {
    const detail = data && data.detail;
    const message = typeof detail === "string" ? detail : "Check the entry and try again.";
    throw new Error(message);
  }
  return data;
}

function showLogin() {
  document.querySelector("#app-view").hidden = true;
  document.querySelector("#login-view").hidden = false;
  document.querySelector("#login-password").focus();
}

async function enterApp() {
  document.querySelector("#login-view").hidden = true;
  document.querySelector("#app-view").hidden = false;
  const date = document.querySelector("#entry-date");
  if (!date.value) date.value = todayISO();
  await loadCategories();
  setKind(state.kind);
  setMethod(state.method);
  await showScreen("add");
}

function setKind(kind) {
  state.kind = kind;
  document.querySelectorAll("[data-kind]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.kind === kind));
  });
  document.querySelector("#method-field").hidden = kind !== "spending";
  renderCategorySelect();
  renderCategoryLists();
}

function setMethod(method) {
  state.method = METHODS.some((item) => item.id === method) ? method : "debit";
  document.querySelectorAll("[data-method]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.method === state.method));
  });
}

async function loadCategories() {
  state.categories = await api("/api/categories");
  renderCategorySelect();
  renderCategoryLists();
}

function renderCategorySelect(preferredId) {
  const select = document.querySelector("#entry-category");
  const preferred = preferredId ?? (state.editing ? state.editing.category_id : Number(select.value));
  const options = state.categories.filter(
    (category) => category.kind === state.kind && (!category.hidden || category.id === preferred)
  );
  select.replaceChildren();
  for (const category of options) {
    const option = document.createElement("option");
    option.value = String(category.id);
    option.textContent = category.hidden ? `${category.name} (hidden)` : category.name;
    select.append(option);
  }
  if (options.some((category) => category.id === preferred)) {
    select.value = String(preferred);
  }
}

function renderCategoryLists() {
  const active = document.querySelector("#active-categories");
  const hidden = document.querySelector("#hidden-categories");
  const rows = state.categories.filter((category) => category.kind === state.kind);
  fillCategoryList(active, rows.filter((category) => !category.hidden), "Remove", "hide");
  fillCategoryList(hidden, rows.filter((category) => category.hidden), "Put back", "restore");
  if (!active.children.length) active.append(emptyItem("None on the dropdown."));
  if (!hidden.children.length) hidden.append(emptyItem("None hidden."));
}

function fillCategoryList(list, rows, label, action) {
  list.replaceChildren();
  for (const category of rows) {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = category.name;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "text-button";
    button.dataset[action] = String(category.id);
    button.textContent = label;
    item.append(name, button);
    list.append(item);
  }
}

function emptyItem(text) {
  const item = document.createElement("li");
  const name = document.createElement("span");
  name.className = "hint";
  name.textContent = text;
  item.append(name);
  return item;
}

function resetForm() {
  state.editing = null;
  document.querySelector("#entry-date").value = todayISO();
  document.querySelector("#entry-amount").value = "";
  document.querySelector("#entry-notes").value = "";
  setMethod(initialMethod());
  document.querySelector("#form-error").textContent = "";
  document.querySelector("#save-entry").textContent = "Save entry";
  document.querySelector("#cancel-edit").hidden = true;
  document.querySelector("#delete-entry").hidden = true;
  setKind("spending");
}

function renderMonthLabels() {
  const label = monthTitle(state.month);
  document.querySelectorAll(".month-label").forEach((node) => {
    node.textContent = label;
  });
}

function updateBackButton() {
  document.querySelector("#back-button").hidden = state.nav.length === 0;
}

function snapshotForm() {
  return {
    editing: state.editing ? { ...state.editing } : null,
    kind: state.kind,
    date: document.querySelector("#entry-date").value,
    amount: document.querySelector("#entry-amount").value,
    notes: document.querySelector("#entry-notes").value,
    method: state.method,
    categoryId: document.querySelector("#entry-category").value,
    saveLabel: document.querySelector("#save-entry").textContent,
    cancelHidden: document.querySelector("#cancel-edit").hidden,
    deleteHidden: document.querySelector("#delete-entry").hidden,
  };
}

function applyForm(form) {
  state.editing = form.editing;
  document.querySelector("#entry-date").value = form.date;
  document.querySelector("#entry-amount").value = form.amount;
  document.querySelector("#entry-notes").value = form.notes;
  setMethod(form.method || initialMethod());
  document.querySelector("#form-error").textContent = "";
  document.querySelector("#save-entry").textContent = form.saveLabel;
  document.querySelector("#cancel-edit").hidden = form.cancelHidden;
  document.querySelector("#delete-entry").hidden = form.deleteHidden;
  setKind(form.kind);
  renderCategorySelect(form.categoryId ? Number(form.categoryId) : undefined);
}

function rememberHere() {
  state.nav.push({
    screen: state.screen,
    scroll: window.scrollY,
    categoryId: state.categoryId,
    month: state.month,
    form: snapshotForm(),
  });
  updateBackButton();
}

function tabFor(name) {
  if (name === "month" || name === "summary" || name === "export" || name === "add") {
    if (name !== "add" || state.nav.length === 0) return name;
  }
  const parent = [...state.nav].reverse().find((item) =>
    item.screen === "month" || item.screen === "summary" || item.screen === "export" || item.screen === "add"
  );
  return parent ? parent.screen : "month";
}

async function showScreen(name, { fromTab = false, scroll = null } = {}) {
  if (fromTab) {
    state.nav = [];
    state.categoryId = null;
    if (name === "add") resetForm();
  }
  state.screen = name;
  for (const screen of ["add", "month", "summary", "export", "category"]) {
    document.querySelector(`#screen-${screen}`).hidden = screen !== name;
  }
  const currentTab = tabFor(name);
  document.querySelectorAll(".tab").forEach((tab) => {
    if (tab.dataset.screen === currentTab) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  });
  const titles = {
    add: state.editing ? "Edit entry" : "Add",
    month: "This month",
    summary: "Summary",
    export: "Export",
    category: "Category",
  };
  document.querySelector("#screen-title").textContent = titles[name];
  renderMonthLabels();
  updateBackButton();
  document.body.classList.toggle("layout-accounts", name === "month" && state.monthLayout === "accounts");
  if (name === "month") await loadMonth();
  if (name === "summary") await loadSummary();
  if (name === "export") await loadPreview();
  if (name === "category") await loadCategory();
  const top = scroll == null ? 0 : scroll;
  requestAnimationFrame(() => window.scrollTo(0, top));
}

async function changeMonth(delta) {
  state.month = shiftMonth(state.month, delta);
  sessionStorage.setItem("budget-month", state.month);
  renderMonthLabels();
  window.scrollTo(0, 0);
  if (state.screen === "month") await loadMonth();
  if (state.screen === "summary") await loadSummary();
  if (state.screen === "export") await loadPreview();
  if (state.screen === "category") await loadCategory();
}

async function goBack() {
  const prev = state.nav.pop();
  if (!prev) {
    updateBackButton();
    return;
  }
  state.categoryId = prev.categoryId;
  state.month = prev.month;
  sessionStorage.setItem("budget-month", state.month);
  applyForm(prev.form);
  await showScreen(prev.screen, { scroll: prev.scroll });
}

async function openCategory(categoryId) {
  rememberHere();
  state.categoryId = Number(categoryId);
  await showScreen("category");
}

async function loadMonth() {
  const list = document.querySelector("#month-list");
  const empty = document.querySelector("#month-empty");
  const count = document.querySelector("#month-count");
  try {
    state.transactions = await api(`/api/transactions?month=${state.month}`);
  } catch (error) {
    state.transactions = [];
    list.replaceChildren();
    empty.hidden = false;
    empty.textContent = error.message;
    count.textContent = "";
    document.querySelector("#month-hint").hidden = true;
    return;
  }
  list.replaceChildren();
  empty.hidden = state.transactions.length > 0;
  empty.textContent = "No entries this month.";
  document.querySelector("#month-hint").hidden = state.transactions.length === 0;
  const noun = state.transactions.length === 1 ? "entry" : "entries";
  count.textContent = `${state.transactions.length} ${noun}`;
  syncLayoutButtons();
  if (state.monthLayout === "accounts") renderAccountColumns(list, state.transactions);
  else {
    for (const group of groupTransactions(state.transactions)) list.append(monthGroup(group));
  }
}

function syncLayoutButtons() {
  document.querySelectorAll("[data-month-layout]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.monthLayout === state.monthLayout));
  });
  document.body.classList.toggle("layout-accounts", state.screen === "month" && state.monthLayout === "accounts");
}

function setMonthLayout(layout) {
  state.monthLayout = layout === "accounts" ? "accounts" : "together";
  sessionStorage.setItem("budget-month-layout", state.monthLayout);
  syncLayoutButtons();
  if (state.screen === "month") return loadMonth();
}

function groupTransactions(rows) {
  const groups = [];
  const index = new Map();
  for (const tx of rows) {
    let group = index.get(tx.category_id);
    if (!group) {
      group = { id: tx.category_id, name: tx.category, kind: tx.kind, items: [] };
      index.set(tx.category_id, group);
      groups.push(group);
    }
    group.items.push(tx);
  }
  return groups;
}

function monthGroup(group) {
  const section = document.createElement("section");
  section.className = "month-group";
  const header = document.createElement("button");
  header.type = "button";
  header.className = "category-link";
  header.dataset.category = String(group.id);
  const name = document.createElement("span");
  name.textContent = group.name;
  const total = group.items.reduce((sum, tx) => sum + toCents(tx.amount), 0);
  const meta = document.createElement("span");
  const noun = group.items.length === 1 ? "entry" : "entries";
  meta.textContent = `${moneyFromCents(total)} · ${group.items.length} ${noun}`;
  header.append(name, meta);
  section.append(header);
  appendDated(section, group.items, { showDate: false, showMethod: true });
  return section;
}

function renderAccountColumns(list, rows) {
  const wrap = document.createElement("div");
  wrap.className = "account-columns";
  for (const method of METHODS) {
    const items = rows.filter((tx) => tx.kind === "spending" && tx.method === method.id);
    const column = document.createElement("section");
    column.className = "account-col";
    const title = document.createElement("h3");
    title.textContent = method.label;
    const latest = document.createElement("p");
    latest.className = "hint latest";
    latest.textContent = items.length ? `Latest ${dayLabel(items[0].date)}` : "No spending this month.";
    column.append(title, latest);
    appendDated(column, items, { showDate: false, showMethod: false });
    wrap.append(column);
  }
  list.append(wrap);
}

function appendDated(parent, rows, options) {
  let last = "";
  for (const tx of rows) {
    if (tx.date !== last) {
      parent.append(dayBreak(tx.date));
      last = tx.date;
    }
    parent.append(entryButton(tx, options));
  }
}

function dayBreak(iso) {
  const row = document.createElement("div");
  row.className = "day-break";
  row.textContent = dayLabel(iso);
  return row;
}

function entryButton(tx, { showDate = true, showMethod = false } = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "entry";
  button.dataset.edit = String(tx.id);
  if (showDate) {
    const date = document.createElement("span");
    date.className = "entry-date";
    date.textContent = shortDate(tx.date);
    button.append(date);
  }
  const main = document.createElement("span");
  main.className = "entry-main";
  const category = document.createElement("span");
  category.className = "entry-cat";
  category.textContent = tx.category;
  main.append(category);
  if (showMethod && tx.method) {
    const method = document.createElement("span");
    method.className = "entry-method";
    method.textContent = methodShort(tx.method);
    main.append(method);
  }
  if (tx.notes) {
    const note = document.createElement("span");
    note.className = "entry-note";
    note.textContent = tx.notes;
    main.append(note);
  }
  const amount = document.createElement("span");
  amount.className = `entry-amt ${tx.kind}`;
  amount.textContent = money(tx.amount);
  button.append(main, amount);
  return button;
}

async function loadCategory() {
  const category = state.categories.find((item) => item.id === state.categoryId);
  const kind = document.querySelector("#category-kind");
  const total = document.querySelector("#category-total");
  const list = document.querySelector("#category-list");
  const empty = document.querySelector("#category-empty");
  const hint = document.querySelector("#category-hint");
  document.querySelector("#screen-title").textContent = category ? category.name : "Category";
  kind.textContent = category ? `${KIND_LABEL[category.kind] || category.kind} this month` : "";
  let rows = [];
  try {
    state.transactions = await api(`/api/transactions?month=${state.month}`);
    rows = state.transactions.filter((tx) => tx.category_id === state.categoryId);
  } catch (error) {
    state.transactions = [];
    list.replaceChildren();
    empty.hidden = false;
    empty.textContent = error.message;
    hint.hidden = true;
    total.textContent = "";
    return;
  }
  const cents = rows.reduce((sum, tx) => sum + toCents(tx.amount), 0);
  total.textContent = moneyFromCents(cents);
  total.className = `category-total ${category ? category.kind : ""}`;
  list.replaceChildren();
  empty.hidden = rows.length > 0;
  empty.textContent = "No entries this month.";
  hint.hidden = rows.length === 0;
  appendDated(list, rows, { showDate: false, showMethod: true });
}

function differenceSentence(totals) {
  const income = toCents(totals.income);
  const spending = toCents(totals.spending);
  const savings = toCents(totals.savings);
  const net = income - spending - savings;
  if (income === 0 && spending === 0 && savings === 0) {
    return "No income, spending, or savings this month.";
  }
  if (net === 0) return "Income matches spending and savings.";
  if (net > 0) return `${moneyFromCents(net)} of income is not allocated to spending or savings.`;
  return `Spending and savings are ${moneyFromCents(-net)} more than income.`;
}

async function loadSummary() {
  let data;
  try {
    data = await api(`/api/summary?month=${state.month}`);
  } catch (error) {
    document.querySelector("#difference-text").textContent = error.message;
    return;
  }
  document.querySelector("#total-income").textContent = money(data.totals.income);
  document.querySelector("#total-spending").textContent = money(data.totals.spending);
  document.querySelector("#total-savings").textContent = money(data.totals.savings);
  const net = document.querySelector("#total-net");
  const netCents = toCents(data.totals.net);
  net.textContent = money(data.totals.net);
  net.classList.toggle("income", netCents > 0);
  net.classList.toggle("spending", netCents < 0);
  document.querySelector("#difference-text").textContent = differenceSentence(data.totals);
  renderCompare(data.totals);
  renderBars(document.querySelector("#income-bars"), data.income_by_category, "income");
  renderBars(document.querySelector("#spending-bars"), data.spending_by_category, "spending");
  renderBars(document.querySelector("#savings-bars"), data.savings_by_category, "savings");
}

function renderCompare(totals) {
  const box = document.querySelector("#compare");
  box.replaceChildren();
  const income = toCents(totals.income);
  const spending = toCents(totals.spending);
  const savings = toCents(totals.savings);
  if (income === 0 && spending === 0 && savings === 0) return;
  const max = Math.max(income, spending, savings);
  box.append(
    compareRow("Income", income, max, "income"),
    compareRow("Spending", spending, max, "spending"),
    compareRow("Savings", savings, max, "savings")
  );
}

function compareRow(label, cents, max, kind) {
  const row = document.createElement("div");
  row.className = "compare-row stack";
  row.append(barLabel(label, moneyFromCents(cents)), barTrack(cents, max, kind));
  return row;
}

function renderBars(container, rows, kind) {
  container.replaceChildren();
  if (!rows.length) {
    const note = document.createElement("p");
    note.className = "hint";
    note.textContent = "None this month.";
    container.append(note);
    return;
  }
  const max = Math.max(...rows.map((row) => toCents(row.total)));
  for (const row of rows) {
    const wrap = document.createElement("button");
    wrap.type = "button";
    wrap.className = "bar-row stack";
    const noun = row.count === 1 ? "entry" : "entries";
    wrap.append(
      barLabel(row.category, `${money(row.total)} · ${row.count} ${noun}`),
      barTrack(toCents(row.total), max, kind)
    );
    wrap.dataset.category = String(row.category_id);
    container.append(wrap);
  }
}

function barLabel(name, amount) {
  const top = document.createElement("div");
  top.className = "bar-label";
  const label = document.createElement("span");
  label.textContent = name;
  const value = document.createElement("span");
  value.textContent = amount;
  top.append(label, value);
  return top;
}

function barTrack(cents, max, kind) {
  const track = document.createElement("div");
  track.className = "track";
  const fill = document.createElement("div");
  fill.className = `fill ${kind}`;
  fill.style.width = max === 0 ? "0%" : `${(cents / max) * 100}%`;
  track.append(fill);
  return track;
}

async function fetchExport(format) {
  const response = await fetch(
    `/api/export?month=${encodeURIComponent(state.month)}&format=${format}`
  );
  if (response.status === 401) {
    showLogin();
    throw new Error("Sign in required.");
  }
  const text = await response.text();
  if (!response.ok) {
    let message = "Could not build the report.";
    try {
      const data = JSON.parse(text);
      if (typeof data.detail === "string") message = data.detail;
    } catch {
      /* The body was not JSON. */
    }
    throw new Error(message);
  }
  return text;
}

async function loadPreview() {
  const preview = document.querySelector("#report-preview");
  try {
    preview.textContent = await fetchExport("md");
  } catch (error) {
    preview.textContent = error.message;
  }
}

function downloadFile(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function downloadReport(format) {
  const preview = document.querySelector("#report-preview");
  try {
    const text = await fetchExport(format);
    const type = format === "json" ? "application/json" : "text/markdown";
    downloadFile(`budget-${state.month}.${format}`, text, type);
    if (format === "md") preview.textContent = text;
  } catch (error) {
    preview.textContent = error.message;
  }
}

async function saveEntry(event) {
  event.preventDefault();
  const error = document.querySelector("#form-error");
  error.textContent = "";
  const select = document.querySelector("#entry-category");
  if (!select.value) {
    error.textContent = "Add a category before saving.";
    return;
  }
  const payload = {
    date: document.querySelector("#entry-date").value,
    amount: document.querySelector("#entry-amount").value,
    kind: state.kind,
    category_id: Number(select.value),
    notes: document.querySelector("#entry-notes").value,
  };
  if (state.kind === "spending") {
    payload.method = state.method;
    sessionStorage.setItem("budget-method", payload.method);
  }
  const button = document.querySelector("#save-entry");
  button.disabled = true;
  try {
    if (state.editing) {
      await api(`/api/transactions/${state.editing.id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      if (state.nav.length) await goBack();
      else {
        rememberMonth(payload.date);
        resetForm();
        await showScreen("month");
      }
    } else {
      await api("/api/transactions", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      rememberMonth(payload.date);
      document.querySelector("#entry-amount").value = "";
      document.querySelector("#entry-notes").value = "";
      document.querySelector("#entry-amount").focus();
    }
  } catch (err) {
    error.textContent = err.message;
  } finally {
    button.disabled = false;
  }
}

function rememberMonth(isoDateValue) {
  state.month = isoDateValue.slice(0, 7);
  sessionStorage.setItem("budget-month", state.month);
  renderMonthLabels();
}

async function deleteEntry() {
  if (!state.editing) return;
  if (!window.confirm(`Delete this ${state.editing.category} entry?`)) return;
  try {
    await api(`/api/transactions/${state.editing.id}`, { method: "DELETE" });
    if (state.nav.length) await goBack();
    else {
      resetForm();
      await showScreen("month");
    }
  } catch (error) {
    document.querySelector("#form-error").textContent = error.message;
  }
}

function startEdit(tx) {
  rememberHere();
  state.editing = tx;
  document.querySelector("#entry-date").value = tx.date;
  document.querySelector("#entry-amount").value = tx.amount;
  document.querySelector("#entry-notes").value = tx.notes;
  document.querySelector("#form-error").textContent = "";
  document.querySelector("#save-entry").textContent = "Save changes";
  document.querySelector("#cancel-edit").hidden = false;
  document.querySelector("#delete-entry").hidden = false;
  setKind(tx.kind);
  renderCategorySelect(tx.category_id);
  setMethod(tx.method || initialMethod());
  showScreen("add");
}

async function setHidden(id, hidden) {
  const category = state.categories.find((item) => item.id === id);
  if (!category) return;
  if (hidden) {
    const ok = window.confirm(
      `Remove ${category.name} from the dropdown? Entries that already use it will keep the category.`
    );
    if (!ok) return;
  }
  document.querySelector("#category-error").textContent = "";
  try {
    await api(`/api/categories/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ hidden }),
    });
    await loadCategories();
  } catch (error) {
    document.querySelector("#category-error").textContent = error.message;
  }
}

async function addCategory(event) {
  event.preventDefault();
  const input = document.querySelector("#new-category");
  const error = document.querySelector("#category-error");
  error.textContent = "";
  try {
    const created = await api("/api/categories", {
      method: "POST",
      body: JSON.stringify({ name: input.value, kind: state.kind }),
    });
    input.value = "";
    await loadCategories();
    renderCategorySelect(created.id);
  } catch (err) {
    error.textContent = err.message;
  }
}

document.querySelector("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const error = document.querySelector("#login-error");
  error.textContent = "";
  const password = document.querySelector("#login-password").value;
  try {
    await api("/api/login", {
      method: "POST",
      body: JSON.stringify({ password }),
    });
    document.querySelector("#login-password").value = "";
    await enterApp();
  } catch (err) {
    error.textContent = err.message;
  }
});

document.querySelector("#entry-form").addEventListener("submit", saveEntry);
document.querySelector("#cancel-edit").addEventListener("click", async () => {
  if (state.nav.length) await goBack();
  else {
    resetForm();
    await showScreen("month");
  }
});
document.querySelector("#back-button").addEventListener("click", () => goBack());
document.querySelector("#delete-entry").addEventListener("click", deleteEntry);
document.querySelector("#category-form").addEventListener("submit", addCategory);
document.querySelector(".segment").addEventListener("click", (event) => {
  const button = event.target.closest("[data-kind]");
  if (button) setKind(button.dataset.kind);
});
document.querySelector("#method-field").addEventListener("click", (event) => {
  const button = event.target.closest("[data-method]");
  if (button) setMethod(button.dataset.method);
});
document.querySelector("#download-md").addEventListener("click", () => downloadReport("md"));
document.querySelector("#download-json").addEventListener("click", () => downloadReport("json"));
document.querySelector("#lock-button").addEventListener("click", async () => {
  await api("/api/logout", { method: "POST" });
  showLogin();
});

document.addEventListener("click", async (event) => {
  const tab = event.target.closest(".tab");
  if (tab) {
    await showScreen(tab.dataset.screen, { fromTab: true });
    return;
  }
  const step = event.target.closest("[data-month-step]");
  if (step) {
    await changeMonth(Number(step.dataset.monthStep));
    return;
  }
  const layout = event.target.closest("[data-month-layout]");
  if (layout) {
    await setMonthLayout(layout.dataset.monthLayout);
    return;
  }
  const hide = event.target.closest("[data-hide]");
  if (hide) {
    await setHidden(Number(hide.dataset.hide), true);
    return;
  }
  const restore = event.target.closest("[data-restore]");
  if (restore) {
    await setHidden(Number(restore.dataset.restore), false);
    return;
  }
  const edit = event.target.closest("[data-edit]");
  if (edit) {
    const tx = state.transactions.find((row) => row.id === Number(edit.dataset.edit));
    if (tx) startEdit(tx);
    return;
  }
  const category = event.target.closest("[data-category]");
  if (category) await openCategory(category.dataset.category);
});

syncLayoutButtons();

fetch("/api/session")
  .then(async (response) => {
    if (response.ok) await enterApp();
    else showLogin();
  })
  .catch(() => showLogin());
