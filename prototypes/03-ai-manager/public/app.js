const SCENARIO_LABELS = {
  in_1c_with_sales: "В 1С, есть продажи",
  in_1c_no_sales: "В 1С, продаж нет",
  not_in_1c: "Нет в 1С",
};

const SCENARIO_CLASS = {
  in_1c_with_sales: "good",
  in_1c_no_sales: "warn",
  not_in_1c: "neutral",
};

const CRITERIA_LABELS = {
  usesHistory: "история",
  answersObjection: "возражение",
  staysWithinMatrix: "матрица",
  fixesNextStep: "шаг",
};

const QUICK_PHRASES = [
  "Коврик для бани 40x60, 60 штук. Какая цена?",
  "На маркетплейсе дешевле, почему у вас дорого?",
  "Коврик придверный 60x90, 30 штук, по 500.",
  "Можно отсрочку платежа 60 дней?",
  "Согласен, оформляйте.",
];

const state = {
  view: null,
  clientId: null,
  detail: null,
  search: "",
  sending: false,
};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatPrice(value) {
  return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(value).replace(/\u00A0/g, " ");
}

function formatDate(iso) {
  if (!iso) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split("-");
    return `${d}.${m}.${y}`;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function showToast(message, isError = false) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.classList.toggle("error", isError);
  el.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => el.classList.remove("show"), 3200);
}

