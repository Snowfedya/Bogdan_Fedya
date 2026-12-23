const COUNTRY_LABEL = { RU: "Россия", BY: "Беларусь", KZ: "Казахстан" };
const CHANNEL_LABEL = { retail: "розница", wholesale: "опт", both: "опт и розница" };
const IDENTIFIER_LABEL = { INN: "ИНН", "УНП": "УНП", "БИН": "БИН" };

let state = null;
let toastTimer = null;

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function money(value, digits = 0) {
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

function fmtDateTime(iso) {
  try {
    return new Date(iso).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  } catch {
    return iso;
  }
}

function groupName(id) {
  return state.groups.find((g) => g.id === id)?.name ?? id;
}

function showToast(message, isError = false) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.classList.toggle("error", isError);
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "content-type": "application/json" },
    ...options,
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  if (!res.ok) throw new Error(data.error ?? `Ошибка запроса (${res.status})`);
  return data;
}

async function loadState() {
  const res = await fetch("/api/state");
  state = await res.json();
  renderAll();
}

function renderAll() {
  renderKpi();
  renderCompanies();
  renderMatching();
  renderPrices();
}

function renderKpi() {
  const s = state.summary;
  const items = [
    { label: "Карточек компаний", value: s.totalCards, sub: `${s.totalSightings} находок склеено` },
    { label: "Города и страны", value: `RU ${s.countries.RU} · BY ${s.countries.BY} · KZ ${s.countries.KZ}`, sub: "Россия, Беларусь, Казахстан", small: true },
    { label: "Авто-матчинг", value: s.autoMatches, sub: `уверенность ≥ 0,75` },
    { label: "На проверке", value: s.pendingReview, sub: `всего спорных: ${s.reviewMatches}${s.unmatchedMatches ? ` · без совпадения: ${s.unmatchedMatches}` : ""}` },
    { label: "Цен утверждено", value: `${s.approvedPrices} / ${s.resolvedMatches}`, sub: "ждут утверждения: " + s.pendingPrices },
    { label: "Средняя маржа", value: s.avgMarginPct === null ? "—" : `${s.avgMarginPct.toLocaleString("ru-RU")}%`, sub: "по рекомендованным и утверждённым ценам" },
  ];
  document.getElementById("kpi").innerHTML = items
    .map(
      (it) => `
      <div class="kpi">
        <div class="kpi-label">${escapeHtml(it.label)}</div>
        <div class="kpi-value" ${it.small ? 'style="font-size:17px"' : ""}>${escapeHtml(it.value)}</div>
        <div class="kpi-sub">${escapeHtml(it.sub)}</div>
      </div>`,
    )
    .join("");
}

function contactHtml(contact) {
  const chips = [];
  if (contact.primary) chips.push('<span class="chip teal">основной</span>');
  if (!contact.valid) chips.push('<span class="chip bad">невалидный</span>');
  return `<li class="inline"><span>${escapeHtml(contact.email)}</span>${chips.join("")}<span class="contact-source">${escapeHtml(contact.source)}</span></li>`;
}

function companyCardHtml(card) {
  const identifier = card.identifier
    ? `<span class="chip">${escapeHtml(IDENTIFIER_LABEL[card.identifier.kind] ?? card.identifier.kind)} ${escapeHtml(card.identifier.value)}</span>`
    : "";
  const groups = card.productGroups.map((g) => `<span class="chip teal">${escapeHtml(groupName(g))}</span>`).join("");
  const sites = card.sites
    .map(
      (site) =>
        `<li><a href="${escapeHtml(site.url)}" target="_blank" rel="noreferrer">${escapeHtml(site.siteName)}</a> <span class="link-source">${site.source === "marketplace" ? "маркетплейс" : "сайт"}</span></li>`,
    )
    .join("");
  const products = card.sightings
    .map(
      (s) =>
        `<li><a href="${escapeHtml(s.url)}" target="_blank" rel="noreferrer">${escapeHtml(s.productText)}</a> — ${escapeHtml(money(s.publicPrice))} <span class="link-source">${escapeHtml(CHANNEL_LABEL[s.channel])}</span></li>`,
    )
    .join("");
  const revenue = card.revenue
    ? `${escapeHtml(money(card.revenue.amount))} · ${escapeHtml(card.revenue.period)} · ${escapeHtml(card.revenue.source)}`
    : `<span class="muted">${escapeHtml(card.revenueNote || "нет данных")}</span>`;

  return `
    <article class="card">
      <div class="company-head">
        <div>
          <h3 class="company-name">${escapeHtml(card.name)}</h3>
          <div class="company-meta">${escapeHtml(COUNTRY_LABEL[card.country] ?? card.country)} · ${escapeHtml(card.regions.join(", "))}</div>
        </div>
        <span class="chip ${card.channel === "both" ? "teal" : ""}">${escapeHtml(CHANNEL_LABEL[card.channel])}</span>
      </div>
      <div class="chips">${groups}${identifier}</div>
      <div class="card-body">
        ${card.description ? `<div class="muted">${escapeHtml(card.description)}</div>` : ""}
        <dl class="kv">
          <dt>Выручка</dt>
          <dd>${revenue}</dd>
          <dt>Витрины</dt>
          <dd><ul class="link-list">${sites}</ul></dd>
          <dt>Контакты</dt>
          <dd><ul class="contact-list">${card.contacts.map(contactHtml).join("") || '<li class="muted">не найдены</li>'}</ul></dd>
          <dt>Телефоны</dt>
          <dd>${escapeHtml(card.phones.join(", ") || "—")}</dd>
          <dt>Найденные товары</dt>
          <dd><ul class="link-list">${products}</ul></dd>
        </dl>
      </div>
    </article>`;
}

