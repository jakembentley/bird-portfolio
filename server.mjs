// Local server: serves the public site at / and the admin panel at /admin.
// It listens on 127.0.0.1 only, so the admin panel is never reachable from
// other machines. The public site (the site/ folder) is plain static files.
import express from 'express';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { readJson, writeJson, dataPaths } from './lib/store.mjs';
import { importPhotos } from './lib/importer.mjs';
import { searchBirds, lookupBird } from './lib/lookup.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(ROOT, 'site');
const PATHS = dataPaths(SITE);
const REMOVED = path.join(ROOT, 'removed.json'); // ids you removed; the importer will not re-add them
const config = await readJson(path.join(ROOT, 'config.json'), {});
const PORT = Number(process.env.PORT || config.port || 4321);

if (process.argv.includes('--import-only')) {
  const res = await importPhotos({ sourceDir: config.sourceDir, siteDir: SITE, force: process.argv.includes('--force'), skipIds: new Set(await readJson(REMOVED, [])), log: console.log });
  console.log(`added ${res.added.length}, updated ${res.updated.length}, total ${res.total}`);
  if (res.missing.length) console.log(`no longer in source folder: ${res.missing.join(', ')}`);
  process.exit(0);
}

// ---------- validation ----------
class BadRequest extends Error {}
const str = (v, max, field) => {
  if (typeof v !== 'string') throw new BadRequest(`${field} must be text`);
  if (v.length > max) throw new BadRequest(`${field} is too long (max ${max})`);
  return v.trim();
};
const bool = (v, field) => {
  if (typeof v !== 'boolean') throw new BadRequest(`${field} must be true/false`);
  return v;
};
const strList = (v, maxItems, maxLen, field) => {
  if (!Array.isArray(v) || v.length > maxItems) throw new BadRequest(`${field} must be a list (max ${maxItems})`);
  return v.map((x) => str(x, maxLen, field)).filter(Boolean);
};

function cleanLocation(loc) {
  if (loc === null) return null;
  if (typeof loc !== 'object') throw new BadRequest('location must be an object or null');
  const lat = Number(loc.lat);
  const lng = Number(loc.lng);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) throw new BadRequest('latitude must be between -90 and 90');
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) throw new BadRequest('longitude must be between -180 and 180');
  return { name: str(loc.name ?? '', 200, 'location name'), lat: +lat.toFixed(6), lng: +lng.toFixed(6) };
}

function cleanPhotoPatch(body, species) {
  const out = {};
  if ('title' in body) out.title = str(body.title, 200, 'title');
  if ('notes' in body) out.notes = str(body.notes, 4000, 'notes');
  if ('featured' in body) out.featured = bool(body.featured, 'featured');
  if ('hidden' in body) out.hidden = bool(body.hidden, 'hidden');
  if ('location' in body) out.location = cleanLocation(body.location);
  if ('species' in body) {
    const key = str(body.species, 80, 'species');
    if (key && !species[key]) throw new BadRequest(`unknown species "${key}"`);
    out.species = key;
  }
  return out;
}

const SPECIES_TEXT = { common: 120, scientific: 120, family: 160, length: 60, wingspan: 60, weight: 60, status: 80, habitat: 600, diet: 600, summary: 1200 };
function cleanSpecies(body) {
  const out = {};
  for (const [k, max] of Object.entries(SPECIES_TEXT)) out[k] = str(body[k] ?? '', max, k);
  if (!out.common) throw new BadRequest('common name is required');
  out.facts = strList(body.facts ?? [], 20, 600, 'facts');
  out.aliases = strList(body.aliases ?? [], 20, 60, 'aliases').map((a) => a.toLowerCase());
  return out;
}

function cleanFormUrl(v) {
  const url = str(v, 200, 'contact form URL');
  if (url && !/^https:\/\/formspree\.io\/f\/[A-Za-z0-9]+$/.test(url)) throw new BadRequest('contact form URL must look like https://formspree.io/f/abcdwxyz');
  return url;
}

function cleanSite(body) {
  return {
    title: str(body.title ?? '', 120, 'title'),
    tagline: str(body.tagline ?? '', 240, 'tagline'),
    photographer: str(body.photographer ?? '', 120, 'photographer'),
    about: str(body.about ?? '', 4000, 'about'),
    contact: str(body.contact ?? '', 240, 'contact'),
    contactForm: cleanFormUrl(body.contactForm ?? ''),
  };
}

// Serialize writes so two quick saves can't interleave read-modify-write.
let queue = Promise.resolve();
const serial = (fn) => {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
};

// ---------- app ----------
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

// Only accept API writes from this server's own pages (blocks cross-site requests from other tabs).
app.use('/api', (req, res, next) => {
  if (req.method === 'GET') return next();
  const origin = req.get('origin');
  const host = req.get('host');
  if (origin && origin !== `http://${host}`) return res.status(403).json({ error: 'cross-origin request refused' });
  next();
});

