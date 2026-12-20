// JSON data store for the portfolio. All public data lives in site/data so the
// site folder can be deployed as-is to any static host.
import fs from 'fs/promises';
import path from 'path';

export async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
}

// Write to a temp file first and rename, so a crash never leaves half-written JSON.
export async function writeJson(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  await fs.rename(tmp, file);
}

export function dataPaths(siteDir) {
  const dir = path.join(siteDir, 'data');
  return {
    photos: path.join(dir, 'photos.json'),
    species: path.join(dir, 'species.json'),
    site: path.join(dir, 'site.json'),
  };
}