function renderCompanies() {
  const s = state.summary;
  document.getElementById("tab-companies").innerHTML = `
    <div class="section-title">
      <h2>Карточки компаний</h2>
      <span class="muted">${s.totalSightings} находок → ${s.totalCards} карточек · товарных групп: ${s.totalProductGroups}</span>
    </div>
    <div class="cards-grid">${state.cards.map(companyCardHtml).join("")}</div>`;
}

function skuOptions(selectedId) {
  const sorted = [...state.nomenclature].sort((a, b) => a.groupId.localeCompare(b.groupId) || a.article.localeCompare(b.article));
  return sorted
    .map(
      (item) =>
        `<option value="${escapeHtml(item.id)}" ${item.id === selectedId ? "selected" : ""}>${escapeHtml(item.article)} · ${escapeHtml(item.name)}</option>`,
    )
    .join("");
}

function confidenceHtml(confidence) {
  const pct = Math.round(confidence * 100);
  const warn = confidence < 0.75;
  return `<span class="confidence"><span class="bar ${warn ? "warn" : ""}"><span style="width:${pct}%"></span></span>${pct}%</span>`;
}

function evidenceHtml(evidence) {
  return `<div class="chip-list">${evidence.map((e) => `<span class="chip">${escapeHtml(e)}</span>`).join("") || '<span class="muted">—</span>'}</div>`;
}

function productCell(m) {
  return `
    <div><strong>${escapeHtml(m.productText)}</strong></div>
    <div class="muted">${escapeHtml(m.cardName)} · ${escapeHtml(m.siteName)}</div>
    <div class="muted"><a href="${escapeHtml(m.url)}" target="_blank" rel="noreferrer">ссылка на товар</a></div>`;
}

function renderReviewTable(rows, title, withSelect) {
  if (rows.length === 0) return "";
  const body = rows
    .map((m) => {
      const sku = m.sku ? `${m.sku.article} · ${m.sku.name}` : "—";
      const action = withSelect
        ? `<div class="inline">
             <select data-match="${escapeHtml(m.id)}" aria-label="Артикул 1С для ${escapeHtml(m.id)}">${skuOptions(m.decision?.skuId ?? m.topCandidateId)}</select>
             <button type="button" class="primary" data-action="approve-match" data-id="${escapeHtml(m.id)}">${m.decision ? "Изменить" : "Подтвердить"}</button>
           </div>
           ${m.decision ? `<div class="muted">${escapeHtml(m.decision.by)} · ${escapeHtml(fmtDateTime(m.decision.at))}</div>` : ""}`
        : escapeHtml(sku);
      return `
        <tr>
          <td>${productCell(m)}</td>
          <td class="num">${escapeHtml(money(m.publicPrice))}</td>
          <td class="num">${escapeHtml(money(m.pricing?.estimatedPurchasePrice ?? 0, 2))}</td>
          <td>${escapeHtml(sku)}</td>
          <td>${confidenceHtml(m.confidence)}</td>
          <td>${evidenceHtml(m.evidence)}</td>
          <td>${action}</td>
        </tr>`;
    })
    .join("");
  return `
    <div class="section-title"><h2>${escapeHtml(title)} (${rows.length})</h2></div>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Компания и товар клиента</th>
            <th class="num">Публичная цена</th>
            <th class="num">Оценка закупочной</th>
            <th>Артикул 1С</th>
            <th>Уверенность</th>
            <th>Признаки совпадения</th>
            <th>Действие</th>
          </tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
    </div>`;
}

