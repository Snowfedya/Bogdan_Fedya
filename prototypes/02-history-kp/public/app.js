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

const FACT_LABELS = {
  request: "запрос",
  objection: "возражение",
  agreement: "договорённость",
  open_question: "открытый вопрос",
  product: "товар",
};

const KIND_LABELS = {
  email: "email",
  messenger: "мессенджер",
  call: "звонок",
};

const CHANNEL_LABELS = {
  retail: "розница",
  wholesale: "опт",
  both: "розница и опт",
};

const state = {
  view: null,
  selectedClientId: null,
  selectedGroup: null,
  detail: null,
  search: "",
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
  return date.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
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
    ["Клиентов", summary.totalClients],
    ["В 1С с продажами", summary.in1cWithSales],
    ["В 1С без продаж", summary.in1cNoSales],
    ["Нет в 1С", summary.notIn1c],
    ["Файлов КП", summary.kpFiles],
    ["Отправок", summary.sentTotal],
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
      const active = client.id === state.selectedClientId ? " active" : "";
      return `
      <li>
        <button type="button" class="client-item${active}" data-client-id="${escapeHtml(client.id)}">
          <span class="name">${escapeHtml(client.name)}</span>
          <span class="pill ${SCENARIO_CLASS[client.scenario] ?? "neutral"}">${escapeHtml(SCENARIO_LABELS[client.scenario] ?? client.scenario)}</span>
          <span class="meta">${escapeHtml(client.regions.join(", "))} · фактов: ${escapeHtml(client.factsCount)} · документов: ${escapeHtml(client.documentsCount)}</span>
        </button>
      </li>`;
    })
    .join("");
}

function renderReconciliation(detail) {
  const reconciliation = detail.reconciliation;
  const counterparty = reconciliation.counterparty;
  const docs = reconciliation.documents;
  const docsHtml =
    docs.length === 0
      ? `<p class="empty">Документов продаж за два года нет.</p>`
      : docs
          .map(
            (doc) => `
        <div class="doc">
          <div class="doc-head">
            <strong>№ ${escapeHtml(doc.number)}</strong>
            <span class="muted">от ${escapeHtml(formatDate(doc.date))}</span>
            <span class="pill accent">${escapeHtml(formatPrice(doc.total))} ₽</span>
          </div>
          <table>
            <thead>
              <tr><th>Артикул</th><th>Товар</th><th>Кол-во</th><th>Цена</th><th>Сумма</th></tr>
            </thead>
            <tbody>
              ${doc.items
                .map(
                  (item) => `
                <tr>
                  <td>${escapeHtml(item.article)}</td>
                  <td>${escapeHtml(item.name)}</td>
                  <td>${escapeHtml(item.qty)}</td>
                  <td>${escapeHtml(formatPrice(item.price))} ₽</td>
                  <td>${escapeHtml(formatPrice(item.sum))} ₽</td>
                </tr>`,
                )
                .join("")}
            </tbody>
          </table>
        </div>`,
          )
          .join("");
  return `
    <section class="card">
      <h2>Сверка с 1С</h2>
      <p>
        <span class="pill ${SCENARIO_CLASS[detail.scenario]}">${escapeHtml(SCENARIO_LABELS[detail.scenario])}</span>
        ${
          counterparty
            ? ` · контрагент: <strong>${escapeHtml(counterparty.name)}</strong> (ИНН ${escapeHtml(counterparty.inn)})`
            : " · контрагент с таким ИНН/УНП в 1С не найден"
        }
        <span class="muted"> · окно ${escapeHtml(formatDate(reconciliation.windowStart))} – ${escapeHtml(formatDate(reconciliation.windowEnd))}</span>
      </p>
      ${docsHtml}
    </section>`;
}

function renderFacts(detail) {
  const facts = detail.facts;
  const body =
    facts.length === 0
      ? `<p class="empty">Переписки, звонков и сообщений по этому клиенту нет.</p>`
      : `<ul class="facts">${facts
          .map(
            (fact) => `
          <li class="fact">
            <div class="quote">«${escapeHtml(fact.quote)}»</div>
            <div class="meta">
              <span class="pill accent">${escapeHtml(FACT_LABELS[fact.type] ?? fact.type)}</span>
              <span class="pill neutral">${escapeHtml(KIND_LABELS[fact.kind] ?? fact.kind)}</span>
              <span>${escapeHtml(formatDate(fact.date))}</span>
              <span>${escapeHtml(fact.author)}</span>
              <span>${fact.direction === "inbound" ? "входящее" : "исходящее"}</span>
              ${fact.skuIds.length ? `<span>артикулы: ${escapeHtml(fact.skuIds.join(", "))}</span>` : ""}
            </div>
          </li>`,
          )
          .join("")}</ul>`;
  return `
    <section class="card">
      <h2>Факты общения</h2>
      ${body}
    </section>`;
}

