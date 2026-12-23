/* Carb Tracker: pure logic (no DOM). Works in the browser as window.CT and in Node via require(). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CT = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // 1 US cup = 16 tbsp = 48 tsp. 1 US tsp = 4.92892159375 mL (exact).
  const TSP_PER = { tsp: 1, tbsp: 3, cup: 48 };
  const ML_PER_TSP = 4.92892159375;
  const UNITS = ['cup', 'tbsp', 'tsp'];
  const MEALS = [
    { id: 'breakfast', label: 'Breakfast' },
    { id: 'lunch', label: 'Lunch' },
    { id: 'dinner', label: 'Dinner' },
    { id: 'snack1', label: 'Snack 1' },
    { id: 'snack2', label: 'Snack 2' },
  ];
  const MEAL_IDS = MEALS.map(m => m.id);
  const KEEP_DAYS = 30;
  const FRACTIONS = [
    { label: 'None', value: 0 },
    { label: '1/4', value: 1 / 4 },
    { label: '1/3', value: 1 / 3 },
    { label: '1/2', value: 1 / 2 },
    { label: '2/3', value: 2 / 3 },
    { label: '3/4', value: 3 / 4 },
  ];

  /* ---------- dates ---------- */
  const pad = n => String(n).padStart(2, '0');
  function dayKey(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function isDayKey(k) { return typeof k === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(k); }
  // Noon avoids daylight-saving edge cases.
  function parseDayKey(k) { const p = k.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], 12); }
  function addDays(k, n) { const d = parseDayKey(k); d.setDate(d.getDate() + n); return dayKey(d); }
  function oldestKept(today) { return addDays(today, -(KEEP_DAYS - 1)); }
  function weekStart(k, first) { const d = parseDayKey(k); d.setDate(d.getDate() - ((d.getDay() - (first || 0) + 7) % 7)); return dayKey(d); } // first: 0 Sunday (default), 1 Monday

  // Breakfast 12:00 AM to 10:59 AM, Lunch 11:00 AM to 2:59 PM, Dinner 3:00 PM to 7:59 PM,
  // Snack 1 8:00 PM to 9:59 PM, Snack 2 10:00 PM to 11:59 PM.
  function defaultMeal(date) {
    const m = date.getHours() * 60 + date.getMinutes();
    if (m < 11 * 60) return 'breakfast';
    if (m < 15 * 60) return 'lunch';
    if (m < 20 * 60) return 'dinner';
    if (m < 22 * 60) return 'snack1';
    return 'snack2';
  }

  /* ---------- amounts and carbs ---------- */
  function amountToTsp(amount, unit) { return amount * TSP_PER[unit]; }
  function carbsFor(carbsPerTsp, amount, unit) { return carbsPerTsp * amountToTsp(amount, unit); }
  const round1 = x => Math.round(x * 10) / 10;
  const round4 = x => Math.round(x * 10000) / 10000;
  const grams = x => Math.round(x); // whole-gram display

  function formatAmount(a) {
    if (!(a > 0)) return '0';
    const whole = Math.floor(a + 1e-9);
    const frac = a - whole;
    let fracLabel = '';
    if (frac > 0.005) {
      const hit = FRACTIONS.find(f => f.value > 0 && Math.abs(f.value - frac) < 0.01);
      if (!hit) return String(Math.round(a * 100) / 100);
      fracLabel = hit.label;
    }
    if (!fracLabel) return String(whole);
    return whole > 0 ? whole + ' ' + fracLabel : fracLabel;
  }
  function splitAmount(a) {
    const whole = Math.floor(a + 1e-9);
    const frac = a - whole;
    const hit = FRACTIONS.find(f => f.value > 0 && Math.abs(f.value - frac) < 0.01);
    return { whole: hit || frac < 0.005 ? whole : Math.floor(a), frac: hit ? hit.value : 0 };
  }

  /* ---------- reading measures out of data ---------- */
  function parseQty(s) {
    s = String(s).trim();
    let m = s.match(/^(\d+)\s+(\d+)\/(\d+)$/);
    if (m) return +m[1] + +m[2] / +m[3];
    m = s.match(/^(\d+)\/(\d+)$/);
    if (m) return +m[1] / +m[2];
    const n = parseFloat(s);
    return isFinite(n) ? n : NaN;
  }
  const VOL_RE = /(\d+\s+\d+\/\d+|\d+\/\d+|\d*\.?\d+)?\s*\b(cups?|tbsps?|tablespoons?|tbs|tsps?|teaspoons?|fl\.?\s*oz|fluid ounces?|ml|milliliters?)\b/i;
  function unitTsp(u) {
    u = u.toLowerCase().replace(/\s+/g, ' ');
    if (/^cups?$/.test(u)) return 48;
    if (/^(tbsps?|tablespoons?|tbs)$/.test(u)) return 3;
    if (/^(tsps?|teaspoons?)$/.test(u)) return 1;
    if (/^fl\.? ?oz$|^fluid ounces?$/.test(u)) return 6;
    if (/^(ml|milliliters?)$/.test(u)) return 1 / ML_PER_TSP;
    return NaN;
  }
  // "2 tbsp (30 g)" -> { tsp: 6, grams: 30, isMl: false }. Returns null when no volume is named.
  function parseHousehold(text) {
    if (!text) return null;
    const m = String(text).match(VOL_RE);
    if (!m) return null;
    const qty = m[1] ? parseQty(m[1]) : 1;
    const per = unitTsp(m[2]);
    if (!(qty > 0) || !isFinite(per)) return null;
    const g = String(text).match(/(\d+\.?\d*)\s*g\b/i);
    return { tsp: qty * per, grams: g ? parseFloat(g[1]) : null, isMl: /^(ml|milliliters?)$/i.test(m[2]) };
  }

  // USDA foodPortions -> grams per teaspoon, or null.
  function gramsPerTspFromPortions(portions) {
    if (!Array.isArray(portions)) return null;
    let best = null;
    for (const p of portions) {
      if (!p || !(p.gramWeight > 0)) continue;
      const mu = p.measureUnit || {};
      const bits = [mu.name, mu.abbreviation, p.modifier, p.portionDescription].filter(x => x && x !== 'undetermined');
      const text = bits.join(' ');
      const mm = text.match(VOL_RE);
      if (!mm) continue;
      const per = unitTsp(mm[2]);
      if (!isFinite(per) || /^(ml|milliliters?)$/i.test(mm[2])) continue;
      let amt = p.amount > 0 ? p.amount : (mm[1] ? parseQty(mm[1]) : 1);
      if (!(amt > 0)) amt = 1;
      const gpt = p.gramWeight / (amt * per);
      if (!(gpt > 0)) continue;
      const len = text.length;
      if (!best || len < best.len) best = { gpt, len };
    }
    return best ? best.gpt : null;
  }

  // Combine a per-100 g carb figure with whatever measure data exists.
  // Returns { carbsPerTsp, estimate, basis }.
  function carbsPerTspFrom(c100, opts) {
    opts = opts || {};
    const c = c100 / 100;
    if (opts.gramsPerTsp > 0) return { carbsPerTsp: c * opts.gramsPerTsp, estimate: false, basis: 'measure' };
    if (opts.per100ml) return { carbsPerTsp: c * ML_PER_TSP, estimate: false, basis: 'ml' };
    // No volume data: assume 1 g per mL (water). This is an estimate and is flagged as one.
    return { carbsPerTsp: c * ML_PER_TSP, estimate: true, basis: 'density' };
  }

  function carbsFromNutrients(list) {
    if (!Array.isArray(list)) return null;
    let byDiff = null, other = null;
    for (const n of list) {
      if (!n) continue;
      const nu = n.nutrient || {};
      const id = n.nutrientId != null ? n.nutrientId : (nu.id != null ? nu.id : null);
      const num = String(n.nutrientNumber != null ? n.nutrientNumber : (nu.number != null ? nu.number : (typeof n.number !== 'object' ? n.number : '')));
      const name = String(n.nutrientName || nu.name || n.name || '');
      const val = n.value != null ? n.value : (n.amount != null ? n.amount : null);
      if (val == null || !isFinite(val)) continue;
      if (id === 1005 || num === '205') byDiff = +val;
      else if (/^carbohydrate/i.test(name) && other == null) other = +val;
    }
    return byDiff != null ? byDiff : other;
  }

  // USDA /food/{id} detail -> candidate food for the amount screen, or null.
  function foodFromUsdaDetail(d) {
    if (!d || typeof d !== 'object') return null;
    let c100 = carbsFromNutrients(d.foodNutrients);
    const su = String(d.servingSizeUnit || '').toLowerCase();
    const isMlUnit = su === 'ml' || su === 'mlt';
    if (c100 == null && d.labelNutrients && d.labelNutrients.carbohydrates && d.servingSize > 0) {
      c100 = d.labelNutrients.carbohydrates.value / d.servingSize * 100;
    }
    if (c100 == null) return null;
    let gpt = gramsPerTspFromPortions(d.foodPortions);
    if (gpt == null && d.householdServingFullText) {
      const h = parseHousehold(d.householdServingFullText);
      if (h) {
        const g = isMlUnit ? null : (d.servingSize > 0 && (su === 'g' || su === 'grm') ? d.servingSize : h.grams);
        if (g > 0) gpt = g / h.tsp;
      }
    }
    const r = carbsPerTspFrom(c100, { gramsPerTsp: gpt, per100ml: isMlUnit });
    return { carbsPerTsp: round4(r.carbsPerTsp), estimate: r.estimate, c100 };
  }

  // Open Food Facts product -> candidate food, or null.
  function foodFromOff(p) {
    if (!p || !p.nutriments) return null;
    const c100 = parseFloat(p.nutriments.carbohydrates_100g);
    if (!isFinite(c100)) return null;
    const h = parseHousehold(p.serving_size);
    let gpt = null, per100ml = false;
    if (h) {
      if (h.isMl) per100ml = true;
      else if (h.grams > 0) gpt = h.grams / h.tsp;
    }
    const r = carbsPerTspFrom(c100, { gramsPerTsp: gpt, per100ml });
    return { carbsPerTsp: round4(r.carbsPerTsp), estimate: r.estimate, c100 };
  }

  /* ---------- state ---------- */
  function emptyState() {
    return {
      app: 'carb-tracker', version: 1,
      entries: [], tombstones: {},
      favorites: [], recents: [], combos: [], customFoods: [],
      settings: { goal: null, usdaKey: '', lastUnit: 'cup' },
      metaUpdated: 0,
    };
  }

  const str = (x, max) => (typeof x === 'string' ? x : String(x == null ? '' : x)).slice(0, max || 200);
  const num = (x, d) => (typeof x === 'number' && isFinite(x) ? x : d);

  function cleanFood(f) {
    if (!f || typeof f !== 'object') return null;
    const name = str(f.name, 160).trim();
    if (!name || !(f.carbsPerTsp >= 0) || !isFinite(f.carbsPerTsp)) return null;
    return { id: str(f.id || (str(f.source, 40) + ':' + name), 200), name, source: str(f.source, 60), brand: str(f.brand, 100), carbsPerTsp: round4(f.carbsPerTsp), estimate: !!f.estimate };
  }
  function cleanEntry(e) {
    if (!e || typeof e !== 'object') return null;
    if (!isDayKey(e.day) || !MEAL_IDS.includes(e.meal) || !UNITS.includes(e.unit)) return null;
    if (!(e.amount > 0) || !isFinite(e.amount) || !(e.carbs >= 0) || !isFinite(e.carbs)) return null;
    const name = str(e.name, 160).trim();
    if (!name) return null;
    const id = str(e.id, 80);
    if (!id) return null;
    return {
      id, day: e.day, meal: e.meal, name, source: str(e.source, 60),
      carbsPerTsp: num(e.carbsPerTsp, 0) >= 0 ? num(e.carbsPerTsp, 0) : 0,
      estimate: !!e.estimate, edited: !!e.edited,
      amount: e.amount, unit: e.unit, carbs: round1(e.carbs),
      created: num(e.created, 0), updated: num(e.updated, 0),
    };
  }
  function cleanCombo(c) {
    if (!c || typeof c !== 'object') return null;
    const name = str(c.name, 80).trim();
    const items = (Array.isArray(c.items) ? c.items : []).map(i => {
      if (!i || !UNITS.includes(i.unit) || !(i.amount > 0) || !(i.carbs >= 0)) return null;
      const nm = str(i.name, 160).trim();
      return nm ? { name: nm, source: str(i.source, 60), carbsPerTsp: num(i.carbsPerTsp, 0), estimate: !!i.estimate, edited: !!i.edited, amount: i.amount, unit: i.unit, carbs: round1(i.carbs) } : null;
    }).filter(Boolean);
    if (!name || !items.length) return null;
    return { id: str(c.id, 80) || ('c' + Math.random().toString(36).slice(2)), name, items };
  }

  // Accept anything (a parsed backup, the folder file) and return a safe state, or throw.
  function sanitizeState(raw) {
    if (!raw || typeof raw !== 'object' || raw.app !== 'carb-tracker') throw new Error('This is not a Carb Tracker backup.');
    const s = emptyState();
    s.entries = (Array.isArray(raw.entries) ? raw.entries : []).map(cleanEntry).filter(Boolean);
    if (raw.tombstones && typeof raw.tombstones === 'object') {
      for (const k of Object.keys(raw.tombstones)) {
        if (typeof raw.tombstones[k] === 'number' && isFinite(raw.tombstones[k])) s.tombstones[str(k, 80)] = raw.tombstones[k];
      }
    }
    s.favorites = (Array.isArray(raw.favorites) ? raw.favorites : []).map(cleanFood).filter(Boolean).slice(0, 200);
    s.recents = (Array.isArray(raw.recents) ? raw.recents : []).map(cleanFood).filter(Boolean).slice(0, 12);
    s.customFoods = (Array.isArray(raw.customFoods) ? raw.customFoods : []).map(cleanFood).filter(Boolean).slice(0, 500);
    s.combos = (Array.isArray(raw.combos) ? raw.combos : []).map(cleanCombo).filter(Boolean).slice(0, 100);
    const st = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    s.settings.goal = st.goal > 0 && isFinite(st.goal) ? Math.round(st.goal) : null;
    s.settings.usdaKey = /^[A-Za-z0-9]{0,80}$/.test(st.usdaKey || '') ? (st.usdaKey || '') : '';
    s.settings.lastUnit = UNITS.includes(st.lastUnit) ? st.lastUnit : 'cup';
    s.metaUpdated = num(raw.metaUpdated, 0);
    return s;
  }

  function prune(state, today, now) {
    const oldest = oldestKept(today);
    state.entries = state.entries.filter(e => e.day >= oldest);
    const cutoff = (now || Date.now()) - 90 * 86400000;
    for (const k of Object.keys(state.tombstones)) if (state.tombstones[k] < cutoff) delete state.tombstones[k];
    return state;
  }

  // Merge two states. Entries: newest `updated` wins per id; a tombstone newer than the entry removes it.
  // Favorites, recents, custom foods, combos and settings: the side with the newer metaUpdated wins.
  function mergeStates(a, b) {
    const out = emptyState();
    const tomb = Object.assign({}, a.tombstones);
    for (const k of Object.keys(b.tombstones)) tomb[k] = Math.max(tomb[k] || 0, b.tombstones[k]);
    const map = new Map();
    for (const e of a.entries.concat(b.entries)) {
      const cur = map.get(e.id);
      if (!cur || e.updated > cur.updated) map.set(e.id, e);
    }
    out.entries = [...map.values()].filter(e => !(tomb[e.id] > e.updated));
    out.tombstones = tomb;
    const meta = b.metaUpdated > a.metaUpdated ? b : a;
    out.favorites = meta.favorites; out.recents = meta.recents; out.customFoods = meta.customFoods;
    out.combos = meta.combos; out.settings = Object.assign({}, meta.settings);
    out.metaUpdated = Math.max(a.metaUpdated, b.metaUpdated);
    return out;
  }

  /* ---------- totals and trends ---------- */
  // Everything shown is whole grams per entry; totals add those whole-gram values so the page always adds up.
  function dayView(entries, day) {
    const meals = {};
    for (const m of MEALS) meals[m.id] = { entries: [], total: 0 };
    let total = 0;
    for (const e of entries) {
      if (e.day !== day) continue;
      meals[e.meal].entries.push(e);
      meals[e.meal].total += grams(e.carbs);
      total += grams(e.carbs);
    }
    for (const m of MEALS) meals[m.id].entries.sort((x, y) => x.created - y.created);
    return { meals, total };
  }
  function dayTotals(entries) {
    const t = {};
    for (const e of entries) t[e.day] = (t[e.day] || 0) + grams(e.carbs);
    return t;
  }
  function series(entries, today) {
    const t = dayTotals(entries);
    const out = [];
    for (let i = KEEP_DAYS - 1; i >= 0; i--) { const d = addDays(today, -i); out.push({ day: d, total: t[d] || 0, logged: d in t }); }
    return out;
  }
  // Calendar weeks (Sunday to Saturday, or Monday to Sunday when first is 1). Average of daily totals over days that have entries.
  function weeklyAverages(entries, today, first) {
    const oldest = oldestKept(today);
    const t = dayTotals(entries);
    const weeks = {};
    for (const d of Object.keys(t)) {
      if (d < oldest || d > today) continue;
      const w = weekStart(d, first);
      (weeks[w] = weeks[w] || []).push(t[d]);
    }
    return Object.keys(weeks).sort().reverse().map(w => ({
      start: w, end: addDays(w, 6), days: weeks[w].length,
      avg: Math.round(weeks[w].reduce((x, y) => x + y, 0) / weeks[w].length),
    }));
  }

  /* ---------- contrast (used by tests) ---------- */
  function luminance(hex) {
    const c = hex.replace('#', '').match(/../g).map(h => parseInt(h, 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrast(a, b) {
    const la = luminance(a), lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }

  return {
    TSP_PER, ML_PER_TSP, UNITS, MEALS, MEAL_IDS, KEEP_DAYS, FRACTIONS,
    dayKey, isDayKey, parseDayKey, addDays, oldestKept, weekStart, defaultMeal,
    amountToTsp, carbsFor, round1, round4, grams, formatAmount, splitAmount,
    parseQty, parseHousehold, gramsPerTspFromPortions, carbsPerTspFrom, carbsFromNutrients,
    foodFromUsdaDetail, foodFromOff,
    emptyState, sanitizeState, prune, mergeStates,
    dayView, dayTotals, series, weeklyAverages, contrast,
  };
});
