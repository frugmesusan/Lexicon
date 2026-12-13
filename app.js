(() => {
  'use strict';

  // ---------- Config ----------
  const SCHEMES = {
    smoke:    { name: 'Smoke and Ink', colors: ['#3E4C6D', '#2F5D5A', '#4F3B5C', '#6B2E35', '#46583A', '#3A3F47'] },
    midnight: { name: 'Midnight',      colors: ['#1F2F4A', '#2C4466', '#34506E', '#3B5B7A', '#24384F'] },
    forest:   { name: 'Forest Smoke',  colors: ['#2E4A3F', '#3D5A45', '#2F5550', '#4A5A3A', '#34473F'] },
    plum:     { name: 'Bruised Plum',  colors: ['#3B2C4A', '#4E3A5E', '#5A3D5C', '#3F3557', '#523A4F'] },
    ember:    { name: 'Ember',         colors: ['#5C2A2E', '#6B3235', '#5A2F3F', '#4D2B2B', '#6A3A2E'] },
  };
  const LEVELS = {
    easy:   { label: 'Easy',   size: 10, count: 9 },
    medium: { label: 'Medium', size: 12, count: 12 },
    hard:   { label: 'Hard',   size: 14, count: 15 },
  };
  const ALPHA = 0.86; // translucency of found-word highlights
  const DIRS = [[0, 1], [1, 0], [1, 1], [-1, 1], [0, -1], [-1, 0], [-1, -1], [1, -1]];
  // Filler letters weighted by English frequency so the grid doesn't give words away.
  const FILL = 'EEEEEEEEEEEETTTTTTTTTAAAAAAAAOOOOOOOIIIIIIINNNNNNNSSSSSSHHHHHRRRRRRDDDDLLLLCCCUUUMMMWWFFGGYYPPBBVKJXQZ';

  // ---------- Storage (fails safely) ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem('lexicon.' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('lexicon.' + k, JSON.stringify(v)); } catch (e) {} },
  };

  // GRE words plus rare literary words, mixed into one pool. Rare words are tagged for the popup label.
  const GRE_WORDS = parseWords(window.LEXICON_WORDS || '');
  const RARE_WORDS = parseWords(window.LEXICON_RARE || '').map(w => Object.assign(w, { rare: true }));
  // "My words" come from the owner's own reading. They win over the other lists when a word is in both.
  const MINE_WORDS = parseWords(window.LEXICON_MINE || '').map(w => Object.assign(w, { mine: true }));
  const BUILTIN = (() => {
    const map = new Map();
    RARE_WORDS.forEach(w => map.set(w.word, w));
    GRE_WORDS.forEach(w => map.set(w.word, w));
    MINE_WORDS.forEach(w => map.set(w.word, w));
    return [...map.values()];
  })();
  // Example sentences: word -> [s1..s5]. Shown one per popup open, cycling so none repeats until all have been seen.
  const USE = (() => {
    const map = new Map();
    String(window.LEXICON_USE || '').split('\n').forEach(line => {
      const p = line.split('|');
      if (p.length > 1 && p[0].trim()) map.set(p[0].trim().toUpperCase(), p.slice(1).map(x => x.trim()).filter(Boolean));
    });
    return map;
  })();
  let useIdx = store.get('useIdx', {});     // word -> index of the next sentence to show
  function nextUse(word) {
    const list = USE.get(word.toUpperCase());
    if (!list || !list.length) return null;
    const key = word.toUpperCase();
    let i = useIdx[key];
    if (typeof i !== 'number' || i < 0) i = Math.floor(Math.random() * list.length);
    i = i % list.length;
    useIdx[key] = (i + 1) % list.length;
    store.set('useIdx', useIdx);
    return list[i];
  }
  function renderUse(el, sentence, word) {
    el.textContent = '';
    if (!sentence) { el.hidden = true; return; }
    const re = new RegExp('\\b' + word.replace(/[^a-z]/gi, '') + '\\b', 'i');
    const m = re.exec(sentence);
    if (m) {
      el.appendChild(document.createTextNode(sentence.slice(0, m.index)));
      const b = document.createElement('b');
      b.textContent = m[0];
      el.appendChild(b);
      el.appendChild(document.createTextNode(sentence.slice(m.index + m[0].length)));
    } else {
      el.textContent = sentence;
    }
    el.hidden = false;
  }
  let settings = Object.assign({ level: 'medium', scheme: 'smoke' }, store.get('settings', {}));
  if (!LEVELS[settings.level]) settings.level = 'medium';
  if (!SCHEMES[settings.scheme]) settings.scheme = 'smoke';
  let learned = store.get('learned', {});   // word -> { def, date }
  let custom = store.get('custom', []);     // [{ word, def }]
  let puzzle = store.get('puzzle', null);

  function parseWords(txt) {
    const out = [], seen = new Set();
    txt.split('\n').forEach(line => {
      const i = line.indexOf('|');
      if (i < 0) return;
      const word = line.slice(0, i).trim().toLowerCase();
      const def = line.slice(i + 1).trim();
      if (!/^[a-z]{4,14}$/.test(word) || !def || seen.has(word)) return;
      seen.add(word);
      out.push({ word, def });
    });
    return out;
  }
  function allWords() {
    const map = new Map();
    BUILTIN.forEach(w => map.set(w.word, w));
    custom.forEach(w => map.set(w.word, w));
    return [...map.values()];
  }

  const rand = n => Math.floor(Math.random() * n);
  function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  // ---------- Puzzle generation ----------
  // The range of start rows or columns where a word of this length fits going in direction d.
  const startRange = (d, len, size) => d > 0 ? [0, size - len] : d < 0 ? [len - 1, size - 1] : [0, size - 1];
  // To keep the finished grid looking like a random jumble, every legal spot for a word is
  // scored and the least patterned one wins. A spot costs more for each letter that lies
  // alongside another word on the same line (stripes), for touching other words at all
  // (clumps), for repeating a direction already used, and for running straight instead of
  // diagonal. A little random noise keeps puzzles from looking alike.
  const axisOf = (dr, dc) => (dr < 0 || (dr === 0 && dc < 0)) ? (-dr) * 3 - dc : dr * 3 + dc;
  function tryPlace(grid, own, placed, W, size) {
    const len = W.length, used = {};
    placed.forEach(p => { const k = p.dr + ',' + p.dc; used[k] = (used[k] || 0) + 1; });
    let best = null;
    for (const [dr, dc] of DIRS) {
      const [rLo, rHi] = startRange(dr, len, size), [cLo, cHi] = startRange(dc, len, size);
      if (rHi < rLo || cHi < cLo) continue;
      const axis = axisOf(dr, dc);
      const base = (used[dr + ',' + dc] || 0) * 6 + (dr && dc ? 0 : 5);
      for (let r0 = rLo; r0 <= rHi; r0++) for (let c0 = cLo; c0 <= cHi; c0++) {
        let cost = base + Math.random() * 4, ok = true;
        for (let i = 0; i < len; i++) {
          const ch = grid[r0 + dr * i][c0 + dc * i];
          if (ch && ch !== W[i]) { ok = false; break; }
          if (ch) cost -= 1;
        }
        if (!ok || (best && cost >= best.cost + 4)) continue;
        for (let i = 0; i < len; i++) {
          const r = r0 + dr * i, c = c0 + dc * i;
          for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
            const R = r + a, C = c + b;
            if ((!a && !b) || R < 0 || C < 0 || R >= size || C >= size) continue;
            for (const j of own[R][C]) {
              if (own[r][c].includes(j)) continue;
              cost += axisOf(placed[j].dr, placed[j].dc) === axis ? 6 : 1;
            }
          }
        }
        if (!best || cost < best.cost) best = { cost, r0, c0, dr, dc };
      }
    }
    if (!best) return null;
    const { r0, c0, dr, dc } = best, idx = placed.length;
    for (let i = 0; i < len; i++) {
      grid[r0 + dr * i][c0 + dc * i] = W[i];
      own[r0 + dr * i][c0 + dc * i].push(idx);
    }
    return { r0, c0, dr, dc, len };
  }

  // Counts letters that sit right next to another word running the same way (a visible stripe).
  function stripeScore(own, placed, size) {
    let n = 0;
    placed.forEach((p, i) => {
      const axis = axisOf(p.dr, p.dc);
      for (let k = 0; k < p.len; k++) {
        const r = p.r0 + p.dr * k, c = p.c0 + p.dc * k;
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
          const R = r + a, C = c + b;
          if ((!a && !b) || R < 0 || C < 0 || R >= size || C >= size) continue;
          for (const j of own[R][C]) if (j !== i && !own[r][c].includes(j) && axisOf(placed[j].dr, placed[j].dc) === axis) n++;
        }
      }
    });
    return n;
  }

  function generate(levelKey) {
    const L = LEVELS[levelKey];
    const size = L.size;
    const pool = allWords().filter(w => w.word.length <= size);
    const fresh = shuffle(pool.filter(w => !learned[w.word]));
    const old = shuffle(pool.filter(w => learned[w.word]));
    let best = null;
    for (let attempt = 0; attempt < 20; attempt++) {
      const order = attempt === 0 ? fresh.concat(old) : shuffle(fresh).concat(shuffle(old));
      const first = order.slice(0, L.count).sort((a, b) => b.word.length - a.word.length);
      const queue = first.concat(order.slice(L.count));
      const grid = Array.from({ length: size }, () => Array(size).fill(''));
      const own = Array.from({ length: size }, () => Array.from({ length: size }, () => []));
      const placed = [];
      for (const w of queue) {
        if (placed.length >= L.count) break;
        const W = w.word.toUpperCase();
        if (placed.some(p => p.word.includes(W) || W.includes(p.word))) continue;
        const pos = tryPlace(grid, own, placed, W, size);
        if (pos) placed.push(Object.assign({ word: W, def: w.def, rare: !!w.rare, mine: !!w.mine }, pos));
      }
      const score = stripeScore(own, placed, size);
      if (!best || placed.length > best.placed.length || (placed.length === best.placed.length && score < best.score)) best = { grid, placed, score };
      // Build at least 6 full puzzles and keep the one with the fewest side-by-side words.
      if (attempt >= 5 && best.placed.length >= L.count) break;
    }
    const grid = best.grid.map(row => row.map(ch => ch || FILL[rand(FILL.length)]).join(''));
    return {
      level: levelKey, size, grid,
      words: shuffle(best.placed).map(p => ({ word: p.word, def: p.def, rare: p.rare, mine: p.mine, found: false, path: null, ci: -1 })),
    };
  }

  function validPuzzle(p) {
    return p && LEVELS[p.level] && Array.isArray(p.grid) && p.grid.length === p.size && Array.isArray(p.words) && p.words.length;
  }

  // ---------- Elements ----------
  const $ = id => document.getElementById(id);
  const board = $('board'), letters = $('letters'), svg = $('pills'), foundLayer = $('foundLayer'), selLine = $('selLine');
  const SVGNS = 'http://www.w3.org/2000/svg';
  let cell = 30;
  // Matches the CSS two-column breakpoint (iPhone Duo unfolded in landscape, iPad).
  const WIDE = window.matchMedia('(min-width: 760px) and (min-aspect-ratio: 5/4)');
  let sel = null;

  // ---------- Rendering ----------
  function colorFor(ci) { const c = SCHEMES[settings.scheme].colors; return c[ci % c.length]; }
  function rgba(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
  }
  function pathCells(p) { const out = []; for (let i = 0; i < p.len; i++) out.push([p.r0 + p.dr * i, p.c0 + p.dc * i]); return out; }

  function buildLetters() {
    letters.innerHTML = '';
    for (let r = 0; r < puzzle.size; r++) {
      for (let c = 0; c < puzzle.size; c++) {
        const s = document.createElement('span');
        s.textContent = puzzle.grid[r][c];
        letters.appendChild(s);
      }
    }
  }

  function layout() {
    const size = puzzle.size;
    const app = document.querySelector('.app');
    const vw = app.clientWidth, vh = window.innerHeight;
    let avail;
    if (WIDE.matches) {
      // Board takes the full height; width is whatever the word column leaves.
      const cs = getComputedStyle(document.body);
      const safe = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      const sideW = document.querySelector('.side').getBoundingClientRect().width;
      const byHeight = vh - safe - 12 - 24 - 18;
      const byWidth = vw - 48 - 28 - sideW - 18;
      avail = Math.min(byHeight, byWidth);
    } else {
      avail = Math.min(vw - 32 - 18, 640);
    }
    const root = document.documentElement;
    const apply = c => {
      cell = c;
      const W = cell * size;
      board.style.width = W + 'px';
      board.style.height = W + 'px';
      letters.style.gridTemplateColumns = `repeat(${size}, ${cell}px)`;
      letters.style.gridTemplateRows = `repeat(${size}, ${cell}px)`;
      letters.style.fontSize = Math.round(cell * 0.5) + 'px';
      svg.setAttribute('width', W);
      svg.setAttribute('height', W);
      svg.setAttribute('viewBox', `0 0 ${W} ${W}`);
    };
    const ideal = Math.max(18, Math.min(64, Math.floor(avail / size)));

    // Try independent scrolling: lock the page and let only the word list scroll.
    // If the list would be too short to use, shrink the board a little (portrait only).
    // If letters would drop below 22 points, fall back to normal page scrolling.
    const MIN_LIST = WIDE.matches ? 130 : 160, MIN_CELL = 22;
    const clues = $('clues'), done = $('done');
    const listRoom = () => clues.getBoundingClientRect().height;
    const needsScroll = () => clues.scrollHeight > clues.clientHeight + 1;
    root.classList.add('fit');
    apply(ideal);
    let room = listRoom();
    if (needsScroll() && room < MIN_LIST) {
      const smaller = Math.floor((ideal * size - (MIN_LIST - room)) / size);
      // Never shrink the board just because the finished-puzzle card appeared.
      if (!WIDE.matches && smaller >= MIN_CELL && !done.classList.contains('show')) {
        apply(smaller);
      } else {
        root.classList.remove('fit');
        apply(ideal);
      }
    }
    drawFound();
    drawSel();
  }

  function setLine(el, p) {
    const x1 = (p.c0 + 0.5) * cell, y1 = (p.r0 + 0.5) * cell;
    const x2 = (p.c0 + p.dc * (p.len - 1) + 0.5) * cell, y2 = (p.r0 + p.dr * (p.len - 1) + 0.5) * cell;
    el.setAttribute('x1', x1); el.setAttribute('y1', y1);
    el.setAttribute('x2', x2); el.setAttribute('y2', y2);
    el.setAttribute('stroke-width', cell * 0.8);
  }

  function drawFound(animateWord) {
    foundLayer.innerHTML = '';
    const on = new Set();
    puzzle.words.filter(w => w.found).forEach(w => {
      const ln = document.createElementNS(SVGNS, 'line');
      setLine(ln, w.path);
      ln.setAttribute('stroke', colorFor(w.ci));
      ln.setAttribute('stroke-linecap', 'round');
      ln.style.opacity = (w === animateWord) ? 0 : ALPHA;
      foundLayer.appendChild(ln);
      if (w === animateWord) requestAnimationFrame(() => requestAnimationFrame(() => { ln.style.opacity = ALPHA; }));
      pathCells(w.path).forEach(([r, c]) => on.add(r * puzzle.size + c));
    });
    [...letters.children].forEach((s, i) => s.classList.toggle('on', on.has(i)));
  }

  function drawSel() {
    if (!sel) { selLine.style.display = 'none'; return; }
    selLine.style.display = '';
    setLine(selLine, sel);
    selLine.setAttribute('stroke', 'rgba(58, 63, 71, 0.16)');
  }

  function renderClues() {
    const ul = $('clues');
    ul.innerHTML = '';
    puzzle.words.forEach(w => {
      // Clue is the word. Found words open their definition when tapped.
      const li = document.createElement('li');
      if (w.found) li.className = 'found';
      const txt = document.createElement('div');
      const chip = document.createElement('span');
      chip.className = 'word';
      chip.textContent = w.word.toLowerCase();
      if (w.found) chip.style.background = rgba(colorFor(w.ci), ALPHA);
      txt.appendChild(chip);
      li.appendChild(txt);
      if (w.found) {
        li.setAttribute('role', 'button');
        li.tabIndex = 0;
        li.setAttribute('aria-label', w.word.toLowerCase() + ', show definition');
        li.addEventListener('click', () => showDef(w));
      }
      ul.appendChild(li);
    });
  }

  function renderStatus() {
    const found = puzzle.words.filter(w => w.found).length;
    $('status').innerHTML = `<b>${LEVELS[puzzle.level].label}</b> ${found} of ${puzzle.words.length} found`;
    const complete = found === puzzle.words.length;
    $('done').classList.toggle('show', complete);
  }

  function renderAll() {
    buildLetters();
    renderClues();
    renderStatus();
    layout();
  }

  function newPuzzle() {
    puzzle = generate(settings.level);
    store.set('puzzle', puzzle);
    sel = null;
    renderAll();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ---------- Drag selection ----------
  function pointToCell(e) {
    const rect = board.getBoundingClientRect();
    return { r: (e.clientY - rect.top) / cell - 0.5, c: (e.clientX - rect.left) / cell - 0.5 };
  }
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  board.addEventListener('pointerdown', e => {
    if (puzzle.words.every(w => w.found)) return;
    e.preventDefault();
    try { board.setPointerCapture(e.pointerId); } catch (err) {}
    const p = pointToCell(e);
    const r0 = clamp(Math.round(p.r), 0, puzzle.size - 1), c0 = clamp(Math.round(p.c), 0, puzzle.size - 1);
    sel = { r0, c0, dr: 0, dc: 1, len: 1 };
    drawSel();
  });

  board.addEventListener('pointermove', e => {
    if (!sel) return;
    e.preventDefault();
    const p = pointToCell(e);
    const dy = p.r - sel.r0, dx = p.c - sel.c0;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) { sel.len = 1; drawSel(); return; }
    const idx = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
    const a = idx * Math.PI / 4;
    const dr = Math.round(Math.sin(a)), dc = Math.round(Math.cos(a));
    let steps = Math.round((dy * dr + dx * dc) / (dr * dr + dc * dc));
    steps = Math.max(0, steps);
    while (steps > 0) {
      const r = sel.r0 + dr * steps, c = sel.c0 + dc * steps;
      if (r >= 0 && r < puzzle.size && c >= 0 && c < puzzle.size) break;
      steps--;
    }
    sel.dr = dr; sel.dc = dc; sel.len = steps + 1;
    drawSel();
  });

  function endDrag() {
    if (!sel) return;
    const s = sel;
    sel = null;
    drawSel();
    if (s.len < 2) return;
    const str = pathCells(s).map(([r, c]) => puzzle.grid[r][c]).join('');
    const rev = str.split('').reverse().join('');
    const hit = puzzle.words.find(w => !w.found && (w.word === str || w.word === rev));
    if (!hit) return;
    hit.found = true;
    hit.path = s;
    hit.ci = puzzle.words.filter(w => w.found).length - 1;
    const key = hit.word.toLowerCase();
    if (!learned[key]) { learned[key] = { def: hit.def, date: new Date().toISOString() }; store.set('learned', learned); }
    store.set('puzzle', puzzle);
    drawFound(hit);
    renderClues();
    renderStatus();
    if (puzzle.words.every(w => w.found)) {
      $('doneText').textContent = `All ${puzzle.words.length} words are now in your learned list.`;
      layout(); // re-check room now that the finished card takes space
    }
    setTimeout(() => showDef(hit), 250);
  }

  // ---------- Definition popup ----------
  const defModal = $('defModal');
  function showDef(w) {
    $('defWord').textContent = w.word.toLowerCase();
    $('defWord').style.background = rgba(colorFor(w.ci), ALPHA);
    $('defText').textContent = w.def;
    renderUse($('defUse'), nextUse(w.word), w.word);
    const tag = $('defTag');
    tag.hidden = !(w.rare || w.mine);
    tag.textContent = w.mine ? 'My word' : 'Rare literary';
    tag.classList.toggle('mine', !!w.mine);
    defModal.classList.add('open');
    $('defClose').focus({ preventScroll: true });
  }
  function hideDef() {
    if (!defModal.classList.contains('open')) return;
    defModal.classList.remove('open');
    if (puzzle.words.every(w => w.found)) {
      setTimeout(() => $('done').scrollIntoView({ behavior: 'smooth', block: 'center' }), 150);
    }
  }
  $('defClose').addEventListener('click', hideDef);
  defModal.addEventListener('click', e => { if (e.target === defModal) hideDef(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hideDef(); });
  board.addEventListener('pointerup', endDrag);
  board.addEventListener('pointercancel', () => { sel = null; drawSel(); });

  // ---------- Sheets ----------
  const scrim = $('scrim');
  let openSheet = null;
  function open(sheet) {
    openSheet = sheet;
    sheet.classList.add('open');
    scrim.classList.add('open');
    document.body.style.overflow = 'hidden';
  }
  function close() {
    if (!openSheet) return;
    openSheet.classList.remove('open');
    scrim.classList.remove('open');
    document.body.style.overflow = '';
    openSheet = null;
  }
  scrim.addEventListener('click', close);
  document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', close));

  // Settings
  function renderSettings() {
    const seg = $('levelSeg');
    seg.innerHTML = '';
    Object.entries(LEVELS).forEach(([key, L]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', settings.level === key);
      b.innerHTML = `${L.label}<small>${L.size} x ${L.size}</small>`;
      b.addEventListener('click', () => { settings.level = key; store.set('settings', settings); renderSettings(); });
      seg.appendChild(b);
    });

    const list = $('schemeList');
    list.innerHTML = '';
    Object.entries(SCHEMES).forEach(([key, S]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'scheme';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', settings.scheme === key);
      const sw = S.colors.map(c => `<i style="background:${rgba(c, ALPHA)}"></i>`).join('');
      b.innerHTML = `<span class="check"></span><span class="name">${S.name}</span><span class="swatches">${sw}</span>`;
      b.addEventListener('click', () => {
        settings.scheme = key; store.set('settings', settings);
        renderSettings(); drawFound(); renderClues();
      });
      list.appendChild(b);
    });

    const cl = $('customList');
    cl.innerHTML = '';
    if (!custom.length) {
      cl.innerHTML = '<div class="empty">No words added yet.</div>';
    } else {
      custom.slice().sort((a, b) => a.word.localeCompare(b.word)).forEach(w => {
        const row = document.createElement('div');
        row.className = 'entry';
        const t = document.createElement('div');
        t.className = 'txt';
        const b = document.createElement('b'); b.textContent = w.word;
        const p = document.createElement('p'); p.textContent = w.def;
        t.append(b, p);
        const rm = document.createElement('button');
        rm.className = 'link-btn'; rm.type = 'button'; rm.textContent = 'Remove';
        rm.setAttribute('aria-label', 'Remove ' + w.word);
        rm.addEventListener('click', () => {
          custom = custom.filter(x => x.word !== w.word);
          store.set('custom', custom);
          renderSettings();
        });
        row.append(t, rm);
        cl.appendChild(row);
      });
    }
    $('aboutText').textContent = `${BUILTIN.length} words, mixed: ${MINE_WORDS.length} from your reading, plus GRE and rare literary words. ${custom.length} of your own. Your progress is stored on this device only.`;
  }

  $('addForm').addEventListener('submit', e => {
    e.preventDefault();
    const msg = $('addMsg');
    const word = $('newWord').value.trim().toLowerCase();
    const def = $('newDef').value.trim().replace(/\s+/g, ' ');
    msg.classList.remove('err');
    if (!/^[a-z]{4,14}$/.test(word)) { msg.textContent = 'Use letters only, 4 to 14 of them.'; msg.classList.add('err'); return; }
    if (!def) { msg.textContent = 'Add a definition.'; msg.classList.add('err'); return; }
    const existsBuiltin = BUILTIN.some(w => w.word === word);
    custom = custom.filter(x => x.word !== word).concat({ word, def });
    store.set('custom', custom);
    $('newWord').value = ''; $('newDef').value = '';
    msg.textContent = existsBuiltin ? `"${word}" was built in; your definition now replaces it.` : `Added "${word}".`;
    renderSettings();
  });

  $('openSettings').addEventListener('click', () => { renderSettings(); open($('settingsSheet')); });

  // Learned words
  function learnedEntries() {
    return Object.entries(learned).map(([word, v]) => ({ word, def: v.def, date: v.date })).sort((a, b) => a.word.localeCompare(b.word));
  }
  function renderLearned() {
    const q = $('learnedSearch').value.trim().toLowerCase();
    const all = learnedEntries();
    const items = q ? all.filter(e => e.word.includes(q) || e.def.toLowerCase().includes(q)) : all;
    $('learnedCount').textContent = all.length === 1 ? '1 word learned' : `${all.length} words learned`;
    $('exportBtn').disabled = !all.length;
    $('exportBtn').style.opacity = all.length ? 1 : .4;
    const list = $('learnedList');
    list.innerHTML = '';
    if (!items.length) {
      list.innerHTML = `<div class="empty">${all.length ? 'No matches.' : 'Words you find will collect here.'}</div>`;
      return;
    }
    items.forEach(e => {
      const row = document.createElement('div');
      row.className = 'entry';
      const t = document.createElement('div'); t.className = 'txt';
      const b = document.createElement('b'); b.textContent = e.word;
      const p = document.createElement('p'); p.textContent = e.def;
      const d = document.createElement('div'); d.className = 'date';
      d.textContent = 'Found ' + new Date(e.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
      t.append(b, p, d);
      row.appendChild(t);
      list.appendChild(row);
    });
  }
  $('learnedSearch').addEventListener('input', renderLearned);
  $('openLearned').addEventListener('click', () => { $('learnedSearch').value = ''; renderLearned(); open($('learnedSheet')); });

  $('exportBtn').addEventListener('click', async () => {
    const text = learnedEntries().map(e => `**${e.word}** - ${e.def}`).join('\n');
    if (!text) return;
    if (navigator.share) {
      try { await navigator.share({ title: 'Lexicon learned words', text }); return; }
      catch (err) { if (err && err.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(text); toast('Copied to clipboard'); }
    catch (err) { toast('Export is not available here'); }
  });

  // ---------- Misc ----------
  let toastTimer;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
  }

  $('newPuzzle').addEventListener('click', () => { newPuzzle(); checkForUpdate(); });
  $('doneNew').addEventListener('click', () => { newPuzzle(); checkForUpdate(); });
  let resizeTimer;
  // Folding, unfolding, and rotating all change the viewport; re-fit the board each time.
  const relayout = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(layout, 80); };
  window.addEventListener('resize', relayout);
  window.addEventListener('orientationchange', relayout);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', relayout);
  if (WIDE.addEventListener) WIDE.addEventListener('change', relayout);
  // Cancel a drag in progress if the screen changes size mid-gesture.
  window.addEventListener('resize', () => { if (sel) { sel = null; drawSel(); } });

  // ---------- Start ----------
  if (validPuzzle(puzzle)) renderAll(); else newPuzzle();

  // ---------- Updates ----------
  // New puzzle checks for a newer version. If one exists, the new service worker installs,
  // takes control, and the page reloads into it. The new puzzle is already saved, so it carries over.
  let swReg = null;
  function checkForUpdate() { if (swReg) swReg.update().catch(() => {}); }
  try { if (sessionStorage.getItem('lexicon.updated')) { sessionStorage.removeItem('lexicon.updated'); setTimeout(() => toast('Lexicon updated'), 400); } } catch (e) {}
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return; // first install: nothing to refresh
      reloading = true;
      try { sessionStorage.setItem('lexicon.updated', '1'); } catch (e) {}
      location.reload();
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => { swReg = r; }).catch(() => {});
  }
})();