function renderMatching() {
  const matches = state.matches;
  const pending = matches.filter((m) => m.status === "review" && !m.decision);
  const auto = matches.filter((m) => m.status === "auto");
  const resolvedReview = matches.filter((m) => m.status === "review" && m.decision);
  const unmatched = matches.filter((m) => m.status === "unmatched");

  const header = `
    <div class="section-title">
      <h2>Матчинг товаров с номенклатурой 1С</h2>
      <span class="muted">Авто при уверенности ≥ 0,75 · ручная проверка 0,50–0,74 · ${state.nomenclature.length} позиций 1С</span>
    </div>
    <div class="note">Уверенность складывается из признаков: вид товара, назначение, размер или количество. Спорные позиции не уходят в автоматику, а ждут решения менеджера.</div>`;

  const unmatchedBlock =
    unmatched.length > 0
      ? renderReviewTable(unmatched, "Без совпадения — назначьте артикул вручную", true)
      : `<div class="section-title"><h2>Без совпадения (0)</h2></div><div class="note">Позиции без совпадения появятся здесь и позволят назначить артикул вручную.</div>`;

  document.getElementById("tab-matching").innerHTML =
    header +
    renderReviewTable(pending, "Очередь ручной проверки", true) +
    (resolvedReview.length > 0 ? renderReviewTable(resolvedReview, "Подтверждено вручную", true) : "") +
    renderReviewTable(auto, "Авто-матчинг", false) +
    unmatchedBlock;
}

function renderPrices() {
  const cfg = state.config;
  const configCard = `
    <div class="section-title">
      <h2>Формулы ценообразования</h2>
      <span class="muted">коэффициенты и пороги настраиваются</span>
    </div>
    <form class="card config-card" id="config-form">
      <div class="config-grid">
        <label class="field">Розница (коэф.)
          <input type="number" step="0.01" min="0.01" max="1" name="retail" value="${cfg.channelFactors.retail}" />
        </label>
        <label class="field">Опт (коэф.)
          <input type="number" step="0.01" min="0.01" max="1" name="wholesale" value="${cfg.channelFactors.wholesale}" />
        </label>
        <label class="field">Опт и розница
          <input type="number" step="0.01" min="0.01" max="1" name="both" value="${cfg.channelFactors.both}" />
        </label>
        <label class="field">Занижение от оценки (0–1)
          <input type="number" step="0.01" min="0" max="0.99" name="undercut" value="${cfg.undercut}" />
        </label>
        <label class="field">Мин. маржа (0–1)
          <input type="number" step="0.01" min="0" max="0.99" name="minMargin" value="${cfg.minMargin}" />
        </label>
        <label class="field">Округление, ₽
          <input type="number" step="1" min="1" name="rounding" value="${cfg.rounding}" />
        </label>
      </div>
      <div class="formula">
        Оценка закупочной цены = публичная цена × коэффициент канала.<br />
        Рекомендуемая цена КП = оценка × (1 − занижение), округлённая до шага, в пределах от «себестоимость / (1 − мин. маржа)» до оценки.<br />
        Если минимум по марже выше оценки — берётся минимум по марже и показывается предупреждение.<br />
        Маржа = (цена КП − себестоимость) / цена КП.
      </div>
      <div class="inline"><button type="submit" class="primary" id="config-submit">Пересчитать</button><span class="muted">Изменения применяются ко всем позициям</span></div>
    </form>`;

  const resolved = state.matches.filter((m) => m.resolvedSkuId !== null);
  const rows = resolved
    .map((m) => {
      const p = m.pricing;
      const approved = m.priceDecision;
      const margin = approved ? approved.marginPct : p?.marginPct ?? 0;
      const below = approved ? approved.belowMinMargin : p?.belowMinMargin ?? false;
      const marginChip = `<span class="chip ${below ? "bad" : "good"}">${margin.toLocaleString("ru-RU")}%</span>`;
      const extraWarn = p?.aboveEstimatedPurchase
        ? `<div class="muted" style="margin-top:4px">выше оценки закупочной цены клиента</div>`
        : "";
      const currentPrice = approved ? approved.price : p?.recommendedPrice ?? 0;
      const status = approved
        ? `<span class="chip good">утверждено</span><div class="muted">${escapeHtml(approved.by)} · ${escapeHtml(fmtDateTime(approved.at))}</div>
           ${approved.belowMinMargin ? '<div class="chip bad" style="margin-top:4px">ниже мин. маржи</div>' : ""}`
        : `<span class="chip warn">ожидает утверждения</span>`;
      return `
        <tr>
          <td>${productCell(m)}</td>
          <td>${escapeHtml(m.sku?.article ?? "")}<div class="muted">${escapeHtml(m.sku?.name ?? "")}</div></td>
          <td class="num">${escapeHtml(money(m.publicPrice))}</td>
          <td class="num">${escapeHtml(money(p?.estimatedPurchasePrice ?? 0, 2))}</td>
          <td class="num">
            <div>реком.: <strong>${escapeHtml(money(p?.recommendedPrice ?? 0))}</strong></div>
            <div class="muted">себест.: ${escapeHtml(money(m.sku?.cost ?? 0))}</div>
            ${extraWarn}
          </td>
          <td>${marginChip}</td>
          <td>
            <div class="inline">
              <input type="number" min="1" step="1" data-price="${escapeHtml(m.id)}" value="${currentPrice}" aria-label="Цена КП для ${escapeHtml(m.id)}" />
              <button type="button" class="primary" data-action="approve-price" data-id="${escapeHtml(m.id)}">${approved ? "Изменить" : "Утвердить"}</button>
            </div>
            <div style="margin-top:6px">${status}</div>
          </td>
        </tr>`;
    })
    .join("");

  const pendingReview = state.summary.pendingReview;
  const pendingNote =
    pendingReview > 0
      ? `<div class="note" style="margin-bottom:12px">Ещё ${pendingReview} спорных позиций ждут подтверждения артикула в разделе «Матчинг».
           <button type="button" class="ghost" data-action="goto-tab" data-tab="matching" style="margin-left:8px">Перейти к матчингу</button></div>`
      : "";

  document.getElementById("tab-prices").innerHTML = `
    ${configCard}
    <div class="section-title"><h2>Цены по подтверждённым позициям (${resolved.length})</h2><span class="muted">утверждено: ${state.summary.approvedPrices} · ждут: ${state.summary.pendingPrices}</span></div>
    ${pendingNote}
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Компания и товар клиента</th>
            <th>Артикул 1С</th>
            <th class="num">Публичная цена</th>
            <th class="num">Оценка закупочной</th>
            <th class="num">Рекомендуемая цена КП</th>
            <th>Маржа</th>
            <th>Утверждение цены</th>
          </tr>
        </thead>
        <tbody>${rows || '<tr><td colspan="7" class="empty">Нет подтверждённых позиций</td></tr>'}</tbody>
      </table>
    </div>`;
}