function renderKpSection(detail) {
  const groupOptions = detail.groups
    .map(
      (group) =>
        `<option value="${escapeHtml(group.id)}"${group.id === detail.selectedGroup ? " selected" : ""}>${escapeHtml(group.name)}</option>`,
    )
    .join("");
  const positions = detail.positions;
  const table =
    positions.length === 0
      ? `<p class="empty">По выбранной группе нет позиций для КП.</p>`
      : `<table class="kp">
          <thead>
            <tr><th>№</th><th>Артикул</th><th>Товар</th><th>Цена за ед.</th><th>Ед.</th><th>Наличие</th><th>Источник</th></tr>
          </thead>
          <tbody>
            ${positions
              .map(
                (position, index) => `
              <tr>
                <td>${index + 1}</td>
                <td>${escapeHtml(position.article)}</td>
                <td>${escapeHtml(position.name)}</td>
                <td class="num">${escapeHtml(formatPrice(position.price))} ₽</td>
                <td>${escapeHtml(position.unit)}</td>
                <td>${escapeHtml(position.availability)}</td>
                <td>${position.source === "last_sale" ? "последняя продажа из 1С" : position.lastSalePrice != null ? `находка · продавали по ${escapeHtml(formatPrice(position.lastSalePrice))} ₽` : "находка"}</td>
              </tr>`,
              )
              .join("")}
          </tbody>
        </table>`;

  const generated = detail.generatedKps;
  const generatedHtml =
    generated.length === 0
      ? `<p class="empty">КП ещё не формировались.</p>`
      : `<div class="generated">${generated
          .map(
            (kp) =>
              `<a href="${escapeHtml(kp.downloadUrl)}" download>${escapeHtml(kp.fileName)} · ${escapeHtml(kp.positionsCount)} поз. · ${escapeHtml(Math.max(1, Math.round(kp.sizeBytes / 1024)))} КБ</a>`,
          )
          .join("")}</div>`;

  return `
    <section class="card">
      <h2>Excel-КП</h2>
      <div class="toolbar">
        <label for="group-select">Товарная группа:</label>
        <select id="group-select">${groupOptions}</select>
        <button type="button" class="primary" id="generate-kp"${positions.length === 0 ? " disabled" : ""}>Сформировать КП</button>
      </div>
      ${table}
      ${generatedHtml}
    </section>`;
}

function renderLetterSection(detail) {
  const draft = detail.letterDraft;
  const groupsOptions = detail.groups
    .map(
      (group) =>
        `<option value="${escapeHtml(group.id)}"${group.id === detail.selectedGroup ? " selected" : ""}>${escapeHtml(group.name)}</option>`,
    )
    .join("");
  return `
    <section class="card">
      <h2>Письмо</h2>
      <div class="form-row">
        <label for="letter-group">Товарная группа</label>
        <select id="letter-group">${groupsOptions}</select>
      </div>
      <div class="form-row">
        <label for="letter-to">Получатель</label>
        <input id="letter-to" type="email" class="wide" value="${escapeHtml(draft?.to ?? "")}" />
      </div>
      <div class="form-row">
        <label for="letter-subject">Тема</label>
        <input id="letter-subject" type="text" class="wide" value="${escapeHtml(draft?.subject ?? "")}" />
      </div>
      <div class="form-row">
        <label for="letter-body">Текст письма</label>
        <textarea id="letter-body">${escapeHtml(draft?.body ?? "")}</textarea>
      </div>
      <div class="toolbar">
        <button type="button" class="primary" id="send-letter">Утвердить и отправить (демо)</button>
        <span class="muted">Отправка фиксируется в журнале; реальное письмо не уходит.</span>
      </div>
    </section>`;
}

function renderJournal(entries, title) {
  const body =
    entries.length === 0
      ? `<p class="empty">Отправок пока нет.</p>`
      : `<ul class="journal">${entries
          .map(
            (entry) => `
          <li>
            <div><strong>${escapeHtml(entry.subject)}</strong> → ${escapeHtml(entry.to)}</div>
            <div class="meta">
              ${escapeHtml(entry.clientName)} · ${escapeHtml(entry.groupName)} · ${escapeHtml(entry.kpFileName)} · ${escapeHtml(formatDate(entry.sentAt))}
              <span class="pill good">${escapeHtml(entry.status)}</span>
            </div>
          </li>`,
          )
          .join("")}</ul>`;
  return `
    <section class="card">
      <h2>${escapeHtml(title)}</h2>
      ${body}
    </section>`;
}

