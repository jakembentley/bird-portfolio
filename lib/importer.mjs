// Imports edited photos from the source folder: makes web-sized copies,
// reads camera EXIF, and adds/updates entries in site/data/photos.json.
// Fields you edit in the admin panel (title, species, location, notes...) are
// never overwritten by a re-import.
import fs from 'fs/promises';
import path from 'path';
import sharp from 'sharp';
import exifr from 'exifr';
import { readJson, writeJson, dataPaths } from './store.mjs';

const FULL_PX = 2400;
const THUMB_PX = 900;

export const slugify = (name) =>
  name.replace(/\.jpe?g$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const pad = (n) => String(n).padStart(2, '0');
// exifr returns DateTimeOriginal as a local-time Date; keep it as local wall-clock time.
const localIso = (d) =>
  d instanceof Date && !isNaN(d)
    ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
    : null;

function formatShutter(sec) {
  if (!sec) return null;
  return sec >= 1 ? `${sec}s` : `1/${Math.round(1 / sec)}s`;
}

async function readCamera(file) {
  const e = (await exifr.parse(file, { tiff: true, exif: true, gps: true }).catch(() => null)) || {};
  const gps = Number.isFinite(e.latitude) && Number.isFinite(e.longitude) ? { lat: e.latitude, lng: e.longitude } : null;
  return {
    date: localIso(e.DateTimeOriginal),
    gps,
    camera: {
      body: e.Model || null,
      lens: e.LensModel || null,
      focalLength: e.FocalLength ? `${Math.round(e.FocalLength)}mm` : null,
      aperture: e.FNumber ? `f/${e.FNumber}` : null,
      shutter: formatShutter(e.ExposureTime),
      iso: e.ISO ? `ISO ${e.ISO}` : null,
    },
  };
}

// Match the filename against species keys and aliases, longest match first,
// so "white_throated_sparrow" wins over a shorter alias.
export function guessSpecies(filename, species) {
  const name = filename.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const candidates = [];
  for (const [key, s] of Object.entries(species)) {
    for (const alias of [key, ...(s.aliases || [])]) {
      candidates.push({ key, alias: alias.toLowerCase().replace(/[^a-z0-9]+/g, '-') });
    }
  }
  candidates.sort((a, b) => b.alias.length - a.alias.length);
  return candidates.find((c) => name.includes(c.alias))?.key || '';
}

async function render(src, id, siteDir) {
  const base = sharp(src, { failOn: 'none' }).rotate();
  const full = await base
    .clone()
    .resize({ width: FULL_PX, height: FULL_PX, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 84, mozjpeg: true })
    .toFile(path.join(siteDir, 'photos', `${id}.jpg`));
  await base
    .clone()
    .resize({ width: THUMB_PX, height: THUMB_PX, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 78, mozjpeg: true })
    .toFile(path.join(siteDir, 'thumbs', `${id}.jpg`));
  return { width: full.width, height: full.height };
}

export async function importPhotos({ sourceDir, siteDir, force = false, skipIds = new Set(), log = () => {} }) {
  const paths = dataPaths(siteDir);
  const photos = await readJson(paths.photos, []);
  const species = await readJson(paths.species, {});
  const byId = new Map(photos.map((p) => [p.id, p]));
  await fs.mkdir(path.join(siteDir, 'photos'), { recursive: true });
  await fs.mkdir(path.join(siteDir, 'thumbs'), { recursive: true });

  const files = (await fs.readdir(sourceDir)).filter((f) => /\.jpe?g$/i.test(f));
  const added = [];
  const updated = [];
  const seen = new Set();

  for (const file of files) {
    const id = slugify(file);
    if (seen.has(id)) {
      log(`skip ${file}: name collides with another file`);
      continue;
    }
    if (skipIds.has(id)) continue;
    seen.add(id);
    const src = path.join(sourceDir, file);
    const { mtimeMs } = await fs.stat(src);
    const existing = byId.get(id);
    if (existing && !force && existing.sourceMtime === mtimeMs) continue;

    log(`${existing ? 'update' : 'add'} ${file}`);
    const size = await render(src, id, siteDir);
    const meta = await readCamera(src);

    if (existing) {
      Object.assign(existing, size, { date: meta.date, camera: meta.camera, sourceMtime: mtimeMs });
      if (!existing.location && meta.gps) existing.location = { name: '', ...meta.gps };
      updated.push(id);
    } else {
      const entry = {
        id,
        file,
        title: '',
        species: guessSpecies(file, species),
        notes: '',
        featured: false,
        hidden: false,
        location: meta.gps ? { name: '', ...meta.gps } : null,
        date: meta.date,
        camera: meta.camera,
        ...size,
        sourceMtime: mtimeMs,
      };
      photos.push(entry);
      byId.set(id, entry);
      added.push(id);
    }
  }

  const missing = photos.filter((p) => !seen.has(p.id)).map((p) => p.id);
  photos.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  await writeJson(paths.photos, photos);
  return { added, updated, missing, total: photos.length };
}
