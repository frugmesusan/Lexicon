// Runs on GitHub (see .github/workflows/fetch-paintings.yml). Saves public-domain paintings from the
// Art Institute of Chicago into jigsaw/paintings/ so the app never needs to reach the museum.
// HIRES=1 instead downloads a large copy of every painting already in the manifest into OUT/hi/.
import { mkdir, writeFile, readFile } from 'node:fs/promises';

const API = 'https://api.artic.edu/api/v1';
const OUT = process.env.OUT || 'jigsaw/paintings';
const WIDTHS = (process.env.WIDTHS || '1686,843').split(',').map(Number);
const PER = Number(process.env.PER || 1);
const WANT = Number(process.env.WANT || 12);
const HEAD = { 'User-Agent': 'LexiconJigsaw/1.0 (personal use; github.com/frugmesusan/Lexicon)', 'AIC-User-Agent': 'LexiconJigsaw (github.com/frugmesusan/Lexicon)' };
const QUERIES = ['Claude Monet', 'Vincent van Gogh', 'Pierre-Auguste Renoir', 'Paul Cezanne', 'Edgar Degas', 'Georges Seurat', 'Paul Gauguin', 'Henri Rousseau', 'J. M. W. Turner', 'John Constable', 'Gustave Caillebotte', 'Camille Pissarro', 'Berthe Morisot', 'Edouard Manet', 'Winslow Homer', 'Mary Cassatt', 'Henri de Toulouse-Lautrec', 'Alfred Sisley'];
const FIELDS = 'id,title,artist_title,date_display,image_id,artwork_type_title,is_public_domain,thumbnail';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url, tries = 3) {
  let err;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: HEAD });
      if (r.status === 429) { await sleep(5000); continue; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r;
    } catch (e) { err = e; await sleep(1500); }
  }
  throw err;
}
const ok = (a, used) => a && a.is_public_domain === true && a.artwork_type_title === 'Painting' && a.image_id && !used.has(a.id) &&
  (!a.thumbnail || !a.thumbnail.width || (a.thumbnail.width / a.thumbnail.height > 0.55 && a.thumbnail.width / a.thumbnail.height < 2.0));

if (process.env.HIRES) {
  const list = JSON.parse(await readFile(`${OUT}/manifest.json`, 'utf8'));
  await mkdir(`${OUT}/hi`, { recursive: true });
  const { access } = await import('node:fs/promises');
  let n = 0;
  for (const m of list) {
    const dest = `${OUT}/hi/${m.file}`;
    try { await access(dest); continue; } catch { /* not there yet */ }
    try {
      const meta = await (await get(`${API}/artworks/${m.id}?fields=image_id`)).json();
      const iid = meta.data && meta.data.image_id, iiif = (meta.config && meta.config.iiif_url) || 'https://www.artic.edu/iiif/2';
      if (!iid) { console.log('no image id', m.id); continue; }
      let buf;
      for (const w of WIDTHS) {
        try { buf = Buffer.from(await (await get(`${iiif}/${iid}/full/${w},/0/default.jpg`)).arrayBuffer()); if (buf.length > 20000) break; } catch (e) { console.log('image', m.id, w, e.message); }
      }
      if (!buf) continue;
      await writeFile(dest, buf); n++;
      console.log('hires', m.file, `(${Math.round(buf.length / 1024)} KB)`);
    } catch (e) { console.log('failed', m.id, e.message); }
    await sleep(1000);
  }
  console.log('hires saved', n);
  process.exit(0);
}

let manifest = [];
try { manifest = JSON.parse(await readFile(`${OUT}/manifest.json`, 'utf8')); } catch { /* first run */ }
const used = new Set(manifest.map((m) => m.id));
const artistCount = new Map();
for (const m of manifest) artistCount.set(m.artist, (artistCount.get(m.artist) || 0) + 1);
await mkdir(OUT, { recursive: true });

for (const q of PER > 1 ? [...QUERIES, ...QUERIES] : QUERIES) {
  if (manifest.length >= WANT) break;
  let json;
  try {
    const u = `${API}/artworks/search?q=${encodeURIComponent(q)}&query[term][is_public_domain]=true&fields=${FIELDS}&limit=60`;
    json = await (await get(u)).json();
  } catch (e) { console.log('search failed', q, e.message); continue; }
  const iiif = (json.config && json.config.iiif_url) || 'https://www.artic.edu/iiif/2';
  const last = q.split(' ').pop().toLowerCase();
  const pick = (json.data || []).find((a) => ok(a, used) && (artistCount.get(a.artist_title) || 0) < PER && (a.artist_title || '').toLowerCase().includes(last));
  if (!pick) { console.log('no match for', q); continue; }
  let buf;
  for (const w of WIDTHS) {
    try { buf = Buffer.from(await (await get(`${iiif}/${pick.image_id}/full/${w},/0/default.jpg`)).arrayBuffer()); break; }
    catch (e) { console.log('image', pick.id, w, e.message); }
  }
  if (!buf || buf.length < 20000) { console.log('skip', pick.id); continue; }
  const file = `${pick.id}.jpg`;
  await writeFile(`${OUT}/${file}`, buf);
  manifest.push({ id: pick.id, title: pick.title || 'Untitled', artist: pick.artist_title || 'Unknown artist', date: pick.date_display || '', file });
  used.add(pick.id); artistCount.set(pick.artist_title, (artistCount.get(pick.artist_title) || 0) + 1);
  console.log('saved', file, '-', pick.title, '-', pick.artist_title, `(${Math.round(buf.length / 1024)} KB)`);
  await sleep(1200);
}
await writeFile(`${OUT}/manifest.json`, JSON.stringify(manifest, null, 1) + '\n');
console.log('total', manifest.length);
if (manifest.length < 1) process.exit(1);