async function api(path, options) {
  const res = await fetch(path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Ошибка запроса (${res.status})`);
  return data;
}

function renderKpi() {
  const summary = state.view.summary;
  const items = [
    ["Клиентов", summary.clients],
    ["Договорённостей", summary.agreements],
    ["Эскалаций", summary.escalations],
    ["Эвал по чек-листу", `${summary.evalPassed}/${summary.evalTotal}`],
    ["Строк матрицы", summary.matrixRows],
  ];
  document.getElementById("kpi").innerHTML = items
    .map(
      ([label, value]) => `
      <div class="kpi">
        <div class="value">${escapeHtml(value)}</div>
        <div class="label">${escapeHtml(label)}</div>
      </div>`,
    )
    .join("");
}

function renderClientList() {
  const query = state.search.trim().toLowerCase();
  const clients = state.view.clients.filter((client) => client.name.toLowerCase().includes(query));
  const list = document.getElementById("client-list");
  if (clients.length === 0) {
    list.innerHTML = `<li class="empty">Ничего не найдено</li>`;
    return;
  }
  list.innerHTML = clients
    .map((client) => {
      const active = client.id === state.clientId ? " active" : "";
      return `
      <li>
        <button type="button" class="client-item${active}" data-client-id="${escapeHtml(client.id)}">
          <span class="name">${escapeHtml(client.name)}</span>
          <span class="pill ${SCENARIO_CLASS[client.scenario] ?? "neutral"}">${escapeHtml(SCENARIO_LABELS[client.scenario] ?? client.scenario)}</span>
          <span class="meta">${escapeHtml(client.regions.join(", "))} · фактов: ${escapeHtml(client.factsCount)} · диалогов: ${escapeHtml(client.chatTurns)}</span>
        </button>
      </li>`;
    })
    .join("");
}

function renderClientHead() {
  const detail = state.detail;
  const root = document.getElementById("client-head");
  if (!detail) {
    root.innerHTML = "";
    return;
  }
  const card = detail.client;
  root.innerHTML = `
    <div class="detail-head">
      <div>
        <h2>${escapeHtml(card.name)}</h2>
        <div class="muted">
          ${escapeHtml(card.country)} · ${escapeHtml(card.regions.join(", "))}
          ${card.identifier ? ` · ${escapeHtml(card.identifier.type)} ${escapeHtml(card.identifier.value)}` : ""}
          · документов 1С: ${detail.reconciliation.documents.length} · фактов: ${detail.facts.length}
        </div>
      </div>
      <span class="pill ${SCENARIO_CLASS[detail.scenario]}">${escapeHtml(SCENARIO_LABELS[detail.scenario])}</span>
    </div>`;
}

function badgesFor(analysis) {
  if (!analysis) return "";
  const badges = [];
  if (analysis.matrixChecks.length > 0 && analysis.matrixChecks.every((check) => check.allowed)) {
    badges.push(`<span class="badge-sm ok">матрица проверена</span>`);
  }
  if (analysis.usedHistory) badges.push(`<span class="badge-sm accent">история клиента</span>`);
  if (analysis.addressedObjection) badges.push(`<span class="badge-sm ok">возражение отработано</span>`);
  if (analysis.negotiationExampleId) {
    badges.push(`<span class="badge-sm neutral">пример ${escapeHtml(analysis.negotiationExampleId)}</span>`);
  }
  if (analysis.escalation) {
    badges.push(`<span class="badge-sm warn">эскалация: ${escapeHtml(analysis.escalation.reason)}</span>`);
  }
  if (badges.length === 0) return "";
  return `<div class="badges">${badges.join("")}</div>`;
}

function renderChat() {
  const detail = state.detail;
  const root = document.getElementById("chat");
  if (!detail) {
    root.innerHTML = "";
    return;
  }
  if (detail.chat.length === 0) {
    root.innerHTML = `<p class="empty">Начните диалог: напишите сообщение клиента или выберите быструю фразу ниже.</p>`;
    return;
  }
  root.innerHTML = detail.chat
    .map((turn) => {
      if (turn.role === "client") {
        return `<div class="bubble client">${escapeHtml(turn.text)}<span class="time">${escapeHtml(formatDate(turn.at))}</span></div>`;
      }
      const nextStep = turn.analysis?.nextStep
        ? `<div class="next-step">Следующий шаг: ${escapeHtml(turn.analysis.nextStep)}</div>`
        : "";
      return `<div class="bubble manager">${escapeHtml(turn.text)}${badgesFor(turn.analysis)}${nextStep}<span class="time">${escapeHtml(formatDate(turn.at))}</span></div>`;
    })
    .join("");
  root.scrollTop = root.scrollHeight;
}

function renderQuick() {
  document.getElementById("quick").innerHTML = QUICK_PHRASES.map(
    (phrase) => `<button type="button" data-phrase="${escapeHtml(phrase)}">${escapeHtml(phrase)}</button>`,
  ).join("");
}

function renderMatrix() {
  const highlighted = new Set();
  const chat = state.detail?.chat ?? [];
  for (let index = chat.length - 1; index >= 0; index -= 1) {
    const quotes = chat[index]?.analysis?.priceQuotes ?? [];
    if (quotes.length > 0) {
      quotes.forEach((quote) => highlighted.add(quote.skuId));
      break;
    }
  }
  document.getElementById("matrix").innerHTML = `
    <h2>Матрица цен</h2>
    <table class="matrix">
      <thead><tr><th>Артикул</th><th>Товар</th><th>База</th><th>Минимум</th></tr></thead>
      <tbody>
        ${state.view.matrix
          .map(
            (row) => `
          <tr class="${highlighted.has(row.skuId) ? "highlight" : ""}">
            <td>${escapeHtml(row.article)}</td>
            <td>${escapeHtml(row.name)}<div class="tiers">${row.tiers.map((tier) => `${escapeHtml(tier.minQty)}+ −${escapeHtml(tier.discountPct)}%`).join(" · ")}</div></td>
            <td class="num">${escapeHtml(formatPrice(row.basePrice))} ₽</td>
            <td class="num">${escapeHtml(formatPrice(row.minPrice))} ₽</td>
          </tr>`,
          )
          .join("")}
      </tbody>
    </table>`;
}

function renderAgreements() {
  const items = state.view.agreements;
  document.getElementById("agreements").innerHTML = `
    <h2>Журнал договорённостей</h2>
    ${
      items.length === 0
        ? `<p class="empty">Договорённостей пока нет.</p>`
        : `<ul class="journal">${items
            .map(
              (item) => `
          <li>
            <div><strong>${escapeHtml(item.clientName)}</strong> · ${escapeHtml(item.article)} · ${escapeHtml(item.qty)} шт по ${escapeHtml(formatPrice(item.price))} ₽</div>
            <div class="meta">${escapeHtml(item.id)} · ${escapeHtml(formatDate(item.at))}</div>
          </li>`,
            )
            .join("")}</ul>`
    }`;
}

function renderEscalations() {
  const items = state.view.escalations;
  document.getElementById("escalations").innerHTML = `
    <h2>Журнал эскалаций</h2>
    ${
      items.length === 0
        ? `<p class="empty">Эскалаций пока нет.</p>`
        : `<ul class="journal">${items
            .map(
              (item) => `
          <li>
            <div><strong>${escapeHtml(item.clientName)}</strong> · ${escapeHtml(item.reason)}</div>
            <div class="meta">
              ${item.requestedSkuId ? `${escapeHtml(item.requestedSkuId)} · ` : ""}
              ${item.requestedQty != null ? `${escapeHtml(item.requestedQty)} шт · ` : ""}
              ${item.requestedPrice != null ? `запрошено ${escapeHtml(formatPrice(item.requestedPrice))} ₽ · ` : ""}
              ${escapeHtml(item.id)} · ${escapeHtml(formatDate(item.at))}
            </div>
          </li>`,
            )
            .join("")}</ul>`
    }`;
}

function renderEval() {
  const report = state.view.evalReport;
  document.getElementById("eval").innerHTML = `
    <h2>Оценка по чек-листу ТЗ</h2>
    <div class="eval-score">
      <span class="big">${escapeHtml(report.passed)}/${escapeHtml(report.total)}</span>
      <span class="muted">проходной балл ${escapeHtml(report.threshold)} · считается прогоном движка</span>
    </div>
    <ul class="eval-list">
      ${report.dialogs
        .map(
          (dialog) => `
        <li>
          <div class="title">
            <span>${escapeHtml(dialog.title)}</span>
            <span class="pill ${dialog.passed ? "good" : "bad"}">${dialog.passed ? "зачёт" : "незачёт"}</span>
          </div>
          <div class="muted" style="font-size:12px">${escapeHtml(dialog.clientName)} · цен в матрице: ${escapeHtml(dialog.matrixQuotes)}</div>
          <div class="criteria">
            ${Object.entries(dialog.criteria)
              .map(
                ([key, value]) =>
                  `<span class="criterion ${value ? "on" : "off"}" title="${key === "answersObjection" && dialog.objections === 0 ? "возражений не было - критерий не применяется" : ""}">${escapeHtml(CRITERIA_LABELS[key] ?? key)}${value ? " ✓" : " ✗"}</span>`,
              )
              .join("")}
          </div>
        </li>`,
        )
        .join("")}
    </ul>`;
}

function renderRight() {
  renderMatrix();
  renderAgreements();
  renderEscalations();
  renderEval();
}

function renderDetail() {
  renderClientHead();
  renderChat();
  renderRight();
}

async function refreshState() {
  state.view = await api("/api/state");
  renderKpi();
  renderClientList();
  renderRight();
}

async function loadClient(clientId) {
  state.clientId = clientId;
  state.detail = await api(`/api/clients/${encodeURIComponent(clientId)}`);
  renderClientList();
  renderDetail();
}

async function sendMessage(text) {
  if (state.sending || !state.clientId) return;
  const message = text.trim();
  if (message.length === 0) {
    showToast("Введите сообщение клиента", true);
    return;
  }
  state.sending = true;
  const button = document.querySelector("#chat-form button");
  if (button) button.disabled = true;
  try {
    await api(`/api/clients/${encodeURIComponent(state.clientId)}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message }),
    });
    document.getElementById("chat-input").value = "";
    await refreshState();
    await loadClient(state.clientId);
  } catch (error) {
    showToast(error.message, true);
  } finally {
    state.sending = false;
    if (button) button.disabled = false;
  }
}