function renderDetail() {
  const root = document.getElementById("detail");
  const detail = state.detail;
  if (!detail) {
    root.innerHTML = `<section class="card"><p class="empty">Выберите клиента слева.</p></section>`;
    return;
  }
  const card = detail.client;
  const head = `
    <section class="card detail-head">
      <div>
        <h2>${escapeHtml(card.name)}</h2>
        <div class="muted">
          ${escapeHtml(card.country)} · ${escapeHtml(card.regions.join(", "))} · канал: ${escapeHtml(CHANNEL_LABELS[card.channel] ?? card.channel)}
          ${card.identifier ? ` · ${escapeHtml(card.identifier.type)} ${escapeHtml(card.identifier.value)}` : ""}
        </div>
      </div>
      <span class="pill ${SCENARIO_CLASS[detail.scenario]}">${escapeHtml(SCENARIO_LABELS[detail.scenario])}</span>
    </section>`;
  root.innerHTML =
    head +
    renderReconciliation(detail) +
    renderFacts(detail) +
    renderKpSection(detail) +
    renderLetterSection(detail) +
    renderJournal(detail.journal, "Журнал отправок клиента") +
    renderJournal(state.view.journal, "Общий журнал отправок");
  attachDetailHandlers();
}

function attachDetailHandlers() {
  const detail = state.detail;
  if (!detail) return;
  const groupSelect = document.getElementById("group-select");
  if (groupSelect) {
    groupSelect.addEventListener("change", async () => {
      try {
        await loadDetail(state.selectedClientId, groupSelect.value);
      } catch (error) {
        showToast(error.message, true);
      }
    });
  }
  const letterGroup = document.getElementById("letter-group");
  if (letterGroup) {
    letterGroup.addEventListener("change", async () => {
      try {
        await loadDetail(state.selectedClientId, letterGroup.value);
      } catch (error) {
        showToast(error.message, true);
      }
    });
  }
  const generateBtn = document.getElementById("generate-kp");
  if (generateBtn) {
    generateBtn.addEventListener("click", async () => {
      generateBtn.disabled = true;
      try {
        const result = await api(`/api/clients/${encodeURIComponent(state.selectedClientId)}/kp`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ groupId: detail.selectedGroup }),
        });
        showToast(`КП сформировано: ${result.kp.fileName}`);
        await refreshState();
        await loadDetail(state.selectedClientId, detail.selectedGroup);
      } catch (error) {
        showToast(error.message, true);
        generateBtn.disabled = false;
      }
    });
  }
  const sendBtn = document.getElementById("send-letter");
  if (sendBtn) {
    sendBtn.addEventListener("click", async () => {
      const payload = {
        groupId: detail.selectedGroup,
        to: document.getElementById("letter-to").value,
        subject: document.getElementById("letter-subject").value,
        body: document.getElementById("letter-body").value,
      };
      sendBtn.disabled = true;
      try {
        const result = await api(`/api/clients/${encodeURIComponent(state.selectedClientId)}/send`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        });
        showToast(`Письмо отправлено (демо): ${result.entry.to}`);
        await refreshState();
        await loadDetail(state.selectedClientId, detail.selectedGroup);
      } catch (error) {
        showToast(error.message, true);
        sendBtn.disabled = false;
      }
    });
  }
}

async function refreshState() {
  state.view = await api("/api/state");
  renderKpi();
  renderClientList();
}

async function loadDetail(clientId, groupId) {
  state.selectedClientId = clientId;
  state.selectedGroup = groupId ?? null;
  const query = groupId ? `?group=${encodeURIComponent(groupId)}` : "";
  state.detail = await api(`/api/clients/${encodeURIComponent(clientId)}${query}`);
  state.selectedGroup = state.detail.selectedGroup;
  renderClientList();
  renderDetail();
}

async function init() {
  const list = document.getElementById("client-list");
  list.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-client-id]");
    if (!button) return;
    try {
      await loadDetail(button.dataset.clientId);
    } catch (error) {
      showToast(error.message, true);
    }
  });
  document.getElementById("search").addEventListener("input", (event) => {
    state.search = event.target.value;
    renderClientList();
  });
  try {
    await refreshState();
    const first = state.view.clients[0];
    if (first) await loadDetail(first.id);
  } catch (error) {
    showToast(error.message, true);
  }
}

init();
