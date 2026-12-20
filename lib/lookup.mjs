// Looks up a bird by name on Wikipedia/Wikidata and returns a draft species entry
// (common name, scientific name, family, conservation status, summary).
// Measurements and facts are left for you to fill in.
const UA = { 'User-Agent': 'bird-portfolio-admin/1.0 (personal photo portfolio)', Accept: 'application/json' };
const WIKI = 'https://en.wikipedia.org';
const WD = 'https://www.wikidata.org/w/api.php';

async function getJson(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(10000) });
    if (res.ok) return res.json();
    if (res.status === 429 && i < tries - 1) { await new Promise((r) => setTimeout(r, 2000 * (i + 1))); continue; }
    throw new Error(`lookup failed (${res.status}) for ${new URL(url).hostname}`);
  }
}

export async function searchBirds(q) {
  const url = `${WIKI}/w/api.php?action=query&list=search&format=json&srlimit=8&srsearch=${encodeURIComponent(`${q} bird species`)}`;
  const data = await getJson(url);
  return (data.query?.search || []).map((r) => ({
    title: r.title,
    snippet: r.snippet.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&'),
  }));
}

async function entities(ids, props) {
  if (!ids.length) return {};
  const url = `${WD}?action=wbgetentities&format=json&ids=${ids.join('|')}&props=${props}&languages=en`;
  return (await getJson(url)).entities || {};
}
const claim = (e, p) => e?.claims?.[p]?.[0]?.mainsnak?.datavalue?.value;

export async function lookupBird(title) {
  const sum = await getJson(`${WIKI}/api/rest_v1/page/summary/${encodeURIComponent(title)}`);
  const out = {
    common: sum.titleDisplay ? sum.titleDisplay.replace(/<[^>]+>/g, '') : sum.title,
    scientific: '', family: '', status: '',
    summary: (sum.extract || '').split(/(?<=[.!?])\s+/).slice(0, 3).join(' '),
    source: sum.content_urls?.desktop?.page || '',
  };
  if (!sum.wikibase_item) return out;

  const first = (await entities([sum.wikibase_item], 'claims'))[sum.wikibase_item];
  out.scientific = claim(first, 'P225') || '';

  const statusId = claim(first, 'P141')?.id;
  if (statusId) {
    const lbl = (await entities([statusId], 'labels'))[statusId]?.labels?.en?.value || '';
    out.status = lbl.replace(/\b\w/g, (c) => c.toUpperCase());
  }

  // Walk up the taxonomy (parent taxon, P171) until we reach the rank "family" (Q35409).
  let node = first;
  for (let i = 0; i < 6 && node; i++) {
    const parentId = claim(node, 'P171')?.id;
    if (!parentId) break;
    const parent = (await entities([parentId], 'claims|labels'))[parentId];
    if (claim(parent, 'P105')?.id === 'Q35409') {
      const fam = parent.labels?.en?.value || claim(parent, 'P225') || '';
      out.family = fam;
      break;
    }
    node = parent;
  }
  return out;
}
