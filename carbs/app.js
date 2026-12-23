/* Carb Tracker: browser app. Everything is stored on this device; nothing is sent anywhere except food searches. */
(function () {
  'use strict';
  const C = window.CT;
  const KEY = 'carbtracker.v1';
  const FILE_NAME = 'carb-tracker-data.json';
  const USDA_BASE = 'https://api.nal.usda.gov/fdc/v1';
  const OFF_BASE = 'https://world.openfoodfacts.org/cgi/search.pl';
  const $ = s => document.querySelector(s);

  /* ---------- tiny DOM helper (text only, never innerHTML) ---------- */
  function h(tag, attrs) {
    const el = document.createElement(tag);
    if (attrs) for (const k of Object.keys(attrs)) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'min' || k === 'max') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (let i = 2; i < arguments.length; i++) {
      const c = arguments[i];
      if (c == null || c === false) continue;
      el.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  /* ---------- state ---------- */
  let storageOk = true;
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return C.sanitizeState(JSON.parse(raw));
    } catch (e) { /* fall through to empty */ }
    return C.emptyState();
  }
  let state = C.prune(load(), C.dayKey());
  let viewDay = C.dayKey();
  let followToday = true;
  const undoStack = [];
  let folderTimer = null;

  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); storageOk = true; } catch (e) { storageOk = false; }
    scheduleFolderWrite();
  }
  function touchMeta() { state.metaUpdated = Date.now(); }
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const today = () => C.dayKey();
  const fmtLong = k => new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(C.parseDayKey(k));
  const fmtShort = k => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(C.parseDayKey(k));
  const mealLabel = id => C.MEALS.find(m => m.id === id).label;
  const unitLabel = (u, a) => (u === 'cup' && a > 1 ? 'cups' : u);
  const amountText = (a, u) => C.formatAmount(a) + ' ' + unitLabel(u, a);

  /* ---------- toast ---------- */
  let toastTimer = null;
  function toast(msg, actionLabel, action, ms) {
    const t = $('#toast');
    t.replaceChildren(h('span', { text: msg }));
    if (actionLabel) t.append(h('button', { type: 'button', text: actionLabel, onclick: () => { hideToast(); action(); } }));
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, ms || (actionLabel ? 9000 : 3500));
  }
  function hideToast() { $('#toast').classList.remove('show'); }

  /* ---------- dialog ---------- */
  const dlg = $('#dlg');
  let searchAbort = null;
  function setDialog(title, body, focusEl) {
    const heading = h('h2', { id: 'dlg-title', tabindex: '-1', text: title });
    dlg.replaceChildren(
      h('div', { class: 'dlg-head' }, heading, h('button', { class: 'btn alt small', type: 'button', text: 'Close', onclick: closeDialog })),
      h('div', { class: 'dlg-body' }, body)
    );
    if (!dlg.open) dlg.showModal();
    (focusEl || heading).focus();
  }
  function closeDialog() { if (searchAbort) searchAbort.abort(); if (dlg.open) dlg.close(); }
  dlg.addEventListener('close', () => { if (searchAbort) searchAbort.abort(); });

  /* ---------- network: food lookups ---------- */
  async function fetchJson(url, signal) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15000);
    if (signal) signal.addEventListener('abort', () => ctl.abort());
    try {
      const res = await fetch(url, { signal: ctl.signal });
      if (!res.ok) { const e = new Error('HTTP ' + res.status); e.status = res.status; throw e; }
      return await res.json();
    } finally { clearTimeout(timer); }
  }
  const cache = { usda: new Map(), off: new Map(), detail: new Map() };
  let lastQuery = '';
  async function memo(map, key, fn) { if (map.has(key)) return map.get(key); const v = await fn(); map.set(key, v); return v; }
  const usdaKey = () => state.settings.usdaKey || 'DEMO_KEY';
  const usingDemo = () => !state.settings.usdaKey;
  function lookupError(err, who) {
    if (err && err.name === 'AbortError') return who + ' took too long to answer.';
    if (who === 'USDA' && err && err.status === 429) return usingDemo()
      ? 'USDA has paused the shared demo key for now because it has low limits. Wait a while, or add your own free key in Settings.'
      : 'USDA has paused your key for now. Wait a while and try again.';
    if (who === 'USDA' && err && (err.status === 403 || err.status === 401)) return 'USDA rejected the key. Check it in Settings.';
    if (who === 'Open Food Facts') return 'Open Food Facts did not answer. It may be busy or limiting requests, so try again in a minute.';
    return 'Could not reach ' + who + '. Check your connection.';
  }
  async function searchUSDA(q, signal) {
    const url = USDA_BASE + '/foods/search?api_key=' + encodeURIComponent(usdaKey()) + '&query=' + encodeURIComponent(q) +
      '&dataType=Foundation,SR%20Legacy,Branded&pageSize=25';
    const data = await fetchJson(url, signal);
    const rank = { 'Foundation': 0, 'SR Legacy': 1, 'Branded': 2 };
    const foods = (data.foods || []).filter(f => f && f.fdcId && f.description);
    foods.sort((a, b) => (rank[a.dataType] ?? 3) - (rank[b.dataType] ?? 3));
    let branded = 0;
    return foods.filter(f => (f.dataType === 'Branded' ? ++branded <= 5 : true)).slice(0, 15).map(f => ({
      kind: 'usda', fdcId: f.fdcId, name: f.description, brand: f.brandOwner || f.brandName || '',
      type: f.dataType || '', c100: C.carbsFromNutrients(f.foodNutrients),
    }));
  }
  async function searchOFF(q, signal) {
    const url = OFF_BASE + '?search_terms=' + encodeURIComponent(q) + '&search_simple=1&action=process&json=1&page_size=12&fields=code,product_name,brands,nutriments,serving_size';
    const data = await fetchJson(url, signal);
    return (data.products || []).filter(p => p && p.product_name && p.nutriments && isFinite(parseFloat(p.nutriments.carbohydrates_100g))).slice(0, 10).map(p => ({
      kind: 'off', name: p.product_name, brand: (p.brands || '').split(',')[0].trim(), product: p, c100: parseFloat(p.nutriments.carbohydrates_100g),
    }));
  }
  async function resolveCandidate(c, signal) {
    if (c.kind === 'off') {
      const r = C.foodFromOff(c.product);
      if (!r) throw new Error('nodata');
      return { id: 'off:' + (c.product.code || c.name), name: c.name, brand: c.brand, source: 'Open Food Facts', carbsPerTsp: r.carbsPerTsp, estimate: r.estimate };
    }
    const d = await memo(cache.detail, String(c.fdcId), () => fetchJson(USDA_BASE + '/food/' + encodeURIComponent(c.fdcId) + '?api_key=' + encodeURIComponent(usdaKey()), signal));
    const r = C.foodFromUsdaDetail(d);
    if (!r) throw new Error('nodata');
    return { id: 'usda:' + c.fdcId, name: c.name, brand: c.brand, source: 'USDA ' + (c.type || ''), carbsPerTsp: r.carbsPerTsp, estimate: r.estimate };
  }

  /* ---------- add / search screen ---------- */
  function openAdd(ctx) { screenSearch(ctx); }

  function pickRow(title, sub, onclick) {
    return h('li', null, h('button', { class: 'pick', type: 'button', onclick },
      h('div', { class: 'pn', text: title }), sub ? h('div', { class: 'ps', text: sub }) : null));
  }
  function foodSub(f) { return [f.source, f.brand, f.estimate ? 'estimate' : ''].filter(Boolean).join(', '); }

  function screenSearch(ctx) {
    if (searchAbort) searchAbort.abort();
    const input = h('input', { type: 'search', id: 'q', autocomplete: 'off', enterkeyhint: 'search', placeholder: 'Food, like cooked oatmeal', 'aria-label': 'Food name' });
    const status = h('div', { class: 'status', role: 'status', 'aria-live': 'polite' });
    const results = h('div');
    const form = h('form', { class: 'row' }, h('div', { class: 'grow' }, input), h('button', { class: 'btn', type: 'submit', text: 'Search' }));
    const head = h('p', { class: 'hint', text: 'Adding to ' + mealLabel(ctx.meal) + ', ' + fmtShort(ctx.day) + '.' });
    let token = 0;

    const useFood = f => screenAmount(ctx, f);
    function foodList(foods) { return h('ul', { class: 'list' }, ...foods.map(f => pickRow(f.name, foodSub(f), () => useFood(f)))); }
    function uniq(list) { const seen = new Set(); return list.filter(f => !seen.has(f.id) && seen.add(f.id)); }

    function showQuick() {
      results.replaceChildren();
      const favs = state.favorites, rec = state.recents.filter(r => !favs.some(f => f.id === r.id));
      if (favs.length) results.append(h('div', { class: 'group-title', text: 'Favorites' }), foodList(favs));
      if (rec.length) results.append(h('div', { class: 'group-title', text: 'Recent' }), foodList(rec));
      if (state.customFoods.length) results.append(h('div', { class: 'group-title', text: 'My foods' }), foodList(state.customFoods));
      if (state.combos.length) results.append(h('div', { class: 'group-title', text: 'Saved combos' }),
        h('ul', { class: 'list' }, ...state.combos.map(c => pickRow(c.name, c.items.length + (c.items.length === 1 ? ' item' : ' items') + ', ' + c.items.reduce((s, i) => s + C.grams(i.carbs), 0) + ' g', () => screenCombo(ctx, c)))));
      results.append(h('div', { class: 'actions' }, h('button', { class: 'btn alt', type: 'button', text: 'Add my own food', onclick: () => screenCustom(ctx) })));
    }

    async function doSearch() {
      const q = input.value.trim();
      if (!q) { status.textContent = ''; showQuick(); return; }
      if (searchAbort) searchAbort.abort();
      searchAbort = new AbortController();
      const sig = searchAbort.signal, my = ++token;
      results.replaceChildren();
      const lq = q.toLowerCase();
      const local = uniq(state.favorites.concat(state.recents, state.customFoods)).filter(f => f.name.toLowerCase().includes(lq));
      if (local.length) results.append(h('div', { class: 'group-title', text: 'My foods and recents' }), foodList(local));
      status.className = 'status'; status.textContent = 'Searching USDA and Open Food Facts...';
      lastQuery = q;
      const key = q.toLowerCase() + '|' + usdaKey();
      const [u, o] = await Promise.allSettled([memo(cache.usda, key, () => searchUSDA(q, sig)), memo(cache.off, q.toLowerCase(), () => searchOFF(q, sig))]);
      if (my !== token || sig.aborted) return;
      status.textContent = '';
      function group(title, res, who) {
        results.append(h('div', { class: 'group-title', text: title }));
        if (res.status === 'rejected') { results.append(h('p', { class: 'status err', text: lookupError(res.reason, who) })); return; }
        if (!res.value.length) { results.append(h('p', { class: 'status', text: 'No matches.' })); return; }
        results.append(h('ul', { class: 'list' }, ...res.value.map(c => pickRow(c.name,
          [c.kind === 'usda' ? 'USDA ' + c.type : 'Open Food Facts', c.brand, c.c100 != null ? 'about ' + Math.round(c.c100) + ' g carbs per 100 g' : ''].filter(Boolean).join(', '),
          () => choose(c)))));
      }
      group('USDA FoodData Central', u, 'USDA');
      group('Open Food Facts', o, 'Open Food Facts');
      results.append(h('div', { class: 'actions' }, h('button', { class: 'btn alt', type: 'button', text: 'Add my own food', onclick: () => screenCustom(ctx, q) })));
    }

    async function choose(c) {
      if (searchAbort) searchAbort.abort();
      searchAbort = new AbortController();
      status.className = 'status'; status.textContent = 'Loading measures...';
      try {
        const f = await resolveCandidate(c, searchAbort.signal);
        screenAmount(ctx, f);
      } catch (e) {
        if (e && e.name === 'AbortError' && searchAbort.signal.aborted) return;
        status.className = 'status err';
        status.textContent = e && e.message === 'nodata' ? 'That item has no carb data. Pick another, or add your own food.' : lookupError(e, c.kind === 'usda' ? 'USDA' : 'Open Food Facts');
      }
    }

    form.addEventListener('submit', e => { e.preventDefault(); doSearch(); });
    showQuick();
    setDialog('Add food', h('div', null, head, form, status, results), input);
    if (ctx.restore && lastQuery) { input.value = lastQuery; doSearch(); }
  }

  /* ---------- amount screen (new or edit) ---------- */
  function chipGroup(name, items, selected, onchange, legend) {
    const wrap = h('div', { class: 'chips', role: 'radiogroup', 'aria-label': legend });
    items.forEach((it, i) => {
      const id = name + '-' + i;
      wrap.append(h('input', { type: 'radio', name, id, value: String(it.value), checked: String(it.value) === String(selected), onchange: () => onchange(it.value) }),
        h('label', { for: id, text: it.label }));
    });
    return wrap;
  }

  function screenAmount(ctx, food, entry) {
    const editing = !!entry;
    let whole = 1, frac = 0, unit = food.defaultUnit || state.settings.lastUnit, meal = ctx.meal, day = ctx.day;
    let cpt = food.carbsPerTsp, edited = false;
    if (editing) {
      const sp = C.splitAmount(entry.amount);
      whole = sp.whole; frac = sp.frac; unit = entry.unit; meal = entry.meal; day = entry.day;
      edited = entry.edited;
      cpt = edited ? entry.carbs / C.amountToTsp(entry.amount, entry.unit) : entry.carbsPerTsp;
    }
    const amount = () => whole + frac;
    const tsp = () => C.amountToTsp(amount(), unit);
    const carbsNow = () => C.round1(cpt * tsp());

    const msg = h('div', { class: 'status err', role: 'alert' });
    const preview = h('div', { class: 'preview', 'aria-live': 'polite' });
    const carbsInput = h('input', { type: 'number', id: 'carbs', inputmode: 'decimal', min: '0', step: '0.1' });
    const wholeInput = h('input', { type: 'number', id: 'whole', inputmode: 'numeric', min: '0', max: '99', step: '1', value: String(whole) });

    function refresh(keepCarbsField) {
      const c = carbsNow();
      preview.textContent = 'About ' + C.grams(c) + ' g carbs';
      if (!keepCarbsField) carbsInput.value = String(c);
    }
    wholeInput.addEventListener('input', () => { const n = parseInt(wholeInput.value, 10); whole = n >= 0 ? n : 0; refresh(); });
    carbsInput.addEventListener('input', () => {
      const v = parseFloat(carbsInput.value);
      if (v >= 0 && tsp() > 0) { cpt = v / tsp(); edited = true; preview.textContent = 'About ' + C.grams(v) + ' g carbs'; }
    });

    const fav = () => state.favorites.some(f => f.id === food.id);
    const star = h('button', { class: 'starbtn', type: 'button', 'aria-pressed': String(fav()), text: fav() ? 'Favorite' : 'Add to favorites', onclick: () => {
      if (fav()) state.favorites = state.favorites.filter(f => f.id !== food.id);
      else state.favorites.unshift({ id: food.id, name: food.name, source: food.source, brand: food.brand || '', carbsPerTsp: food.carbsPerTsp, estimate: !!food.estimate });
      touchMeta(); persist();
      star.setAttribute('aria-pressed', String(fav())); star.textContent = fav() ? 'Favorite' : 'Add to favorites';
    } });

    const dateInput = h('input', { type: 'date', id: 'day', value: day, min: C.oldestKept(today()), max: today() });
    dateInput.addEventListener('change', () => { if (C.isDayKey(dateInput.value)) day = dateInput.value; });

    function save() {
      msg.textContent = '';
      if (!(amount() > 0)) { msg.textContent = 'Enter an amount greater than zero.'; return; }
      const v = parseFloat(carbsInput.value);
      if (!(v >= 0)) { msg.textContent = 'Enter a carb number, or 0.'; return; }
      if (!C.isDayKey(day) || day > today() || day < C.oldestKept(today())) { msg.textContent = 'Choose a day within the last 30 days.'; return; }
      const now = Date.now();
      const base = { day, meal, name: food.name, source: food.source || '', carbsPerTsp: C.round4(cpt), estimate: !!food.estimate && !edited, edited, amount: amount(), unit, carbs: C.round1(v), updated: now };
      if (editing) {
        const i = state.entries.findIndex(e => e.id === entry.id);
        if (i >= 0) state.entries[i] = Object.assign({}, state.entries[i], base);
      } else {
        state.entries.push(Object.assign({ id: uid(), created: now }, base));
        state.recents = [{ id: food.id, name: food.name, source: food.source, brand: food.brand || '', carbsPerTsp: food.carbsPerTsp, estimate: !!food.estimate }]
          .concat(state.recents.filter(r => r.id !== food.id)).slice(0, 12);
      }
      state.settings.lastUnit = unit;
      touchMeta(); persist();
      followToday = day === today(); viewDay = day;
      closeDialog(); render();
      toast(editing ? 'Saved changes' : 'Added to ' + mealLabel(meal) + ': ' + C.grams(v) + ' g');
    }

    const body = h('div', null,
      h('div', { class: 'row' }, h('div', { class: 'grow' }, h('div', { class: 'ps', text: foodSub(food) })), star),
      food.estimate && !edited ? h('div', { class: 'note', role: 'note', text: 'This food has no cup, tablespoon, or teaspoon measure in its data, so this assumes 1 g per mL. Check the carb number below.' }) : null,
      h('div', { class: 'field' }, h('label', { for: 'whole', text: 'Amount (whole number)' }), wholeInput),
      h('div', { class: 'field' }, h('div', { class: 'lbl', text: 'Fraction' }), chipGroup('frac', C.FRACTIONS.map(f => ({ label: f.label, value: f.value })), frac, v => { frac = +v; refresh(); }, 'Fraction')),
      h('div', { class: 'field' }, h('div', { class: 'lbl', text: 'Unit' }), chipGroup('unit', C.UNITS.map(u => ({ label: u, value: u })), unit, v => { unit = v; refresh(); }, 'Unit')),
      preview,
      h('div', { class: 'field' }, h('label', { for: 'carbs', text: 'Carbs in grams (you can edit this)' }), carbsInput),
      h('div', { class: 'field' }, h('div', { class: 'lbl', text: 'Meal' }), chipGroup('meal', C.MEALS.map(m => ({ label: m.label, value: m.id })), meal, v => { meal = v; }, 'Meal')),
      h('div', { class: 'field' }, h('label', { for: 'day', text: 'Day' }), dateInput),
      msg,
      h('div', { class: 'actions' },
        !editing ? h('button', { class: 'btn alt', type: 'button', text: 'Back', onclick: () => screenSearch({ day, meal, restore: true }) }) : null,
        editing ? h('button', { class: 'btn danger', type: 'button', text: 'Delete', onclick: () => deleteEntry(entry) }) : null,
        h('button', { class: 'btn grow', type: 'button', text: editing ? 'Save changes' : 'Save', onclick: save }))
    );
    refresh();
    setDialog(food.name, body);
  }

  function deleteEntry(entry) {
    state.entries = state.entries.filter(e => e.id !== entry.id);
    state.tombstones[entry.id] = Math.max(Date.now(), entry.updated + 1);
    undoStack.push(entry);
    persist(); closeDialog(); render();
    toast('Deleted ' + entry.name, 'Undo', undoDelete);
  }
  function undoDelete() {
    const e = undoStack.pop();
    if (!e) return;
    delete state.tombstones[e.id];
    state.entries.push(Object.assign({}, e, { updated: Date.now() }));
    persist(); render();
    toast('Restored ' + e.name);
  }

  /* ---------- custom food and combos ---------- */
  function screenCustom(ctx, prefill) {
    let unit = 'cup';
    const name = h('input', { type: 'text', id: 'cn', value: prefill || '', maxlength: '120', autocomplete: 'off' });
    const carbs = h('input', { type: 'number', id: 'cc', inputmode: 'decimal', min: '0', step: '0.1' });
    const msg = h('div', { class: 'status err', role: 'alert' });
    const body = h('div', null,
      h('div', { class: 'field' }, h('label', { for: 'cn', text: 'Food name' }), name),
      h('div', { class: 'field' }, h('div', { class: 'lbl', text: 'Carbs are for one of' }), chipGroup('cu', C.UNITS.map(u => ({ label: u, value: u })), unit, v => { unit = v; }, 'Unit')),
      h('div', { class: 'field' }, h('label', { for: 'cc', text: 'Carbs in grams' }), carbs),
      msg,
      h('div', { class: 'actions' },
        h('button', { class: 'btn alt', type: 'button', text: 'Back', onclick: () => screenSearch(ctx) }),
        h('button', { class: 'btn grow', type: 'button', text: 'Save food', onclick: () => {
          const n = name.value.trim(), v = parseFloat(carbs.value);
          if (!n) { msg.textContent = 'Enter a food name.'; return; }
          if (!(v >= 0)) { msg.textContent = 'Enter the carbs in grams, or 0.'; return; }
          const food = { id: 'custom:' + uid(), name: n, source: 'My food', brand: '', carbsPerTsp: C.round4(v / C.TSP_PER[unit]), estimate: false };
          state.customFoods.unshift(food); touchMeta(); persist();
          screenAmount(ctx, Object.assign({ defaultUnit: unit }, food));
        } })));
    setDialog('Add my own food', body, name);
  }

  function screenSaveCombo(mealId, day) {
    const items = state.entries.filter(e => e.day === day && e.meal === mealId).sort((a, b) => a.created - b.created);
    const name = h('input', { type: 'text', id: 'combo-name', maxlength: '60', value: mealLabel(mealId) });
    const msg = h('div', { class: 'status err', role: 'alert' });
    setDialog('Save as combo', h('div', null,
      h('p', { class: 'hint', text: items.length + (items.length === 1 ? ' item' : ' items') + ' from ' + mealLabel(mealId) + ', ' + fmtShort(day) + '.' }),
      h('div', { class: 'field' }, h('label', { for: 'combo-name', text: 'Combo name' }), name), msg,
      h('div', { class: 'actions' }, h('button', { class: 'btn grow', type: 'button', text: 'Save combo', onclick: () => {
        const n = name.value.trim();
        if (!n) { msg.textContent = 'Enter a name.'; return; }
        state.combos.unshift({ id: uid(), name: n, items: items.map(e => ({ name: e.name, source: e.source, carbsPerTsp: e.carbsPerTsp, estimate: e.estimate, edited: e.edited, amount: e.amount, unit: e.unit, carbs: e.carbs })) });
        touchMeta(); persist(); closeDialog(); toast('Saved combo ' + n);
      } }))), name);
    name.select();
  }

  function screenCombo(ctx, combo) {
    let meal = ctx.meal, day = ctx.day;
    const dateInput = h('input', { type: 'date', id: 'cday', value: day, min: C.oldestKept(today()), max: today() });
    dateInput.addEventListener('change', () => { if (C.isDayKey(dateInput.value)) day = dateInput.value; });
    const total = combo.items.reduce((s, i) => s + C.grams(i.carbs), 0);
    const msg = h('div', { class: 'status err', role: 'alert' });
    setDialog(combo.name, h('div', null,
      h('ul', { class: 'list' }, ...combo.items.map(i => h('li', null, h('div', { class: 'pick' }, h('div', { class: 'pn', text: i.name }), h('div', { class: 'ps', text: amountText(i.amount, i.unit) + ', ' + C.grams(i.carbs) + ' g' }))))),
      h('div', { class: 'field' }, h('div', { class: 'lbl', text: 'Meal' }), chipGroup('cm', C.MEALS.map(m => ({ label: m.label, value: m.id })), meal, v => { meal = v; }, 'Meal')),
      h('div', { class: 'field' }, h('label', { for: 'cday', text: 'Day' }), dateInput), msg,
      h('div', { class: 'actions' },
        h('button', { class: 'btn alt', type: 'button', text: 'Back', onclick: () => screenSearch(ctx) }),
        h('button', { class: 'btn grow', type: 'button', text: 'Add all (' + total + ' g)', onclick: () => {
          if (!C.isDayKey(day) || day > today() || day < C.oldestKept(today())) { msg.textContent = 'Choose a day within the last 30 days.'; return; }
          const now = Date.now();
          combo.items.forEach((i, k) => state.entries.push({ id: uid() + k, day, meal, name: i.name, source: i.source, carbsPerTsp: i.carbsPerTsp, estimate: i.estimate, edited: i.edited, amount: i.amount, unit: i.unit, carbs: i.carbs, created: now + k, updated: now + k }));
          persist(); followToday = day === today(); viewDay = day; closeDialog(); render();
          toast('Added ' + combo.name + ' to ' + mealLabel(meal) + ': ' + total + ' g');
        } }))));
  }

  /* ---------- settings, backup, folder ---------- */
  const fsSupported = typeof window.showDirectoryPicker === 'function';
  let dirHandle = null;
  let folderStatus = 'none'; // none | needs-permission | connected | error
  let folderMessage = '';

  function idb(mode, fn) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('carbtracker', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('kv');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('kv', mode);
        const req = fn(tx.objectStore('kv'));
        tx.oncomplete = () => resolve(req && req.result);
        tx.onerror = () => reject(tx.error);
      };
    });
  }
  const idbGet = k => idb('readonly', s => s.get(k));
  const idbSet = (k, v) => idb('readwrite', s => s.put(v, k));
  const idbDel = k => idb('readwrite', s => s.delete(k));

  async function readFolder() {
    let text;
    try {
      const fh = await dirHandle.getFileHandle(FILE_NAME);
      text = await (await fh.getFile()).text();
    } catch (e) { if (e.name === 'NotFoundError') return null; throw e; }
    return { text, state: C.sanitizeState(JSON.parse(text)) };
  }
  async function writeFolder() {
    const text = JSON.stringify(state, null, 1);
    const fh = await dirHandle.getFileHandle(FILE_NAME, { create: true });
    const w = await fh.createWritable();
    await w.write(text); await w.close();
  }
  async function syncFolder() {
    let remote = null;
    try { remote = await readFolder(); }
    catch (e) { folderStatus = 'error'; folderMessage = 'The saved file in that folder could not be read, so nothing was changed there.'; render(); return; }
    if (remote) state = C.prune(C.mergeStates(state, remote.state), today());
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { storageOk = false; }
    try { await writeFolder(); folderStatus = 'connected'; folderMessage = ''; }
    catch (e) { folderStatus = 'error'; folderMessage = 'Could not write to the folder.'; }
    render();
  }
  function scheduleFolderWrite() {
    if (folderStatus !== 'connected' || !dirHandle) return;
    clearTimeout(folderTimer);
    folderTimer = setTimeout(async () => {
      try { await writeFolder(); } catch (e) { folderStatus = 'error'; folderMessage = 'Could not write to the folder.'; render(); }
    }, 500);
  }
  async function initFolder() {
    if (!fsSupported) return;
    try {
      dirHandle = await idbGet('dir');
      if (!dirHandle) return;
      const p = await dirHandle.queryPermission({ mode: 'readwrite' });
      if (p === 'granted') { folderStatus = 'connected'; await syncFolder(); } else { folderStatus = 'needs-permission'; render(); }
    } catch (e) { folderStatus = 'error'; folderMessage = 'Could not open the saved folder.'; render(); }
  }
  async function connectFolder() {
    try {
      dirHandle = await window.showDirectoryPicker({ mode: 'readwrite', id: 'carbtracker' });
      await idbSet('dir', dirHandle);
      folderStatus = 'connected'; await syncFolder(); screenSettings();
    } catch (e) { if (e.name !== 'AbortError') { folderStatus = 'error'; folderMessage = 'Could not connect that folder.'; screenSettings(); } }
  }
  async function reconnectFolder() {
    try {
      const p = await dirHandle.requestPermission({ mode: 'readwrite' });
      if (p === 'granted') { folderStatus = 'connected'; await syncFolder(); if (dlg.open) screenSettings(); }
    } catch (e) { folderStatus = 'error'; folderMessage = 'Could not reconnect the folder.'; render(); }
  }
  async function disconnectFolder() {
    dirHandle = null; folderStatus = 'none'; folderMessage = '';
    try { await idbDel('dir'); } catch (e) { /* ignore */ }
    screenSettings(); render();
  }

  function backupText() { return JSON.stringify(Object.assign({}, state, { exported: new Date().toISOString() }), null, 1); }
  function importText(text) {
    const incoming = C.sanitizeState(JSON.parse(text));
    const before = new Set(state.entries.map(e => e.id));
    state = C.prune(C.mergeStates(state, incoming), today());
    const added = state.entries.filter(e => !before.has(e.id)).length;
    persist(); render();
    return added;
  }

  function screenSettings() {
    const goal = h('input', { type: 'number', id: 'goal', inputmode: 'numeric', min: '1', step: '1', value: state.settings.goal ? String(state.settings.goal) : '' });
    const key = h('input', { type: 'text', id: 'ukey', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', value: state.settings.usdaKey });
    const paste = h('textarea', { id: 'paste', 'aria-label': 'Paste backup text', placeholder: 'Paste backup text here' });
    const file = h('input', { type: 'file', id: 'file', accept: 'application/json,.json' });
    const msg = h('div', { class: 'status', role: 'status', 'aria-live': 'polite' });
    const say = (t, err) => { msg.className = 'status' + (err ? ' err' : ''); msg.textContent = t; };

    file.addEventListener('change', async () => {
      try { const n = importText(await file.files[0].text()); say('Imported. ' + n + ' new ' + (n === 1 ? 'entry' : 'entries') + ' added.'); }
      catch (e) { say(e && e.message && e.message.startsWith('This is not') ? e.message : 'That file could not be read as a Carb Tracker backup.', true); }
      file.value = '';
    });

    const folderBlock = !fsSupported
      ? h('p', { class: 'hint', text: 'Saving to a folder needs Chrome or Edge on a computer. This browser does not support it. Use the backup buttons instead.' })
      : h('div', null,
          h('p', { class: 'hint', text: folderStatus === 'connected' ? 'Connected. Every change is saved to ' + FILE_NAME + ' in the folder you chose.'
            : folderStatus === 'needs-permission' ? 'Your folder is set, but the browser needs your permission again.'
            : folderStatus === 'error' ? folderMessage : 'Choose a folder inside iCloud Drive. Entries are saved there as one file.' }),
          h('div', { class: 'actions' },
            folderStatus === 'none' || folderStatus === 'error' ? h('button', { class: 'btn', type: 'button', text: 'Choose folder', onclick: connectFolder }) : null,
            folderStatus === 'needs-permission' ? h('button', { class: 'btn', type: 'button', text: 'Reconnect folder', onclick: reconnectFolder }) : null,
            folderStatus === 'connected' ? h('button', { class: 'btn alt', type: 'button', text: 'Sync now', onclick: async () => { await syncFolder(); screenSettings(); } }) : null,
            folderStatus !== 'none' ? h('button', { class: 'btn alt', type: 'button', text: 'Disconnect', onclick: disconnectFolder }) : null));

    function removable(list, label, onRemove) {
      return h('ul', { class: 'list' }, ...list.map((f, i) => h('li', null, h('div', { class: 'row', style: 'align-items:center' },
        h('div', { class: 'grow pick', text: f.name }), h('button', { class: 'btn alt small', type: 'button', 'aria-label': 'Remove ' + f.name + ' from ' + label, text: 'Remove', onclick: () => { onRemove(i); screenSettings(); render(); } })))));
    }

    const body = h('div', null,
      h('div', { class: 'field' }, h('label', { for: 'goal', text: 'Daily carb goal in grams (optional)' }), goal,
        h('div', { class: 'actions' }, h('button', { class: 'btn small', type: 'button', text: 'Save goal', onclick: () => {
          const v = parseInt(goal.value, 10);
          state.settings.goal = v > 0 ? v : null; touchMeta(); persist(); render(); say(v > 0 ? 'Goal saved.' : 'Goal cleared.');
        } }))),
      h('div', { class: 'field' }, h('label', { for: 'ukey', text: 'Your own USDA key (optional)' }), key,
        h('p', { class: 'hint', text: 'Leave blank to use the shared demo key, which USDA limits heavily. A free personal key from fdc.nal.usda.gov is stored only in this browser.' }),
        h('div', { class: 'actions' }, h('button', { class: 'btn small', type: 'button', text: 'Save key', onclick: () => {
          const v = key.value.trim();
          if (!/^[A-Za-z0-9]{0,80}$/.test(v)) { say('A USDA key uses only letters and numbers.', true); return; }
          state.settings.usdaKey = v; touchMeta(); persist(); say(v ? 'Key saved.' : 'Using the shared demo key.');
        } }))),
      h('hr', { class: 'sep' }),
      h('div', { class: 'group-title', text: 'Save to a folder (Chrome or Edge)' }), folderBlock,
      h('hr', { class: 'sep' }),
      h('div', { class: 'group-title', text: 'Backup' }),
      h('div', { class: 'actions' },
        h('button', { class: 'btn alt', type: 'button', text: 'Download backup', onclick: () => {
          const a = h('a', { href: URL.createObjectURL(new Blob([backupText()], { type: 'application/json' })), download: 'carb-tracker-backup-' + today() + '.json' });
          document.body.append(a); a.click(); a.remove(); say('Backup download started.');
        } }),
        h('button', { class: 'btn alt', type: 'button', text: 'Copy backup text', onclick: async () => {
          try { await navigator.clipboard.writeText(backupText()); say('Backup text copied.'); } catch (e) { say('Copy was blocked. Use Download backup instead.', true); }
        } })),
      h('div', { class: 'field', style: 'margin-top:12px' }, h('label', { for: 'file', text: 'Import from a backup file' }), file),
      h('div', { class: 'field' }, paste, h('div', { class: 'actions' }, h('button', { class: 'btn alt small', type: 'button', text: 'Import pasted text', onclick: () => {
        try { const n = importText(paste.value); paste.value = ''; say('Imported. ' + n + ' new ' + (n === 1 ? 'entry' : 'entries') + ' added.'); }
        catch (e) { say(e && e.message && e.message.startsWith('This is not') ? e.message : 'That text could not be read as a Carb Tracker backup.', true); }
      } }))),
      h('p', { class: 'hint', text: 'Importing merges with what you have. It never erases entries.' }),
      msg,
      state.customFoods.length ? h('div', null, h('hr', { class: 'sep' }), h('div', { class: 'group-title', text: 'My foods' }), removable(state.customFoods, 'My foods', i => { state.customFoods.splice(i, 1); touchMeta(); persist(); })) : null,
      state.favorites.length ? h('div', null, h('hr', { class: 'sep' }), h('div', { class: 'group-title', text: 'Favorites' }), removable(state.favorites, 'Favorites', i => { state.favorites.splice(i, 1); touchMeta(); persist(); })) : null,
      state.combos.length ? h('div', null, h('hr', { class: 'sep' }), h('div', { class: 'group-title', text: 'Saved combos' }), removable(state.combos, 'Saved combos', i => { state.combos.splice(i, 1); touchMeta(); persist(); })) : null,
      h('hr', { class: 'sep' }),
      h('p', { class: 'hint', text: 'Carbs only, shown in whole grams. Each entry is rounded to a whole gram and totals add those numbers. Entries older than 30 days are deleted automatically. Food data: USDA FoodData Central (public domain) and Open Food Facts (ODbL). Values can differ from your actual food.' })
    );
    setDialog('Settings', body);
  }

  /* ---------- trends ---------- */
  function svg(tag, attrs) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const k of Object.keys(attrs || {})) if (attrs[k] != null) el.setAttribute(k, attrs[k]);
    for (let i = 2; i < arguments.length; i++) if (arguments[i]) el.append(arguments[i]);
    return el;
  }
  function icon(name, cls) {
    const el = svg('svg', { class: 'ic' + (cls ? ' ' + cls : ''), viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' });
    el.append(svg('use', { href: '#ic-' + name }));
    return el;
  }
  const MEAL_ICON = { breakfast: 'breakfast', lunch: 'lunch', dinner: 'dinner', snack1: 'snack1', snack2: 'snack2' };
  function chart(data, goal) {
    const W = 360, H = 150, L = 30, R = 6, T = 8, B = 20;
    const max = Math.max(goal || 0, ...data.map(d => d.total), 10);
    const top = Math.ceil(max / 50) * 50;
    const y = v => T + (H - T - B) * (1 - v / top);
    const slot = (W - L - R) / data.length, bw = slot * 0.7;
    const best = data.reduce((a, d) => (d.total > a.total ? d : a), data[0]);
    const logged = data.filter(d => d.logged);
    const avg = logged.length ? Math.round(logged.reduce((s, d) => s + d.total, 0) / logged.length) : 0;
    const el = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'chart', role: 'img',
      'aria-label': 'Daily carbs for the last 30 days. ' + (logged.length ? 'Highest ' + best.total + ' grams on ' + fmtShort(best.day) + '. Average of ' + logged.length + ' logged days: ' + avg + ' grams.' : 'No days logged yet.') });
    [0, top / 2, top].forEach(v => {
      el.append(svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: '#dcdce0', 'stroke-width': '0.8', 'stroke-dasharray': v === 0 ? null : '2 2' }));
      const t = svg('text', { x: L - 4, y: y(v) + 3, 'text-anchor': 'end' }); t.textContent = String(Math.round(v)); el.append(t);
    });
    data.forEach((d, i) => {
      if (!d.total) return;
      const r = svg('rect', { x: L + i * slot + (slot - bw) / 2, y: y(d.total), width: bw, height: Math.max(1, y(0) - y(d.total)), rx: '2', fill: goal && d.total > goal ? '#a8682a' : '#4a73b2' });
      const tt = svg('title'); tt.textContent = fmtShort(d.day) + ': ' + d.total + ' g'; r.append(tt); el.append(r);
    });
    if (goal) {
      el.append(svg('line', { x1: L, x2: W - R, y1: y(goal), y2: y(goal), stroke: '#94591b', 'stroke-width': '1.2', 'stroke-dasharray': '4 3' }));
      const gt = svg('text', { x: L + 2, y: y(goal) - 2, 'text-anchor': 'start' }); gt.textContent = 'goal ' + goal; el.append(gt);
    }
    [[0, 'start'], [Math.floor(data.length / 2), 'middle'], [data.length - 1, 'end']].forEach(p => {
      const t = svg('text', { x: L + p[0] * slot + (p[1] === 'start' ? 0 : p[1] === 'end' ? slot : slot / 2), y: H - 5, 'text-anchor': p[1] }); t.textContent = fmtShort(data[p[0]].day); el.append(t);
    });
    return el;
  }
  function trendsCard() {
    const t = today();
    const data = C.series(state.entries, t);
    const weeks = C.weeklyAverages(state.entries, t, 1);
    const loggedDays = data.filter(d => d.logged).slice().reverse();
    return h('details', { class: 'card trends' },
      h('summary', { text: 'Last 30 days' }),
      chart(data, state.settings.goal),
      h('details', null, h('summary', { class: 'link-btn', text: 'Show values as a list' }),
        loggedDays.length ? h('table', { class: 'vals' }, h('thead', null, h('tr', null, h('th', { text: 'Day' }), h('th', { text: 'Carbs' }))),
          h('tbody', null, ...loggedDays.map(d => h('tr', null, h('td', { text: fmtLong(d.day) }), h('td', { text: d.total + ' g' }))))) : h('p', { class: 'empty', text: 'No days logged yet.' })),
      h('div', { class: 'group-title', text: 'Weekly average' }),
      weeks.length ? h('ul', { class: 'wk' }, ...weeks.map(w => h('li', null,
        h('div', null, h('div', { text: fmtShort(w.start) + ' to ' + fmtShort(w.end) }), h('div', { class: 'sub', text: w.days + (w.days === 1 ? ' logged day' : ' logged days') })),
        h('div', { text: w.avg + ' g a day' }))))
        : h('p', { class: 'empty', text: 'No days logged yet.' }));
  }

  /* ---------- main view ---------- */
  let tab = 'day';
  let weekAnchor = C.dayKey();
  function render() {
    const app = $('#app');
    const t = today();
    if (followToday) viewDay = t;
    const oldest = C.oldestKept(t);
    app.replaceChildren();
    for (const id of ['day', 'week']) { const b = $('#tab-' + id); b.setAttribute('aria-selected', String(tab === id)); b.tabIndex = tab === id ? 0 : -1; }

    if (!storageOk) app.append(h('div', { class: 'banner', role: 'alert', text: 'This browser is not letting the app save. Entries will be lost when you close the page. Use Settings, then Download backup, to keep them.' }));
    if (folderStatus === 'needs-permission') app.append(h('div', { class: 'banner' }, h('span', { text: 'Your folder needs permission again before it can save.' }), h('button', { class: 'btn small', type: 'button', text: 'Reconnect folder', onclick: reconnectFolder })));
    if (folderStatus === 'error' && folderMessage) app.append(h('div', { class: 'banner', role: 'alert', text: folderMessage }));

    if (tab === 'week') renderWeek(app, t, oldest); else renderDay(app, t, oldest);
    app.append(h('p', { class: 'footnote', text: 'Carbs only, in whole grams. Entries older than 30 days are removed.' }));
  }

  /* ---------- week view ---------- */
  const DOW = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  const mondayOf = k => C.addDays(k, -((C.parseDayKey(k).getDay() + 6) % 7));
  const dowShort = k => new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(C.parseDayKey(k));
  function gotoDay(k) { viewDay = k; followToday = k === today(); tab = 'day'; render(); window.scrollTo(0, 0); }
  function renderWeek(app, t, oldest) {
    const thisMon = mondayOf(t);
    const mon = mondayOf(weekAnchor);
    const days = Array.from({ length: 7 }, (_, i) => C.addDays(mon, i));
    const totals = C.dayTotals(state.entries);
    const goal = state.settings.goal;
    const rec = days.map(d => ({ day: d, total: totals[d] || 0, logged: d in totals, future: d > t, kept: d >= oldest && d <= t }));
    const logged = rec.filter(r => r.logged);
    const onTarget = goal ? logged.filter(r => r.total <= goal).length : 0;
    const sum = logged.reduce((s, r) => s + r.total, 0);
    const avg = logged.length ? Math.round(sum / logged.length) : 0;
    const title = mon === thisMon ? 'This week' : mon === C.addDays(thisMon, -7) ? 'Last week' : 'Week of ' + fmtShort(mon);

    app.append(h('div', { class: 'weeknav' },
      h('button', { class: 'nav-btn', type: 'button', 'aria-label': 'Previous week', text: '‹', disabled: C.addDays(mon, 6) <= oldest, onclick: () => { weekAnchor = C.addDays(mon, -7); render(); } }),
      h('div', { class: 'range', text: fmtShort(mon) + ' to ' + fmtShort(C.addDays(mon, 6)) }),
      h('button', { class: 'nav-btn', type: 'button', 'aria-label': 'Next week', text: '›', disabled: mon >= thisMon, onclick: () => { weekAnchor = C.addDays(mon, 7); render(); } })));

    const scale = goal || Math.max(50, Math.ceil(Math.max(...rec.map(r => r.total)) / 50) * 50);
    const bars = h('div', { class: 'bars' }, ...rec.map((r, i) => {
      const over = !!goal && r.total > goal;
      const pct = r.total ? Math.max(7, Math.min(100, r.total / scale * 100)) : 0;
      return h('button', { class: 'bar' + (over ? ' over' : '') + (r.day === t ? ' today' : '') + (r.future ? ' future' : ''), type: 'button', disabled: !r.kept,
        'aria-label': fmtLong(r.day) + ': ' + (r.logged ? r.total + ' grams' + (over ? ', over goal' : '') : 'nothing logged'),
        onclick: () => gotoDay(r.day) },
        h('span', { class: 'track', 'aria-hidden': 'true' }, h('span', { class: 'fill', style: 'height:' + pct + '%' })),
        h('span', { class: 'dl', 'aria-hidden': 'true', text: DOW[i] }),
        h('span', { class: 'gv', 'aria-hidden': 'true', text: r.logged ? String(r.total) : '' }));
    }));
    app.append(h('section', { class: 'card', 'aria-label': title },
      h('div', { class: 'weekhead' }, h('div', { class: 'wt', text: title }),
        h('div', { class: 'ws', text: goal ? onTarget + ' of ' + logged.length + ' logged days on target' : logged.length + ' of 7 days logged' })),
      bars,
      goal ? h('p', { class: 'hint', text: 'Bars fill toward your ' + goal + ' g daily goal. Brown means over the goal. Numbers are grams.' }) : h('p', { class: 'hint', text: 'Numbers are grams.' })));

    app.append(h('section', { class: 'card', 'aria-label': 'Week totals' },
      h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('div', { class: 'sv' }, String(avg), h('small', { text: ' g' })), h('div', { class: 'sl', text: 'Average per logged day' })),
        h('div', { class: 'stat' }, h('div', { class: 'sv' }, String(sum), h('small', { text: ' g' })), h('div', { class: 'sl', text: 'Week total' })),
        h('div', { class: 'stat' }, h('div', { class: 'sv', text: logged.length + ' of 7' }), h('div', { class: 'sl', text: 'Days logged' })))));

    app.append(h('h2', { class: 'sect', text: 'By meal' }));
    const mealTot = {};
    for (const m of C.MEALS) mealTot[m.id] = 0;
    for (const e of state.entries) if (e.day >= mon && e.day <= days[6]) mealTot[e.meal] += C.grams(e.carbs);
    app.append(h('section', { class: 'card', 'aria-label': 'Carbs by meal' }, h('ul', { class: 'rows' }, ...C.MEALS.map(m => h('li', null,
      h('div', { class: 'rowbtn', style: 'cursor:default' }, icon(MEAL_ICON[m.id]),
        h('div', { class: 'rt' }, h('div', { class: 'a', text: m.label }), h('div', { class: 'share', 'aria-hidden': 'true' }, h('span', { style: 'width:' + (sum ? Math.round(mealTot[m.id] / sum * 100) : 0) + '%' }))),
        h('div', { class: 'rv', text: mealTot[m.id] + ' g' })))))));

    app.append(h('h2', { class: 'sect', text: 'Days' }));
    app.append(h('section', { class: 'card', 'aria-label': 'Each day' }, h('ul', { class: 'rows' }, ...rec.map(r => {
      const over = !!goal && r.total > goal;
      return h('li', null, h('button', { class: 'rowbtn', type: 'button', disabled: !r.kept, onclick: () => gotoDay(r.day) },
        h('div', { class: 'rt' }, h('div', { class: 'a', text: dowShort(r.day) + ', ' + fmtShort(r.day) + (r.day === t ? ' (today)' : '') }),
          h('div', { class: 'b', text: r.future ? 'Upcoming' : r.logged ? (goal ? (over ? (r.total - goal) + ' g over goal' : r.total === goal ? 'At goal' : (goal - r.total) + ' g under goal') : 'Logged') : 'Nothing logged' })),
        r.logged ? h('div', { class: 'rv' + (over ? ' over' : ''), text: r.total + ' g' }) : null,
        r.kept ? (() => { const c = icon('chev', 'chev'); return c; })() : null));
    }))));

    app.append(trendsCard());
  }

  /* ---------- day view ---------- */
  function renderDay(app, t, oldest) {
    const dateInput = h('input', { type: 'date', id: 'viewday', 'aria-label': 'Choose a day', value: viewDay, min: oldest, max: t });
    dateInput.addEventListener('change', () => { if (C.isDayKey(dateInput.value) && dateInput.value >= oldest && dateInput.value <= t) { viewDay = dateInput.value; followToday = viewDay === t; render(); } });
    app.append(h('div', { class: 'daynav' },
      h('button', { class: 'nav-btn', type: 'button', 'aria-label': 'Previous day', text: '‹', disabled: viewDay <= oldest, onclick: () => { viewDay = C.addDays(viewDay, -1); followToday = false; render(); } }),
      h('div', { class: 'datewrap' }, h('label', { for: 'viewday', text: (viewDay === t ? 'Today, ' : '') + fmtLong(viewDay) }), dateInput),
      h('button', { class: 'nav-btn', type: 'button', 'aria-label': 'Next day', text: '›', disabled: viewDay >= t, onclick: () => { viewDay = C.addDays(viewDay, 1); followToday = viewDay === t; render(); } }),
      viewDay !== t ? h('button', { class: 'btn alt small', type: 'button', text: 'Today', onclick: () => { followToday = true; render(); } }) : null));

    const v = C.dayView(state.entries, viewDay);
    const goal = state.settings.goal;
    const totalCard = h('section', { class: 'card total-card', 'aria-label': 'Day total' },
      h('div', { class: 'label', text: 'Total carbs' }),
      h('div', { class: 'big' }, String(v.total), h('small', { text: ' g' })));
    if (goal) {
      const over = v.total > goal;
      totalCard.append(
        h('div', { class: 'goalbar' + (over ? ' over' : ''), role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(goal), 'aria-valuenow': String(Math.min(v.total, goal)), 'aria-label': 'Progress toward daily goal' }, h('span', { style: 'width:' + Math.min(100, v.total / goal * 100) + '%' })),
        h('div', { class: 'goaltext' + (over ? ' over' : ''), text: over ? (v.total - goal) + ' g over the ' + goal + ' g goal' : (goal - v.total) + ' g left of the ' + goal + ' g goal' }));
    }
    if (undoStack.length) totalCard.append(h('button', { class: 'link-btn', type: 'button', text: 'Undo delete: ' + undoStack[undoStack.length - 1].name, onclick: undoDelete }));
    app.append(totalCard);

    for (const m of C.MEALS) {
      const mv = v.meals[m.id];
      const sec = h('section', { class: 'card', 'aria-labelledby': 'm-' + m.id },
        h('div', { class: 'meal-head' }, icon(MEAL_ICON[m.id]), h('h2', { id: 'm-' + m.id, class: 'mt', text: m.label }), h('div', { class: 'mg', text: mv.total + ' g' })));
      if (mv.entries.length) {
        sec.append(h('ul', { class: 'entries' }, ...mv.entries.map(e => h('li', null, h('button', { class: 'entry', type: 'button', 'aria-label': 'Edit ' + e.name, onclick: () => screenAmount({ day: e.day, meal: e.meal }, { id: e.source + ':' + e.name, name: e.name, source: e.source, carbsPerTsp: e.carbsPerTsp, estimate: e.estimate }, e) },
          h('div', null, h('div', { class: 'en' }, e.name, e.estimate ? h('span', { class: 'tag', text: 'estimate' }) : null, e.edited ? h('span', { class: 'tag', text: 'edited' }) : null), h('div', { class: 'ea', text: amountText(e.amount, e.unit) })),
          h('div', { class: 'eg', text: C.grams(e.carbs) + ' g' }))))));
      } else sec.append(h('p', { class: 'empty', text: 'Nothing logged.' }));
      sec.append(h('div', { class: 'meal-actions' },
        h('button', { class: 'btn alt small', type: 'button', text: 'Add to ' + m.label, onclick: () => openAdd({ day: viewDay, meal: m.id }) }),
        mv.entries.length ? h('button', { class: 'btn alt small', type: 'button', text: 'Save as combo', onclick: () => screenSaveCombo(m.id, viewDay) }) : null));
      app.append(sec);
    }

  }


  /* ---------- wiring ---------- */
  $('#btn-add').addEventListener('click', () => openAdd({ day: viewDay, meal: C.defaultMeal(new Date()) }));
  $('#btn-settings').addEventListener('click', screenSettings);
  $('#tab-day').addEventListener('click', () => { tab = 'day'; render(); });
  $('#tab-week').addEventListener('click', () => { tab = 'week'; weekAnchor = today(); render(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    state = C.prune(state, today());
    if (followToday) viewDay = today();
    if (folderStatus === 'connected') syncFolder(); else render();
  });

  persist();
  render();
  initFolder();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { /* offline support is optional */ });
})();
