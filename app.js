"use strict";

// ---------- Съхранение ----------
const KEY = "slimplan.v1";
let state = load();

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && Array.isArray(s.profiles)) return s;
  } catch (e) { /* повреден запис: започваме отначало */ }
  return { profiles: [], activeId: null, data: {} };
}
function save() { localStorage.setItem(KEY, JSON.stringify(state)); }

const profile = () => state.profiles.find(p => p.id === state.activeId) || null;
function pdata() {
  const id = state.activeId;
  if (!state.data[id]) state.data[id] = { diary: {}, weights: [], plans: {} };
  return state.data[id];
}

// ---------- Тема ----------
const darkMedia = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const choice = state.theme || "auto";
  const t = choice === "auto" ? (darkMedia.matches ? "dark" : "light") : choice;
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]').content = t === "dark" ? "#1b2220" : "#2f9e6e";
}
darkMedia.addEventListener("change", applyTheme);

// ---------- Помощни ----------
const $ = sel => document.querySelector(sel);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const round = n => Math.round(n);
const uid = () => Math.random().toString(36).slice(2, 10);

function dateKey(d = new Date()) {
  const z = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
function addDays(key, n) {
  const [y, m, d] = key.split("-").map(Number);
  return dateKey(new Date(y, m - 1, d + n));
}
function prettyDate(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("bg-BG", { weekday: "short", day: "numeric", month: "short" });
}

const SLOTS = [
  { key: "breakfast", name: "Закуска", share: 0.25 },
  { key: "lunch", name: "Обяд", share: 0.35 },
  { key: "snack", name: "Междинно", share: 0.10 },
  { key: "dinner", name: "Вечеря", share: 0.30 },
];
const slotName = k => (SLOTS.find(s => s.key === k) || { name: "Друго" }).name;

const ACTIVITY = [
  { v: 1.2, name: "Почти без движение (офис)" },
  { v: 1.375, name: "Леко (разходки, 1–3 тренировки седмично)" },
  { v: 1.55, name: "Умерено (3–5 тренировки седмично)" },
  { v: 1.725, name: "Много (тежък физически труд / спорт всеки ден)" },
];

// ---------- Калории ----------
function currentWeight(p) {
  const w = state.data[p.id]?.weights || [];
  return w.length ? w[w.length - 1].kg : p.weight;
}
function bmi(kg, cm) { return kg / ((cm / 100) ** 2); }

function calcTarget(p) {
  const kg = currentWeight(p);
  const bmr = 10 * kg + 6.25 * p.height - 5 * p.age + (p.sex === "m" ? 5 : -161);
  const tdee = bmr * p.activity;
  const floor = p.sex === "m" ? 1500 : 1200;
  const notes = [];
  let target = tdee;
  if (bmi(kg, p.height) < 18.5) {
    notes.push("Теглото ти е под нормалното. Приложението няма да предлага калориен дефицит. Посъветвай се с лекар.");
  } else if (kg > p.goal) {
    target = Math.max(tdee - 500, floor);
    if (target === floor && tdee - 500 < floor) notes.push(`Дневната цел е вдигната до безопасния минимум от ${floor} kcal.`);
  } else {
    notes.push("Достигнал си целта. Сега лимитът е за поддържане на теглото. 🎉");
  }
  if (p.age < 18) notes.push("Под 18 години отслабването трябва да става само след консултация с лекар.");
  return { bmr: round(bmr), tdee: round(tdee), target: round(target / 10) * 10, notes };
}

function dayEntries(key) { return pdata().diary[key] || []; }
function sum(entries) {
  return entries.reduce((a, e) => ({ kcal: a.kcal + e.kcal, p: a.p + e.p, c: a.c + e.c, f: a.f + e.f }), { kcal: 0, p: 0, c: 0, f: 0 });
}
function addEntry(key, entry) {
  const d = pdata().diary;
  (d[key] = d[key] || []).push({ id: uid(), ...entry });
  save();
}

// ---------- Меню ----------
function allowedMeals(slot, p) {
  const list = MEALS[slot].filter(m =>
    !(p.diet.veg && !m.tags.includes("veg")) &&
    !(p.diet.noFish && m.tags.includes("fish")) &&
    !(p.diet.glutenFree && m.tags.includes("gluten")) &&
    !(p.disliked || []).includes(m.id));
  return list.length ? list : MEALS[slot];
}
function pick(list, exclude = []) {
  const pool = list.filter(m => !exclude.includes(m.id));
  const from = pool.length ? pool : list;
  return from[Math.floor(Math.random() * from.length)];
}
// ID-та на ястията в същото хранене в съседните дни (за разнообразие).
function nearbyIds(key, slot, span = 3) {
  const d = pdata(), out = [];
  for (let n = -span; n <= span; n++) {
    const id = n && d.plans[addDays(key, n)]?.[slot]?.id;
    if (id) out.push(id);
  }
  return out;
}
function getPlan(key) {
  const p = profile(), d = pdata();
  if (!d.plans[key]) {
    d.plans[key] = {};
    for (const s of SLOTS) d.plans[key][s.key] = { id: pick(allowedMeals(s.key, p), nearbyIds(key, s.key)).id, eaten: false };
    save();
  }
  return d.plans[key];
}
// „Друго“: минава през всички подходящи ястия, преди да повтори някое.
function nextMeal(key, slot) {
  const cur = getPlan(key)[slot];
  const list = allowedMeals(slot, profile());
  cur.seen = [...new Set([...(cur.seen || []), cur.id])].filter(id => list.some(m => m.id === id));
  let pool = list.filter(m => !cur.seen.includes(m.id));
  if (!pool.length) { cur.seen = [cur.id]; pool = list.filter(m => m.id !== cur.id); }
  if (!pool.length) return;
  const near = nearbyIds(key, slot);
  const fresh = pool.filter(m => !near.includes(m.id));
  cur.id = pick(fresh.length ? fresh : pool).id;
}

// ---------- Дни за планиране (днес + 6 напред) ----------
function weekDays() { const t = dateKey(); return [...Array(7)].map((_, i) => addDays(t, i)); }
function dayLabel(key, long = false) {
  const t = dateKey();
  if (key === t) return long ? "днес" : "Днес";
  if (key === addDays(t, 1)) return long ? "утре" : "Утре";
  const [y, m, d] = key.split("-").map(Number);
  const wd = new Date(y, m - 1, d).toLocaleDateString("bg-BG", { weekday: long ? "long" : "short" });
  return long ? wd : `${wd} ${d}`;
}
function dayChips(selected, attr) {
  return `<div class="days">${weekDays().map(k =>
    `<button ${attr}="${k}" class="${k === selected ? "on" : ""}">${dayLabel(k)}</button>`).join("")}</div>`;
}

const mealById = id => Object.values(MEALS).flat().find(m => m.id === id);

// Порциите на неизядените ястия се нагласят според оставащите калории за деня.
function planPortions(key) {
  const plan = getPlan(key);
  const target = calcTarget(profile()).target;
  const eaten = sum(dayEntries(key)).kcal;
  const open = SLOTS.filter(s => !plan[s.key].eaten);
  const shares = open.reduce((a, s) => a + s.share, 0);
  const remaining = target - eaten;
  const out = {};
  for (const s of SLOTS) {
    const meal = mealById(plan[s.key].id);
    let factor = plan[s.key].factor || 1;
    if (!plan[s.key].eaten && shares > 0) {
      const budget = Math.max(remaining, 0) * s.share / shares;
      factor = Math.min(1.5, Math.max(0.5, budget / meal.kcal));
      factor = Math.round(factor * 10) / 10;
    }
    out[s.key] = { meal, factor, eaten: plan[s.key].eaten, tight: !plan[s.key].eaten && factor <= 0.5 };
  }
  return out;
}

// ---------- Изгледи ----------
let tab = "today";

function render() {
  const p = profile();
  $("#tabs").hidden = !p;
  $("#profileBtn").hidden = !p;
  if (!p) return renderProfileForm(null);
  $("#profileBtn").textContent = "👤 " + p.name;
  document.querySelectorAll(".tabs button").forEach(b => b.classList.toggle("active", b.dataset.tab === tab));
  ({ today: renderToday, menu: renderMenu, shop: renderShop, weight: renderWeight, profile: renderProfile })[tab]();
  window.scrollTo(0, 0);
}

const DISCLAIMER = `<p class="disclaimer">Приложението дава общи насоки и не замества съвет от лекар или диетолог. При здравословни проблеми, бременност или кърмене се консултирай със специалист.</p>`;

function renderToday() {
  const p = profile(), key = dateKey();
  const t = calcTarget(p);
  const entries = dayEntries(key);
  const tot = sum(entries);
  const left = t.target - tot.kcal;
  const pct = Math.min(100, tot.kcal / t.target * 100);
  const proteinGoal = round(Math.min(currentWeight(p), p.goal) * 1.6);

  const bySlot = [...SLOTS, { key: "other" }].map(s => {
    const list = entries.filter(e => (e.slot || "other") === s.key);
    if (!list.length) return "";
    return `<h3 style="margin-top:10px">${slotName(s.key)} <span class="muted small">${round(sum(list).kcal)} kcal</span></h3>` +
      list.map(e => `<div class="item"><div class="grow">${e.mealId ? `<a href="#" class="meal-link" data-recipe="${e.mealId}" data-f="${e.factor || 1}">${esc(e.name)}</a>` : esc(e.name)}${e.grams ? ` <button class="grams-btn" data-edit="${e.id}" aria-label="Промени грамовете">${e.grams} г ✎</button>` : ""}</div>
        <span class="kcal">${round(e.kcal)}</span><button class="ghost" data-del="${e.id}" aria-label="Изтрий">✕</button></div>`).join("");
  }).join("");

  $("#view").innerHTML = `
    ${t.notes.map(n => `<div class="notice">${esc(n)}</div>`).join("")}
    <div class="card hero-card">
      <div class="row" style="gap:16px">
        ${ring(pct, left < 0)}
        <div class="grow">
          <div class="muted">${left >= 0 ? "Остават за днес" : "Над лимита с"}</div>
          <div class="big">${Math.abs(round(left))} <span class="muted" style="font-size:16px">kcal</span></div>
          <div class="small">Изядени <b>${round(tot.kcal)}</b> от ${t.target} kcal</div>
        </div>
      </div>
      <div class="macros">
        <div><b>${round(tot.p)} г</b><span class="muted small">Протеин<br>цел ~${proteinGoal} г</span></div>
        <div><b>${round(tot.c)} г</b><span class="muted small">Въглехидрати</span></div>
        <div><b>${round(tot.f)} г</b><span class="muted small">Мазнини</span></div>
      </div>
    </div>
    <div class="card">
      <div class="row between"><h2>Дневник</h2><button id="addFood">+ Добави храна</button></div>
      ${bySlot || `<p class="muted">Още нищо не е записано днес. Добави храна или отметни ястие от „Меню“.</p>`}
    </div>
    <div class="card"><h2>Последните 7 дни</h2>${weekChart(t.target)}</div>
    ${DISCLAIMER}`;

  $("#addFood").onclick = () => openAddFood(key);
  document.querySelectorAll("[data-recipe]").forEach(a => a.onclick = e => { e.preventDefault(); openMeal(a.dataset.recipe, +a.dataset.f); });
  document.querySelectorAll("[data-edit]").forEach(b => b.onclick = () => {
    const e = dayEntries(key).find(x => x.id === b.dataset.edit);
    askGrams(e.name, e.grams, e.kcal / e.grams, grams => {
      const k = grams / e.grams;
      Object.assign(e, { grams, kcal: e.kcal * k, p: e.p * k, c: e.c * k, f: e.f * k });
      if (e.factor) e.factor *= k;
      const pl = e.planSlot && pdata().plans[key]?.[e.planSlot];
      if (pl) pl.factor = e.factor;
      save(); render();
    });
  });
  document.querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
    const d = pdata().diary;
    const removed = d[key].find(e => e.id === b.dataset.del);
    d[key] = d[key].filter(e => e.id !== b.dataset.del);
    // Ако изтрием ястие от менюто, то отново става „неизядено“.
    if (removed?.planSlot && pdata().plans[key]) Object.assign(pdata().plans[key][removed.planSlot], { eaten: false, factor: 1 });
    save(); render();
  });
}