function setTab(name) {
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${name}`));
}

document.getElementById("tabs").addEventListener("click", (event) => {
  const tab = event.target.closest(".tab");
  if (tab) setTab(tab.dataset.tab);
});

document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  try {
    if (action === "goto-tab") {
      setTab(button.dataset.tab);
      return;
    }
    if (action === "approve-match") {
      const id = button.dataset.id;
      const select = document.querySelector(`select[data-match="${CSS.escape(id)}"]`);
      button.disabled = true;
      await api(`/api/matches/${encodeURIComponent(id)}/approve`, {
        method: "POST",
        body: JSON.stringify({ skuId: select?.value }),
      });
      showToast("Артикул 1С подтверждён");
      await loadState();
      return;
    }
    if (action === "approve-price") {
      const id = button.dataset.id;
      const input = document.querySelector(`input[data-price="${CSS.escape(id)}"]`);
      const price = Number(input?.value);
      if (!Number.isFinite(price) || price <= 0) {
        showToast("Введите положительную цену", true);
        return;
      }
      button.disabled = true;
      await api(`/api/prices/${encodeURIComponent(id)}/approve`, {
        method: "POST",
        body: JSON.stringify({ price }),
      });
      showToast("Цена КП утверждена");
      await loadState();
    }
  } catch (error) {
    showToast(error.message, true);
    if (button) button.disabled = false;
  }
});

document.addEventListener("submit", async (event) => {
  if (event.target.id !== "config-form") return;
  event.preventDefault();
  const form = event.target;
  const data = new FormData(form);
  const payload = {
    channelFactors: {
      retail: Number(data.get("retail")),
      wholesale: Number(data.get("wholesale")),
      both: Number(data.get("both")),
    },
    undercut: Number(data.get("undercut")),
    minMargin: Number(data.get("minMargin")),
    rounding: Number(data.get("rounding")),
  };
  try {
    await api("/api/config", { method: "PUT", body: JSON.stringify(payload) });
    showToast("Формулы обновлены, цены пересчитаны");
    await loadState();
  } catch (error) {
    showToast(error.message, true);
  }
});

loadState().catch((error) => {
  document.querySelector("main").innerHTML = `<div class="warning-box">Не удалось загрузить данные: ${escapeHtml(error.message)}</div>`;
});