const api = express.Router();

api.get('/data', async (_req, res) => {
  const [photos, species, site] = await Promise.all([readJson(PATHS.photos, []), readJson(PATHS.species, {}), readJson(PATHS.site, {})]);
  res.json({ photos, species, site, sourceDir: config.sourceDir });
});

// Patch one or more photos: { ids: [...], patch: {...} }
api.patch('/photos', (req, res, next) =>
  serial(async () => {
    const { ids, patch } = req.body || {};
    if (!Array.isArray(ids) || !ids.length) throw new BadRequest('ids must be a non-empty list');
    const species = await readJson(PATHS.species, {});
    const clean = cleanPhotoPatch(patch || {}, species);
    const photos = await readJson(PATHS.photos, []);
    const wanted = new Set(ids);
    const hits = photos.filter((p) => wanted.has(p.id));
    if (hits.length !== wanted.size) throw new BadRequest('one or more photos not found');
    for (const p of hits) Object.assign(p, clean);
    await writeJson(PATHS.photos, photos);
    res.json({ photos: hits });
  }).catch(next),
);

// Remove photos from the site: deletes them from photos.json and deletes the web-sized
// copies. The original files in your source folder are never touched.
api.post('/photos/remove', (req, res, next) =>
  serial(async () => {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || !ids.length || !ids.every((x) => typeof x === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(x))) throw new BadRequest('ids must be a list of photo ids');
    const photos = await readJson(PATHS.photos, []);
    const gone = new Set(ids.filter((id) => photos.some((p) => p.id === id)));
    if (!gone.size) throw new BadRequest('photos not found');
    await writeJson(PATHS.photos, photos.filter((p) => !gone.has(p.id)));
    const removed = new Set(await readJson(REMOVED, []));
    for (const id of gone) {
      removed.add(id);
      await fs.rm(path.join(SITE, 'photos', id + '.jpg'), { force: true });
      await fs.rm(path.join(SITE, 'thumbs', id + '.jpg'), { force: true });
    }
    await writeJson(REMOVED, [...removed].sort());
    res.json({ removed: [...gone] });
  }).catch(next),
);

api.put('/species/:key', (req, res, next) =>
  serial(async () => {
    const key = req.params.key;
    if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(key)) throw new BadRequest('species id must be lowercase letters, numbers and dashes');
    const species = await readJson(PATHS.species, {});
    species[key] = cleanSpecies(req.body || {});
    await writeJson(PATHS.species, species);
    res.json({ key, species: species[key] });
  }).catch(next),
);

api.delete('/species/:key', (req, res, next) =>
  serial(async () => {
    const key = req.params.key;
    const photos = await readJson(PATHS.photos, []);
    const used = photos.filter((p) => p.species === key).length;
    if (used) throw new BadRequest(`${used} photo(s) still use this species; reassign them first`);
    const species = await readJson(PATHS.species, {});
    delete species[key];
    await writeJson(PATHS.species, species);
    res.json({ ok: true });
  }).catch(next),
);

api.put('/site', (req, res, next) =>
  serial(async () => {
    const site = cleanSite(req.body || {});
    await writeJson(PATHS.site, site);
    res.json(site);
  }).catch(next),
);

api.post('/import', (req, res, next) =>
  serial(async () => {
    if (!config.sourceDir) throw new BadRequest('set "sourceDir" in config.json first');
    await fs.access(config.sourceDir).catch(() => {
      throw new BadRequest(`source folder not found: ${config.sourceDir}`);
    });
    const result = await importPhotos({ sourceDir: config.sourceDir, siteDir: SITE, force: !!req.body?.force, skipIds: new Set(await readJson(REMOVED, [])) });
    res.json(result);
  }).catch(next),
);

api.get('/lookup', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 100);
    const title = String(req.query.title || '').trim().slice(0, 200);
    if (title) return res.json(await lookupBird(title));
    if (q.length < 2) throw new BadRequest('type at least 2 characters');
    res.json({ results: await searchBirds(q) });
  } catch (err) {
    if (err instanceof BadRequest) return next(err);
    res.status(502).json({ error: `Couldn't reach Wikipedia: ${err.message}` });
  }
});

app.use('/api', api);
app.use('/admin', express.static(path.join(ROOT, 'admin')));
app.use(express.static(SITE));

app.use((err, _req, res, _next) => {
  if (err instanceof BadRequest) return res.status(400).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: 'server error, see terminal' });
});

app.listen(PORT, '127.0.0.1', () => {
  console.log(`Portfolio:   http://localhost:${PORT}/`);
  console.log(`Admin panel: http://localhost:${PORT}/admin/`);
});