function ring(pct, over) {
  const r = 44, c = 2 * Math.PI * r;
  return `<svg class="ring" viewBox="0 0 110 110" width="104" height="104" aria-hidden="true">
    <circle cx="55" cy="55" r="${r}" fill="none" stroke="var(--line)" stroke-width="12"/>
    <circle cx="55" cy="55" r="${r}" fill="none" stroke="${over ? "var(--danger)" : "var(--accent)"}" stroke-width="12"
      stroke-linecap="round" stroke-dasharray="${c * pct / 100} ${c}" transform="rotate(-90 55 55)"/>
    <text x="55" y="61" text-anchor="middle" font-size="20" font-weight="700" fill="var(--text)">${round(pct)}%</text></svg>`;
}

function weekChart(target) {
  const today = dateKey();
  const days = [...Array(7)].map((_, i) => addDays(today, i - 6));
  const vals = days.map(d => sum(dayEntries(d)).kcal);
  const max = Math.max(target * 1.3, ...vals);
  const W = 320, H = 150, bw = 30, gap = (W - 7 * bw) / 8, base = H - 22;
  const y = v => base - v / max * (base - 10);
  const logged = vals.filter(v => v > 0);
  const avg = logged.length ? round(logged.reduce((a, b) => a + b, 0) / logged.length) : 0;
  const bars = days.map((d, i) => {
    const x = gap + i * (bw + gap), v = vals[i];
    const color = v > target ? "var(--danger)" : "var(--accent)";
    const [, , dd] = d.split("-");
    return `<rect x="${x}" y="${y(v)}" width="${bw}" height="${base - y(v)}" rx="5" fill="${color}" opacity="${d === today ? 1 : .75}"/>
      <text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${+dd}</text>`;
  }).join("");
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Калории за последните 7 дни">
      <line x1="0" x2="${W}" y1="${y(target)}" y2="${y(target)}" stroke="var(--muted)" stroke-dasharray="4 4"/>
      <text x="${W - 2}" y="${y(target) - 4}" text-anchor="end">лимит ${target}</text>${bars}</svg>
    <p class="muted small">Средно ${avg} kcal на ден (за дните със записи).</p>`;
}

// ---------- Снимки (безплатно, от Wikipedia) ----------
const IMG_KEY = "slimplan.img";
let imgCache = {};
try { imgCache = JSON.parse(localStorage.getItem(IMG_KEY)) || {}; } catch (e) { /* няма кеш */ }
const imgPending = {};
function photoUrl(q) {
  if (q in imgCache) return Promise.resolve(imgCache[q]);
  if (imgPending[q]) return imgPending[q];
  const url = "https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search" +
    "&gsrnamespace=0&gsrlimit=5&prop=pageimages&piprop=thumbnail&pithumbsize=640&gsrsearch=" + encodeURIComponent(q);
  imgPending[q] = fetch(url).then(r => r.json()).then(j => {
    const pages = Object.values(j.query?.pages || {}).sort((a, b) => a.index - b.index);
    const hit = pages.find(p => p.thumbnail && !/\.svg/i.test(p.thumbnail.source));
    imgCache[q] = hit ? hit.thumbnail.source : "";
    localStorage.setItem(IMG_KEY, JSON.stringify(imgCache));
    return imgCache[q];
  }).catch(() => "").finally(() => { delete imgPending[q]; });
  return imgPending[q];
}
const SLOT_EMOJI = { breakfast: "🥣", lunch: "🍲", snack: "🍎", dinner: "🥗" };
function slotOf(id) { return Object.keys(MEALS).find(k => MEALS[k].some(m => m.id === id)); }
function photoBox(id, cls = "") {
  const r = RECIPES[id] || {};
  return `<div class="photo ${cls}" data-photo="${esc(r.img || "")}"><span>${SLOT_EMOJI[slotOf(id)] || "🍽️"}</span></div>`;
}
function loadPhotos(root = document) {
  root.querySelectorAll("[data-photo]").forEach(el => {
    const q = el.dataset.photo;
    el.removeAttribute("data-photo");
    if (!q) return;
    photoUrl(q).then(u => {
      if (!u) return;
      const img = new Image();
      img.alt = "";
      img.loading = "lazy";
      img.onload = () => el.classList.add("loaded");
      img.src = u;
      el.appendChild(img);
    });
  });
}

// ---------- Количества ----------
const FRAC = { 0.25: "¼", 0.5: "½", 0.75: "¾" };
function fmtQty(q, unit = "г") {
  if (q == null) return "по вкус";
  if (unit === "г" || unit === "мл") {
    const step = q < 50 ? 5 : 10;
    return `${Math.max(step, Math.round(q / step) * step)} ${unit}`;
  }
  let v = Math.round(q * 4) / 4;
  if (v === 0) v = 0.25;
  const whole = Math.floor(v), frac = v - whole;
  return `${whole || ""}${FRAC[frac] || ""} ${unit}`.trim();
}
const scaledIng = (id, k) => (RECIPES[id]?.ing || []).map(([name, qty, unit]) =>
  ({ name, qty: qty == null ? null : qty * k, unit: qty == null ? null : unit || "г" }));

// ---------- Списък за пазар ----------
function shopList() { const d = pdata(); return d.shop = d.shop || []; }
function addToShop(items) {
  const list = shopList();
  let added = 0;
  for (const it of items) {
    const same = list.find(x => !x.done && x.name === it.name && x.unit === it.unit);
    if (same) { if (same.qty != null && it.qty != null) same.qty += it.qty; }
    else { list.push({ id: uid(), name: it.name, qty: it.qty, unit: it.unit, done: false }); }
    added++;
  }
  save();
  return added;
}
function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  ($("#dialog").open ? $("#dialog") : document.body).appendChild(t);
  setTimeout(() => t.remove(), 2200);
}

function shopForDay(key) {
  const portions = planPortions(key);
  const items = SLOTS.filter(s => !portions[s.key].eaten).flatMap(s => scaledIng(portions[s.key].meal.id, portions[s.key].factor));
  if (!items.length) return toast("Всички ястия за деня са изядени.");
  addToShop(items);
  toast(`Добавени продуктите за ${dayLabel(key, true)} 🛒`);
  if (tab === "shop") render();
}

// ---------- Меню ----------
let menuDay = null;
function renderMenu() {
  if (!weekDays().includes(menuDay)) menuDay = dateKey();
  const key = menuDay, isToday = key === dateKey();
  const portions = planPortions(key);
  $("#view").innerHTML = `
    <div class="row between" style="margin:4px 4px 8px">
      <h2 class="section" style="margin:0">Меню за ${dayLabel(key, true)}</h2>
      <button class="chip" id="catalog">📖 Всички рецепти</button>
    </div>
    ${dayChips(key, "data-day")}
    <p class="muted small" style="margin:2px 4px 10px">Докосни ястие за рецепта, продукти и снимка.${isToday ? " Порциите се нагласят спрямо изядените калории за деня." : " Планирай напред и си купи продуктите от предния ден."}</p>
    ${SLOTS.map(s => {
      const x = portions[s.key], m = x.meal, k = round(m.kcal * x.factor);
      const grams = Math.round((RECIPES[m.id]?.g || 0) * x.factor / 10) * 10;
      return `<div class="meal-card ${x.eaten ? "done" : ""}">
        <button class="open" data-open="${s.key}" aria-label="Рецепта: ${esc(m.name)}">
          ${photoBox(m.id)}
          <div class="body">
            <div class="slot">${s.name}${x.eaten ? " · изядено ✓" : ""}</div>
            <div class="name">${esc(m.name)}</div>
            <div class="muted small">${k} kcal · ${x.eaten ? "изяде" : "порция"} ~${grams} г${x.factor !== 1 && !x.eaten ? ` <span class="badge">×${x.factor}</span>` : ""}</div>
            ${x.tight && isToday ? `<div class="muted small">⚠️ Лимитът за днес почти е изчерпан. Избери нещо леко.</div>` : ""}
          </div>
        </button>
        ${x.eaten ? "" : `<div class="actions">
          ${isToday ? `<button data-eat="${s.key}">✓ Изядох го</button>` : ""}
          <button class="secondary" data-swap="${s.key}">↻ Друго</button>
          <button class="ghost" data-never="${s.key}" title="Не ми харесва">🚫</button></div>`}
      </div>`;
    }).join("")}
    <button class="secondary full" id="shopAll">🛒 Продуктите за ${dayLabel(key, true)} → в списъка за пазар</button>
    <p class="muted small" style="text-align:center">🚫 = „не ми харесва“: ястието няма да се предлага повече.</p>
    ${DISCLAIMER}`;
  loadPhotos($("#view"));

  const plan = getPlan(key);
  const eat = s => {
    const x = planPortions(key)[s], m = x.meal;
    askEaten(m, x.factor, (grams, f) => {
      addEntry(key, mealEntry(m, grams, f, { slot: s, planSlot: s }));
      plan[s].eaten = true;
      plan[s].factor = f;
      save(); render();
    });
  };
  $("#catalog").onclick = () => openCatalog();
  document.querySelectorAll("[data-day]").forEach(b => b.onclick = () => { menuDay = b.dataset.day; render(); });
  document.querySelectorAll("[data-open]").forEach(b => b.onclick = () => {
    const s = b.dataset.open, x = portions[s];
    openMeal(x.meal.id, x.factor, x.eaten || !isToday ? null : () => eat(s));
  });
  document.querySelectorAll("[data-swap]").forEach(b => b.onclick = () => { nextMeal(key, b.dataset.swap); save(); render(); });
  document.querySelectorAll("[data-never]").forEach(b => b.onclick = () => {
    const s = b.dataset.never, p = profile();
    p.disliked = [...(p.disliked || []), plan[s].id];
    nextMeal(key, s);
    save(); render();
  });
  document.querySelectorAll("[data-eat]").forEach(b => b.onclick = () => eat(b.dataset.eat));
  $("#shopAll").onclick = () => shopForDay(key);
}

// ---------- Каталог с всички рецепти ----------
function openCatalog(slot = "lunch", query = "") {
  const dlg = $("#dialog");
  dlg.innerHTML = `<div class="sheet-body">
    <div class="row between"><h2>Всички рецепти</h2><button class="ghost" id="close" aria-label="Затвори">✕</button></div>
    <div class="seg" id="cseg">${SLOTS.map(s => `<button data-cslot="${s.key}">${s.name}</button>`).join("")}</div>
    <input id="cq" type="search" placeholder="Търси ястие: пиле, леща, риба…" style="margin-top:10px" autocomplete="off" value="${esc(query)}">
    <div id="cat" class="cat"></div></div>`;
  const draw = () => {
    dlg.querySelectorAll("[data-cslot]").forEach(b => b.classList.toggle("on", !query && b.dataset.cslot === slot));
    const q = query.trim().toLowerCase();
    const p = profile();
    const list = q ? SLOTS.flatMap(s => allowedMeals(s.key, p)).filter(m => m.name.toLowerCase().includes(q)) : allowedMeals(slot, p);
    $("#cat").innerHTML = list.map(m => `<button class="cat-row" data-cid="${m.id}">${photoBox(m.id, "sm")}
        <span class="grow"><span class="name">${esc(m.name)}</span><span class="muted small">${slotName(slotOf(m.id))} · ${m.kcal} kcal · ~${RECIPES[m.id]?.g || ""} г</span></span></button>`).join("")
      || `<p class="muted">Няма такова ястие.</p>`;
    loadPhotos($("#cat"));
    $("#cat").querySelectorAll("[data-cid]").forEach(b => b.onclick = () =>
      openMeal(b.dataset.cid, 1, null, { back: () => openCatalog(slot, query) }));
  };
  dlg.querySelectorAll("[data-cslot]").forEach(b => b.onclick = () => { slot = b.dataset.cslot; query = ""; $("#cq").value = ""; draw(); });
  $("#cq").oninput = e => { query = e.target.value; draw(); };
  $("#close").onclick = () => dlg.close();
  draw();
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
}

// ---------- Страница на ястие ----------
function openMeal(id, factor = 1, onEat = null, opts = {}) {
  const m = mealById(id), r = RECIPES[id] || { ing: [], steps: [], g: 0 };
  const dlg = $("#dialog");
  let servings = 1;
  const q = encodeURIComponent("рецепта " + m.name.replace(/\(.*?\)/g, ""));
  const draw = () => {
    const k = factor * servings;
    dlg.innerHTML = `
      <div class="sheet">
        <div class="hero">${photoBox(id, "big")}${opts.back ? `<button class="close back" id="back" aria-label="Назад">←</button>` : ""}<button class="close" id="close" aria-label="Затвори">✕</button></div>
        <div class="sheet-body">
          <h2>${esc(m.name)}</h2>
          <div class="facts">
            <div><b>${round(m.kcal * factor)}</b><span>kcal</span></div>
            <div><b>~${Math.round(r.g * factor / 10) * 10} г</b><span>порция</span></div>
            <div><b>${round(m.p * factor)} г</b><span>протеин</span></div>
            <div><b>${round(m.c * factor)}/${round(m.f * factor)}</b><span>въгл./мазн.</span></div>
          </div>
          ${factor !== 1 ? `<p class="muted small">Порцията е ×${factor} спрямо рецептата, за да пасне на дневния ти лимит.</p>` : ""}
          <div class="row between" style="margin-top:14px">
            <h3 style="margin:0">Продукти</h3>
            <div class="stepper"><button id="minus" aria-label="По-малко порции">−</button><span>${servings} ${servings === 1 ? "порция" : "порции"}</span><button id="plus" aria-label="Повече порции">+</button></div>
          </div>
          <ul class="ing">${scaledIng(id, k).map(i => `<li><span>${esc(i.name)}</span><b>${fmtQty(i.qty, i.unit)}</b></li>`).join("")}</ul>
          <button class="secondary full" id="toShop">🛒 Добави продуктите в списъка за пазар</button>
          <h3 style="margin-top:16px">📅 Сложи в менюто за</h3>
          ${dayChips(null, "data-planday")}
          <p class="muted small">Ястието ще стане ${slotName(slotOf(id)).toLowerCase()} за избрания ден.</p>
          <h3 style="margin-top:16px">Приготвяне</h3>
          <ol class="steps">${r.steps.map(s => `<li>${esc(s)}</li>`).join("")}</ol>
          ${onEat ? `<button class="full" id="eatIt" style="margin-top:6px">✓ Изядох го</button>` : ""}
          <div class="row" style="margin-top:10px">
            <a class="btn link grow" href="https://www.google.com/search?q=${q}" target="_blank" rel="noopener">🔎 Още рецепти</a>
            <a class="btn link grow" href="https://www.youtube.com/results?search_query=${q}" target="_blank" rel="noopener">▶️ Видео</a>
          </div>
          <p class="muted small" style="margin-top:10px">Снимката е от Wikipedia и е само за ориентир. Калориите са приблизителни.</p>
        </div>
      </div>`;
    loadPhotos(dlg);
    $("#close").onclick = () => dlg.close();
    $("#minus").onclick = () => { if (servings > 1) { servings--; draw(); } };
    $("#plus").onclick = () => { if (servings < 8) { servings++; draw(); } };
    $("#toShop").onclick = () => { addToShop(scaledIng(id, k)); toast("Добавено в списъка за пазар 🛒"); };
    if (onEat) $("#eatIt").onclick = () => onEat();
    if (opts.back) $("#back").onclick = opts.back;
    dlg.querySelectorAll("[data-planday]").forEach(b => b.onclick = () => {
      const day = b.dataset.planday, s = slotOf(id), pl = getPlan(day);
      if (pl[s].eaten) return toast(`${slotName(s)} за ${dayLabel(day, true)} вече е изядена.`);
      pl[s] = { id, eaten: false, seen: [id] };
      save();
      dlg.querySelectorAll("[data-planday]").forEach(x => x.classList.toggle("on", x === b));
      toast(`Добавено: ${slotName(s).toLowerCase()} за ${dayLabel(day, true)} 📅`);
      if (tab === "menu") { menuDay = day; render(); }
    });
  };
  draw();
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
}

// ---------- Колко грама изяде ----------
const mealBaseGrams = m => RECIPES[m.id]?.g || 300;
function mealEntry(m, grams, f, extra) {
  return { name: m.name, grams, mealId: m.id, factor: f, kcal: m.kcal * f, p: m.p * f, c: m.c * f, f: m.f * f, ...extra };
}
// Пита за изядените грамове. Предложението е препоръчаната порция.
function askEaten(m, factor, onSave) {
  const base = mealBaseGrams(m);
  askGrams(m.name, Math.round(base * factor / 10) * 10, m.kcal / base, grams => {
    onSave(grams, grams / base);
  }, base * factor);
}
function askGrams(title, grams, kcalPerGram, onSave, portion = grams) {
  const dlg = $("#dialog");
  const chips = [[0.5, "½ порция"], [0.75, "¾ порция"], [1, "Цялата"], [1.25, "1¼ порция"]];
  dlg.innerHTML = `<div class="sheet-body">
    <div class="row between"><h2>Колко изяде?</h2><button class="ghost" id="close" aria-label="Затвори">✕</button></div>
    <p class="muted small" style="margin-top:0">${esc(title)}</p>
    <label>Грамове на чинията ти</label>
    <div class="row"><input id="eg" type="number" inputmode="numeric" min="1" max="3000" value="${grams}"><span class="muted">г</span></div>
    <div class="seg" style="margin-top:8px">${chips.map(([k, n]) => `<button data-part="${k}">${n}</button>`).join("")}</div>
    <p class="muted small">Препоръчаната порция е ~${Math.round(portion / 10) * 10} г. Ако не мериш, избери приблизително: половин, три четвърти или цялата.</p>
    <div class="big" id="ekcal" style="text-align:center;margin:8px 0"></div>
    <button class="full" id="esave">✓ Запиши</button></div>`;
  const g = $("#eg");
  const upd = () => {
    $("#ekcal").innerHTML = `${round((+g.value || 0) * kcalPerGram)} <span class="muted" style="font-size:16px">kcal</span>`;
    dlg.querySelectorAll("[data-part]").forEach(b => b.classList.toggle("on", Math.abs(+g.value - Math.round(portion * b.dataset.part / 10) * 10) < 1));
  };
  dlg.querySelectorAll("[data-part]").forEach(b => b.onclick = () => { g.value = Math.round(portion * b.dataset.part / 10) * 10; upd(); });
  g.oninput = upd; upd();
  $("#close").onclick = () => dlg.close();
  $("#esave").onclick = () => {
    const v = Math.round(+g.value);
    if (!(v > 0 && v <= 3000)) return alert("Въведи грамове между 1 и 3000.");
    dlg.close();
    onSave(v);
  };
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
  g.focus(); g.select();
}

// ---------- Пазар ----------
function renderShop() {
  const list = shopList();
  const open = list.filter(x => !x.done), done = list.filter(x => x.done);
  const row = x => `<label class="shop-item ${x.done ? "done" : ""}"><input type="checkbox" data-tick="${x.id}" ${x.done ? "checked" : ""}>
      <span class="grow">${esc(x.name)}</span><b>${x.qty == null ? "" : fmtQty(/^бр/.test(x.unit) ? Math.ceil(x.qty - 0.01) : x.qty, x.unit)}</b>
      <button class="ghost" data-sdel="${x.id}" aria-label="Изтрий">✕</button></label>`;
  $("#view").innerHTML = `
    <div class="card">
      <h2>Списък за пазар</h2>
      <div class="row"><input id="newItem" placeholder="Добави продукт, напр. хляб" maxlength="60"><button id="addItem">+</button></div>
      <h3 style="margin:14px 0 6px">🍽️ Добави продуктите от менюто за:</h3>
      ${dayChips(null, "data-shopday")}
    </div>
    <div class="card">
      ${open.length ? open.map(row).join("") : `<p class="muted">Списъкът е празен. Отвори ястие от „Меню“ и натисни „Добави продуктите в списъка за пазар“.</p>`}
    </div>
    ${done.length ? `<div class="card"><div class="row between"><h3 style="margin:0">Купени (${done.length})</h3><button class="ghost" id="clearDone">Изчисти</button></div>${done.map(row).join("")}</div>` : ""}
    ${list.length ? `<button class="danger full" id="clearAll">Изтрий целия списък</button>` : ""}`;

  const add = () => {
    const v = $("#newItem").value.trim();
    if (!v) return;
    addToShop([{ name: v, qty: null, unit: null }]);
    render();
  };
  $("#addItem").onclick = add;
  $("#newItem").onkeydown = e => { if (e.key === "Enter") add(); };
  document.querySelectorAll("[data-shopday]").forEach(b => b.onclick = () => shopForDay(b.dataset.shopday));
  document.querySelectorAll("[data-tick]").forEach(c => c.onchange = () => {
    const it = list.find(x => x.id === c.dataset.tick);
    it.done = c.checked; save(); render();
  });
  document.querySelectorAll("[data-sdel]").forEach(b => b.onclick = e => {
    e.preventDefault();
    pdata().shop = list.filter(x => x.id !== b.dataset.sdel); save(); render();
  });
  if ($("#clearDone")) $("#clearDone").onclick = () => { pdata().shop = open; save(); render(); };
  if ($("#clearAll")) $("#clearAll").onclick = () => { if (confirm("Да изтрия ли целия списък?")) { pdata().shop = []; save(); render(); } };
}

function renderWeight() {
  const p = profile(), w = pdata().weights;
  const cur = currentWeight(p);
  const start = w.length ? w[0].kg : p.weight;
  const lost = Math.round((start - cur) * 10) / 10;
  const toGo = Math.round((cur - p.goal) * 10) / 10;
  $("#view").innerHTML = `
    <div class="card">
      <div class="row between">
        <div><div class="muted">Сега</div><div class="big">${cur} <span class="muted" style="font-size:16px">кг</span></div></div>
        <div style="text-align:right" class="small">
          <div>Цел: <b>${p.goal} кг</b></div>
          <div>${lost > 0 ? `Свалени: <b>${lost} кг</b>` : lost < 0 ? `Качени: <b>${-lost} кг</b>` : "&nbsp;"}</div>
          <div>${toGo > 0 ? `Остават: <b>${toGo} кг</b>` : "Целта е достигната 🎉"}</div>
        </div>
      </div>
      <div class="muted small">ИТМ: ${bmi(cur, p.height).toFixed(1)}</div>
    </div>
    <div class="card">
      <h2>Запиши тегло</h2>
      <div class="row"><input id="kg" type="number" inputmode="decimal" step="0.1" min="30" max="300" placeholder="кг" value="${cur}">
      <button id="saveKg">Запиши</button></div>
      <p class="muted small">Най-точно е сутрин, на гладно, веднъж седмично или всеки ден по едно и също време.</p>
    </div>
    <div class="card"><h2>Напредък</h2>${weightChart(w, p.goal)}</div>
    ${w.length ? `<div class="card"><h2>История</h2>${[...w].reverse().map(e =>
      `<div class="item"><div class="grow">${prettyDate(e.date)}</div><span class="kcal">${e.kg} кг</span>
       <button class="ghost" data-wdel="${e.date}" aria-label="Изтрий">✕</button></div>`).join("")}</div>` : ""}
    ${DISCLAIMER}`;

  $("#saveKg").onclick = () => {
    const kg = parseFloat($("#kg").value.replace(",", "."));
    if (!(kg >= 30 && kg <= 300)) return alert("Въведи тегло между 30 и 300 кг.");
    const key = dateKey();
    const list = pdata().weights.filter(e => e.date !== key);
    list.push({ date: key, kg: Math.round(kg * 10) / 10 });
    list.sort((a, b) => a.date.localeCompare(b.date));
    pdata().weights = list;
    save(); render();
  };
  document.querySelectorAll("[data-wdel]").forEach(b => b.onclick = () => {
    pdata().weights = pdata().weights.filter(e => e.date !== b.dataset.wdel);
    save(); render();
  });
}

function weightChart(w, goal) {
  if (w.length < 2) return `<p class="muted">Запиши теглото си поне два пъти, за да видиш графика.</p>`;
  const W = 320, H = 170, padL = 34, padB = 22, padT = 10;
  const kgs = w.map(e => e.kg).concat(goal);
  const min = Math.floor(Math.min(...kgs) - 1), max = Math.ceil(Math.max(...kgs) + 1);
  const t0 = new Date(w[0].date).getTime(), t1 = new Date(w[w.length - 1].date).getTime();
  const x = d => padL + (t1 === t0 ? 0.5 : (new Date(d).getTime() - t0) / (t1 - t0)) * (W - padL - 8);
  const y = kg => padT + (max - kg) / (max - min) * (H - padT - padB);
  const pts = w.map(e => `${x(e.date).toFixed(1)},${y(e.kg).toFixed(1)}`).join(" ");
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Графика на теглото">
    <line x1="${padL}" x2="${W}" y1="${y(goal)}" y2="${y(goal)}" stroke="var(--accent)" stroke-dasharray="4 4"/>
    <text x="${W - 2}" y="${y(goal) - 4}" text-anchor="end">цел ${goal}</text>
    <text x="2" y="${y(max) + 10}">${max}</text><text x="2" y="${y(min)}">${min}</text>
    <polyline points="${pts}" fill="none" stroke="var(--text)" stroke-width="2" stroke-linejoin="round"/>
    ${w.map(e => `<circle cx="${x(e.date)}" cy="${y(e.kg)}" r="3.5" fill="var(--text)"/>`).join("")}
    <text x="${padL}" y="${H - 4}">${prettyDate(w[0].date)}</text>
    <text x="${W - 2}" y="${H - 4}" text-anchor="end">${prettyDate(w[w.length - 1].date)}</text>
  </svg>`;
}