function init() {
  document.getElementById("client-list").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-client-id]");
    if (!button) return;
    try {
      await loadClient(button.dataset.clientId);
    } catch (error) {
      showToast(error.message, true);
    }
  });
  document.getElementById("search").addEventListener("input", (event) => {
    state.search = event.target.value;
    renderClientList();
  });
  document.getElementById("quick").addEventListener("click", (event) => {
    const button = event.target.closest("[data-phrase]");
    if (!button) return;
    document.getElementById("chat-input").value = button.dataset.phrase;
    document.getElementById("chat-input").focus();
  });
  document.getElementById("chat-form").addEventListener("submit", (event) => {
    event.preventDefault();
    sendMessage(document.getElementById("chat-input").value);
  });
  document.getElementById("reset-chat").addEventListener("click", async () => {
    if (!state.clientId) return;
    try {
      await api(`/api/clients/${encodeURIComponent(state.clientId)}/reset`, { method: "POST" });
      showToast("Диалог сброшен, журналы сохранены");
      await refreshState();
      await loadClient(state.clientId);
    } catch (error) {
      showToast(error.message, true);
    }
  });
  renderQuick();
  refreshState()
    .then(() => {
      const first = state.view.clients[0];
      if (first) return loadClient(first.id);
      return undefined;
    })
    .catch((error) => showToast(error.message, true));
}

init();