function renderProfile() {
  const p = profile(), t = calcTarget(p);
  $("#view").innerHTML = `
    <div class="card">
      <h2>${esc(p.name)}</h2>
      <div class="small">
        <div>Базов метаболизъм: <b>${t.bmr} kcal</b></div>
        <div>Изразходваш на ден (приблизително): <b>${t.tdee} kcal</b></div>
        <div>Дневна цел: <b>${t.target} kcal</b></div>
      </div>
      <p class="muted small">При дефицит от около 500 kcal на ден се свалят средно около 0,5 кг седмично. Това е безопасно темпо.</p>
      <button class="secondary full" id="edit">Редактирай профила</button>
    </div>
    <div class="card">
      <h2>Профили на това устройство</h2>
      ${state.profiles.map(x => `<div class="item"><div class="grow">${esc(x.name)}${x.id === p.id ? ' <span class="badge">активен</span>' : ""}</div>
        ${x.id === p.id ? "" : `<button class="secondary" data-switch="${x.id}">Избери</button>`}</div>`).join("")}
      <button class="full" id="newProfile" style="margin-top:10px">+ Нов профил</button>
    </div>
    <div class="card" id="aiCard">
      <h2>📷 Снимка на чинията (AI)</h2>
      <p class="muted small">Снимаш храната и AI-ят на OpenAI преценява какво е, колко грама и колко калории. Нужен е твой API ключ от platform.openai.com. Всяка снимка струва малко от кредита ти там.</p>
      ${aiSettings().key ? `<p class="small">✅ Има записан ключ: <b>…${esc(aiSettings().key.slice(-4))}</b></p>` : ""}
      <label>API ключ</label>
      <input id="aiKey" type="password" autocomplete="off" placeholder="${aiSettings().key ? "Въведи нов, за да смениш" : "sk-…"}">
      <label>Модел</label>
      <input id="aiModel" list="aiModels" value="${esc(aiSettings().model || AI_MODELS[0])}" autocomplete="off">
      <datalist id="aiModels">${AI_MODELS.map(m => `<option value="${m}">`).join("")}</datalist>
      <div class="row" style="margin-top:10px">
        <button class="grow" id="aiSaveKey">Запази</button>
        ${aiSettings().key ? `<button class="danger" id="aiDel">Изтрий ключа</button>` : ""}
      </div>
      <p class="muted small">🔒 Ключът се пази само на този телефон и не влиза в резервното копие. Снимките се изпращат към OpenAI за анализ. Съвет: в OpenAI → Billing → Usage limits задай месечен лимит, за да не похарчиш повече от планираното.</p>
    </div>
    <div class="card">
      <h2>Тема</h2>
      <div class="seg theme">${[["light", "☀️ Светла"], ["dark", "🌙 Тъмна"], ["auto", "📱 Като телефона"]].map(([v, n]) =>
        `<button data-settheme="${v}" class="${(state.theme || "auto") === v ? "on" : ""}">${n}</button>`).join("")}</div>
      <p class="muted small">Важи за всички профили на това устройство.</p>
    </div>
    <div class="card">
      <h2>Резервно копие</h2>
      <p class="muted small">Данните се пазят само на този телефон. Свали копие от време на време, за да не ги загубиш при смяна на телефона.</p>
      <div class="row"><button class="secondary grow" id="export">Свали копие</button>
      <label class="btn secondary grow" style="margin:0;text-align:center;color:var(--accent);background:var(--accent-soft)">Възстанови<input type="file" id="import" accept="application/json" hidden></label></div>
    </div>
    <div class="card">
      <button class="danger full" id="delete">Изтрий профила „${esc(p.name)}“</button>
    </div>
    ${DISCLAIMER}`;

  $("#edit").onclick = () => renderProfileForm(p);
  $("#aiSaveKey").onclick = () => {
    const cur = aiSettings(), k = $("#aiKey").value.trim(), model = $("#aiModel").value.trim() || AI_MODELS[0];
    if (!k && !cur.key) return alert("Постави API ключа от OpenAI.");
    if (k && !/^sk-[\w-]{20,}$/.test(k)) return alert("Това не прилича на OpenAI ключ. Той започва със „sk-“.");
    saveAi({ key: k || cur.key, model });
    toast("Запазено ✓ Проверявам ключа…"); render();
    availableModels(k || cur.key).then(list => {
      if (!list.length) return alert("Ключът работи, но не виждам модел, който разпознава снимки. Пиши ми.");
      if (!list.includes(model)) { saveAi({ ...aiSettings(), model: list[0] }); render(); }
      toast(`Ключът работи ✓ Модел: ${aiSettings().model}`);
    }).catch(e => alert(e.message));
  };
  if ($("#aiDel")) $("#aiDel").onclick = () => {
    if (confirm("Да изтрия ли ключа от този телефон?")) { localStorage.removeItem(AI_KEY); render(); }
  };
  document.querySelectorAll("[data-settheme]").forEach(b => b.onclick = () => {
    state.theme = b.dataset.settheme; save(); applyTheme(); render();
  });
  $("#newProfile").onclick = () => renderProfileForm(null);
  document.querySelectorAll("[data-switch]").forEach(b => b.onclick = () => { state.activeId = b.dataset.switch; save(); tab = "today"; render(); });
  $("#export").onclick = () => {
    const blob = new Blob([JSON.stringify(state, null, 1)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `slim-plan-${dateKey()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  $("#import").onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const s = JSON.parse(await file.text());
      if (!Array.isArray(s.profiles)) throw new Error();
      if (!confirm("Това ще замени всички данни на това устройство с данните от копието. Продължаваш ли?")) return;
      state = s; save(); tab = "today"; render();
    } catch { alert("Файлът не е валидно копие на Слим План."); }
  };
  $("#delete").onclick = () => {
    if (!confirm(`Да изтрия ли профила „${p.name}“ и всичките му записи? Това не може да се върне.`)) return;
    state.profiles = state.profiles.filter(x => x.id !== p.id);
    delete state.data[p.id];
    state.activeId = state.profiles[0]?.id || null;
    save(); tab = "today"; render();
  };
}

function renderProfileForm(p) {
  const v = p || { name: "", sex: "f", age: "", height: "", weight: "", goal: "", activity: 1.375, diet: {} };
  $("#tabs").hidden = true;
  $("#view").innerHTML = `
    <div class="card">
      <h2>${p ? "Редактирай профила" : state.profiles.length ? "Нов профил" : "Добре дошъл! 👋"}</h2>
      ${p ? "" : `<p class="muted small">Попълни няколко неща за себе си и ще изчислим колко калории да приемаш на ден, за да отслабваш постепенно и безопасно.</p>`}
      <form id="pf">
        <label>Име</label><input name="name" required maxlength="30" value="${esc(v.name)}" placeholder="напр. Мама">
        <div class="grid2">
          <div><label>Пол</label><select name="sex"><option value="f" ${v.sex === "f" ? "selected" : ""}>Жена</option><option value="m" ${v.sex === "m" ? "selected" : ""}>Мъж</option></select></div>
          <div><label>Възраст</label><input name="age" type="number" inputmode="numeric" min="14" max="100" required value="${v.age}"></div>
          <div><label>Ръст (см)</label><input name="height" type="number" inputmode="numeric" min="120" max="230" required value="${v.height}"></div>
          <div><label>Тегло (кг)</label><input name="weight" type="number" inputmode="decimal" step="0.1" min="30" max="300" required value="${p ? currentWeight(p) : ""}"></div>
        </div>
        <label>Целево тегло (кг)</label><input name="goal" type="number" inputmode="decimal" step="0.1" min="30" max="300" required value="${v.goal}">
        <label>Колко се движиш</label>
        <select name="activity">${ACTIVITY.map(a => `<option value="${a.v}" ${a.v == v.activity ? "selected" : ""}>${a.name}</option>`).join("")}</select>
        <label>Хранене</label>
        <label class="check"><input type="checkbox" name="veg" ${v.diet.veg ? "checked" : ""}>Вегетарианско</label>
        <label class="check"><input type="checkbox" name="noFish" ${v.diet.noFish ? "checked" : ""}>Без риба</label>
        <label class="check"><input type="checkbox" name="glutenFree" ${v.diet.glutenFree ? "checked" : ""}>Без глутен</label>
        <p id="goalWarn" class="notice" hidden></p>
        <div class="row" style="margin-top:12px">
          ${state.profiles.length ? `<button type="button" class="secondary grow" id="cancel">Отказ</button>` : ""}
          <button class="grow">Запази</button>
        </div>
      </form>
    </div>
    ${DISCLAIMER}`;

  if ($("#cancel")) $("#cancel").onclick = () => render();
  $("#pf").onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const num = k => parseFloat(String(f.get(k)).replace(",", "."));
    const data = {
      name: f.get("name").trim(), sex: f.get("sex"), age: num("age"), height: num("height"),
      weight: num("weight"), goal: num("goal"), activity: num("activity"),
      diet: { veg: !!f.get("veg"), noFish: !!f.get("noFish"), glutenFree: !!f.get("glutenFree") },
    };
    // Не позволяваме цел под нормалното тегло (ИТМ 18,5).
    const minGoal = Math.ceil(18.5 * (data.height / 100) ** 2);
    if (data.goal < minGoal) {
      const w = $("#goalWarn");
      w.hidden = false;
      w.textContent = `При ръст ${data.height} см здравословното тегло е поне ${minGoal} кг. Избери цел от ${minGoal} кг нагоре.`;
      return;
    }
    if (p) {
      const changedDiet = JSON.stringify(p.diet) !== JSON.stringify(data.diet);
      Object.assign(p, data);
      const today = dateKey(), w = pdata().weights;
      const last = w[w.length - 1];
      if (!last || last.kg !== data.weight) {
        pdata().weights = w.filter(e => e.date !== today).concat({ date: today, kg: data.weight });
      }
      if (changedDiet) delete pdata().plans[today]; // новото меню ще спазва новите предпочитания
    } else {
      const np = { id: uid(), disliked: [], ...data };
      state.profiles.push(np);
      state.activeId = np.id;
      pdata().weights = [{ date: dateKey(), kg: data.weight }];
    }
    save(); tab = "today"; render();
  };
}

// ---------- Добавяне на храна ----------
function openAddFood(key) {
  const dlg = $("#dialog");
  const hour = new Date().getHours();
  let slot = hour < 11 ? "breakfast" : hour < 15 ? "lunch" : hour < 18 ? "snack" : "dinner";
  dlg.innerHTML = `<div class="sheet-body">
    <div class="row between"><h2>Добави храна</h2><button class="ghost" id="close">✕</button></div>
    <div class="seg" id="seg">${SLOTS.map(s => `<button data-slot="${s.key}">${s.name}</button>`).join("")}</div>
    <button class="secondary full" id="photoBtn" style="margin-top:10px">📷 Снимай чинията (AI)</button>
    <input type="file" id="photoIn" accept="image/*" capture="environment" hidden>
    <input id="q" type="search" placeholder="Търси: банан, пилешко, хляб…" style="margin-top:10px" autocomplete="off">
    <div class="results" id="res"></div>
    <details style="margin-top:10px"><summary class="muted">Въведи ръчно (име и калории)</summary>
      <div class="grid2"><div><label>Име</label><input id="mName"></div><div><label>Калории</label><input id="mKcal" type="number" inputmode="numeric" min="1" max="5000"></div></div>
      <button class="full" id="mAdd" style="margin-top:10px">Добави</button>
    </details></div>`;
  const setSlot = s => { slot = s; dlg.querySelectorAll("[data-slot]").forEach(b => b.classList.toggle("on", b.dataset.slot === s)); };
  setSlot(slot);
  dlg.querySelectorAll("[data-slot]").forEach(b => b.onclick = () => setSlot(b.dataset.slot));

  let webTimer = null, webSeq = 0, webFound = [];
  const list = q => {
    const s = q.trim().toLowerCase();
    const found = FOODS.filter(f => !s || f.name.toLowerCase().includes(s));
    // Готовите ястия от приложението също могат да се добавят (калории за 1 порция).
    const meals = s.length >= 2 ? Object.values(MEALS).flat().filter(m => m.name.toLowerCase().includes(s)).slice(0, 8) : [];
    $("#res").innerHTML = `
      ${found.map(f => `<button data-food="${FOODS.indexOf(f)}"><span>${esc(f.name)}</span><span class="muted">${f.kcal} kcal/100 г</span></button>`).join("")}
      ${meals.length ? `<div class="res-head">Ястия от приложението (1 порция)</div>` + meals.map(m =>
        `<button data-meal="${m.id}"><span>${esc(m.name)}</span><span class="muted">${m.kcal} kcal</span></button>`).join("") : ""}
      <div id="web">${s.length >= 3 ? `<div class="res-head">🌐 От интернет</div><p class="muted small">Търся…</p>`
        : !found.length ? `<p class="muted">Напиши поне 3 букви, за да търся и в интернет.</p>` : ""}</div>`;
    $("#res").querySelectorAll("[data-food]").forEach(b => b.onclick = () => askAmount(FOODS[b.dataset.food]));
    $("#res").querySelectorAll("[data-meal]").forEach(b => b.onclick = () => {
      const m = mealById(b.dataset.meal);
      askEaten(m, 1, (grams, f) => { addEntry(key, mealEntry(m, grams, f, { slot })); render(); });
    });
    clearTimeout(webTimer);
    if (s.length < 3) return;
    const seq = ++webSeq;
    webTimer = setTimeout(() => searchFoodOnline(s).then(items => {
      if (seq !== webSeq || !$("#web")) return;
      webFound = items;
      $("#web").innerHTML = `<div class="res-head">🌐 От интернет (Open Food Facts)</div>` + (items.length
        ? items.map((f, i) => `<button data-web="${i}"><span>${esc(f.name)}${f.brand ? ` <span class="muted small">${esc(f.brand)}</span>` : ""}</span><span class="muted">${round(f.kcal)} kcal/100 г</span></button>`).join("")
        : `<p class="muted small">Нищо не намерих. Опитай с друга дума или въведи калориите ръчно отдолу.</p>`);
      $("#web").querySelectorAll("[data-web]").forEach(b => b.onclick = () => askAmount(webFound[b.dataset.web]));
    }).catch(() => {
      if (seq !== webSeq || !$("#web")) return;
      $("#web").innerHTML = `<div class="res-head">🌐 От интернет</div><p class="muted small">Няма връзка с интернет или услугата не отговаря. Опитай пак след малко.</p>`;
    }), 800);
  };
  const askAmount = f => {
    $("#res").innerHTML = `
      <button class="ghost" id="backList">← Назад към търсенето</button>
      <h3>${esc(f.name)}${f.brand ? ` <span class="muted small">${esc(f.brand)}</span>` : ""}</h3>
      <label>Количество (г)${f.unitName ? ` · 1 ${f.unitName} ≈ ${f.unit} г` : ""}</label>
      <input id="grams" type="number" inputmode="numeric" min="1" max="3000" value="${f.unit}">
      <p id="calc" class="muted"></p>
      <button class="full" id="ok">Добави</button>`;
    const g = $("#grams"), upd = () => { $("#calc").textContent = `${round(f.kcal * (+g.value || 0) / 100)} kcal`; };
    g.oninput = upd; upd(); g.focus(); g.select();
    $("#backList").onclick = () => list($("#q").value);
    $("#ok").onclick = () => {
      const grams = +g.value;
      if (!(grams > 0)) return;
      const k = grams / 100;
      addEntry(key, { name: f.name + (f.brand ? ` (${f.brand})` : ""), grams, slot, kcal: f.kcal * k, p: f.p * k, c: f.c * k, f: f.f * k });
      dlg.close(); render();
    };
  };
  $("#q").oninput = e => list(e.target.value);
  $("#close").onclick = () => dlg.close();
  $("#mAdd").onclick = () => {
    const name = $("#mName").value.trim() || "Храна", kcal = +$("#mKcal").value;
    if (!(kcal > 0)) return alert("Въведи калориите.");
    addEntry(key, { name, slot, kcal, p: 0, c: 0, f: 0 });
    dlg.close(); render();
  };
  $("#photoBtn").onclick = () => {
    if (!aiSettings().key) {
      if (confirm("За разпознаване по снимка трябва OpenAI ключ. Да отворя ли настройката в Профил?")) {
        dlg.close(); tab = "profile"; render();
        setTimeout(() => $("#aiCard")?.scrollIntoView({ block: "center" }), 50);
      }
      return;
    }
    $("#photoIn").click();
  };
  $("#photoIn").onchange = async e => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    let dataUrl;
    try { dataUrl = await resizeImage(file); } catch (err) { return alert(err.message); }
    showPlateResult($("#res"), dataUrl, chosen => {
      chosen.forEach(v => addEntry(key, { name: "📷 " + v.name, grams: v.grams, slot, kcal: v.kcal, p: v.p, c: v.c, f: v.f }));
      dlg.close(); render();
      toast("Записано в дневника ✓");
    });
  };
  list("");
  dlg.showModal();
}

// ---------- Разпознаване на храна по снимка (OpenAI, с ключ на потребителя) ----------
// Ключът се пази само на това устройство, отделно от данните, и не влиза в резервното копие.
const AI_KEY = "slimplan.ai";
const AI_MODELS = ["gpt-5-mini", "gpt-5", "gpt-4.1-mini", "gpt-4o-mini"];
function aiSettings() { try { return JSON.parse(localStorage.getItem(AI_KEY)) || {}; } catch (e) { return {}; } }
function saveAi(v) { localStorage.setItem(AI_KEY, JSON.stringify(v)); }

const AI_PROMPT = `Ти си асистент по хранене. На снимката има храна, която човек ще изяде.
Разпознай всяка отделна храна в чинията, прецени теглото ѝ в грамове и хранителните стойности за това тегло.
Отчети вероятното олио или сосове. Отговори САМО с JSON в този вид:
{"items":[{"name":"име на български","grams":число,"kcal":число,"protein":грамове,"carbs":грамове,"fat":грамове}],
"note":"кратка бележка на български какво е несигурно (например скрито олио или размер на порцията)"}
Ако на снимката няма храна, върни празен списък items и обясни в note.`;

function resizeImage(file, max = 1024) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Снимката не може да се отвори.")); };
    img.src = url;
  });
}

function aiErrorText(status, err = {}, model) {
  if (status === 401) return "Ключът не е валиден. Провери го в Профил → Снимка на чинията.";
  if (err.code === "insufficient_quota") return "Няма кредит в OpenAI акаунта. Зареди от platform.openai.com → Billing.";
  if (status === 429) return "Твърде много заявки. Опитай пак след минута.";
  if (err.code === "model_not_found" || status === 404) return `Не намерих достъпен модел за твоя ключ (последно пробван: „${model}“). Отговор от OpenAI: ${err.message || status}`;
  return "Грешка от OpenAI: " + (err.message || status);
}
const isModelError = e => e && (e.status === 404 || e.code === "model_not_found");

// Оценка на модел: предпочитаме евтините „mini“ модели от най-новото поколение, които виждат снимки.
function rankModel(id) {
  if (/(audio|realtime|search|transcribe|tts|image|codex|instruct|oss|latest|preview|nano|pro|turbo)/.test(id)) return -1;
  const m = id.match(/^gpt-(\d+(?:\.\d+)?)(o)?(-mini)?$/);
  if (!m) return -1;
  const ver = parseFloat(m[1]);
  if (ver < 4) return -1;
  return (m[3] ? 100 : 0) + ver * 10;
}
// Пита OpenAI кои модели са достъпни за ключа и ги подрежда по предпочитание.
async function availableModels(key) {
  const r = await fetch("https://api.openai.com/v1/models", { headers: { Authorization: "Bearer " + key } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(aiErrorText(r.status, j.error, "")); e.status = r.status; throw e; }
  return (j.data || []).map(x => x.id).filter(id => rankModel(id) >= 0).sort((a, b) => rankModel(b) - rankModel(a));
}

async function analyzePlate(dataUrl) {
  const tried = [];
  let model = aiSettings().model || AI_MODELS[0];
  for (let attempt = 0; attempt < 4; attempt++) {
    tried.push(model);
    try {
      return await analyzeWith(model, dataUrl);
    } catch (e) {
      if (!isModelError(e.api)) throw e;
      // Моделът не е достъпен: намираме друг от списъка с моделите на ключа и го запомняме.
      const next = (await availableModels(aiSettings().key).catch(() => [])).find(m => !tried.includes(m));
      if (!next) throw e;
      model = next;
      saveAi({ ...aiSettings(), model });
    }
  }
  throw new Error("Нито един модел не проработи. Пиши ми какво пише в съобщението.");
}

async function analyzeWith(model, dataUrl) {
  const { key } = aiSettings();
  let r;
  try {
    r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      body: JSON.stringify({
        model,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: AI_PROMPT },
          { role: "user", content: [{ type: "text", text: "Колко калории е това?" }, { type: "image_url", image_url: { url: dataUrl } }] },
        ],
      }),
    });
  } catch (e) { throw new Error("Няма връзка с интернет."); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(aiErrorText(r.status, j.error, model));
    e.api = { status: r.status, code: j.error?.code };
    throw e;
  }
  let data;
  try { data = JSON.parse(j.choices[0].message.content); } catch (e) { throw new Error("Отговорът не можа да се прочете. Опитай пак."); }
  const num = v => Math.max(0, +v || 0);
  const items = (Array.isArray(data.items) ? data.items : []).map(x => ({
    name: String(x.name || "Храна").slice(0, 60), grams: Math.round(num(x.grams)),
    kcal: num(x.kcal), p: num(x.protein), c: num(x.carbs), f: num(x.fat),
  })).filter(x => x.grams > 0 && x.kcal >= 0);
  return { items, note: String(data.note || "").slice(0, 300) };
}

// Показва снимката и разпознатите храни. Грамовете могат да се поправят преди записване.
function showPlateResult(box, dataUrl, onSave) {
  box.innerHTML = `<img class="plate" src="${dataUrl}" alt="Снимка на чинията"><p class="muted" id="aiStatus">🔎 Разпознавам храната…</p>`;
  analyzePlate(dataUrl).then(({ items, note }) => {
    if (!items.length) {
      $("#aiStatus").textContent = note || "Не открих храна на снимката. Опитай с по-ясна снимка отгоре.";
      return;
    }
    $("#aiStatus").remove();
    box.insertAdjacentHTML("beforeend", `
      <div class="ai-list">${items.map((x, i) => `
        <div class="ai-item">
          <input type="checkbox" data-ai-on="${i}" checked aria-label="Включи">
          <input class="ai-name" data-ai-name="${i}" value="${esc(x.name)}" maxlength="60">
          <input class="ai-g" type="number" inputmode="numeric" min="1" max="3000" data-ai-g="${i}" value="${x.grams}"><span class="muted small">г</span>
          <b class="ai-k" data-ai-k="${i}"></b>
        </div>`).join("")}</div>
      <div class="row between" style="margin-top:8px"><b>Общо</b><span class="big" id="aiTotal" style="font-size:26px"></span></div>
      ${note ? `<p class="muted small">ℹ️ ${esc(note)}</p>` : ""}
      <p class="muted small">Оценката по снимка е приблизителна (обикновено ±20–30%). Поправи грамовете, ако знаеш по-точно.</p>
      <button class="full" id="aiSave">✓ Запиши в дневника</button>`);
    const cur = i => {
      const x = items[i], g = +box.querySelector(`[data-ai-g="${i}"]`).value || 0, k = x.grams ? g / x.grams : 0;
      return { name: box.querySelector(`[data-ai-name="${i}"]`).value.trim() || x.name, grams: g,
        kcal: x.kcal * k, p: x.p * k, c: x.c * k, f: x.f * k, on: box.querySelector(`[data-ai-on="${i}"]`).checked };
    };
    const upd = () => {
      let t = 0;
      items.forEach((_, i) => { const v = cur(i); box.querySelector(`[data-ai-k="${i}"]`).textContent = round(v.kcal) + " kcal"; if (v.on) t += v.kcal; });
      $("#aiTotal").textContent = round(t) + " kcal";
    };
    box.querySelectorAll("input").forEach(el => el.addEventListener("input", upd));
    box.querySelectorAll("[type=checkbox]").forEach(el => el.addEventListener("change", upd));
    upd();
    $("#aiSave").onclick = () => {
      const chosen = items.map((_, i) => cur(i)).filter(v => v.on && v.grams > 0);
      if (!chosen.length) return alert("Отметни поне една храна.");
      onSave(chosen);
    };
  }).catch(e => {
    $("#aiStatus").innerHTML = `⚠️ ${esc(e.message)}`;
  });
}

// ---------- Търсене на храни в интернет (Open Food Facts: безплатно, без ключ) ----------
const webCache = {};
function searchFoodOnline(q) {
  if (webCache[q]) return Promise.resolve(webCache[q]);
  const url = "https://world.openfoodfacts.org/cgi/search.pl?action=process&json=1&search_simple=1&page_size=24" +
    "&fields=product_name,product_name_bg,generic_name,brands,nutriments&search_terms=" + encodeURIComponent(q);
  return fetch(url).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(j => {
    const seen = new Set();
    const out = (j.products || []).map(p => {
      const n = p.nutriments || {};
      const kcal = +(n["energy-kcal_100g"] ?? (n.energy_100g ? n.energy_100g / 4.184 : 0));
      return {
        name: String(p.product_name_bg || p.product_name || p.generic_name || "").trim().slice(0, 70),
        brand: String(p.brands || "").split(",")[0].trim().slice(0, 30),
        kcal, p: +n.proteins_100g || 0, c: +n.carbohydrates_100g || 0, f: +n.fat_100g || 0, unit: 100,
      };
    }).filter(x => {
      const id = (x.name + "|" + x.brand).toLowerCase();
      if (!x.name || !(x.kcal > 0 && x.kcal < 950) || seen.has(id)) return false;
      seen.add(id);
      return true;
    }).slice(0, 15);
    return (webCache[q] = out);
  });
}

// ---------- Старт ----------
document.querySelectorAll(".tabs button").forEach(b => b.onclick = () => { tab = b.dataset.tab; render(); });
$("#profileBtn").onclick = () => { tab = "profile"; render(); };
// Нов ден след полунощ, докато приложението е отворено
document.addEventListener("visibilitychange", () => { if (!document.hidden) render(); });

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});
}
applyTheme();
render();
