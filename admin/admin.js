// Admin panel: edit photo titles/species/notes/locations, species facts and site text.
// Talks to the local server's /api endpoints, which write site/data/*.json.

const $ = (s, el = document) => el.querySelector(s);
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(c));
  return el;
}

const S = { photos: [], species: {}, site: {}, active: null, selected: new Set(), dirty: false, activeSpecies: null };

async function api(method, url, body) {
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data;
}

function toast(msg, err = false) {
  const t = h('div', { class: `toast${err ? ' err' : ''}`, text: msg });
  $('#toasts').append(t);
  setTimeout(() => t.remove(), err ? 7000 : 3500);
}
const fail = (e) => toast(e.message || String(e), true);

const speciesName = (key) => (key ? S.species[key]?.common || key : '');
const titleOf = (p) => p.title || speciesName(p.species) || p.file;
const hasLoc = (p) => p.location && Number.isFinite(p.location.lat);
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'no date');

async function loadData() {
  const d = await api('GET', '/api/data');
  S.photos = d.photos;
  S.species = d.species;
  S.site = d.site;
}

// ======================= tabs =======================
document.querySelectorAll('.tabs button').forEach((b) =>
  b.addEventListener('click', () => {
    if (S.dirty && !confirm('You have unsaved photo changes. Leave this tab anyway?')) return;
    document.querySelectorAll('.tabs button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    document.querySelectorAll('.tab').forEach((t) => (t.hidden = t.id !== `tab-${b.dataset.tab}`));
    if (b.dataset.tab === 'photos') setTimeout(() => map.invalidateSize(), 0);
  }),
);

// ======================= photo list =======================
function filteredPhotos() {
  const q = $('#photo-search').value.trim().toLowerCase();
  const f = $('#photo-filter').value;
  return S.photos.filter((p) => {
    if (f === 'noloc' && hasLoc(p)) return false;
    if (f === 'nospecies' && p.species) return false;
    if (f === 'featured' && !p.featured) return false;
    if (f === 'hidden' && !p.hidden) return false;
    if (!q) return true;
    return [titleOf(p), speciesName(p.species), p.location?.name, p.file, p.notes].join(' ').toLowerCase().includes(q);
  });
}

function renderList() {
  const list = filteredPhotos();
  $('#photo-list').replaceChildren(
    ...list.map((p) =>
      h(
        'li',
        { class: p.id === S.active ? 'active' : '', onclick: (e) => { if (e.target.type !== 'checkbox') selectPhoto(p.id); } },
        h('input', {
          type: 'checkbox',
          checked: S.selected.has(p.id),
          'aria-label': `Select ${titleOf(p)}`,
          onchange: (e) => { e.target.checked ? S.selected.add(p.id) : S.selected.delete(p.id); renderBulk(); },
        }),
        h('img', { src: `/thumbs/${p.id}.jpg`, alt: '', loading: 'lazy' }),
        h(
          'div',
          { style: 'min-width:0' },
          h('div', { class: 't', text: titleOf(p) }),
          h('div', { class: 's' },
            hasLoc(p) ? h('span', { class: 'tag loc', text: p.location.name || 'pinned' }) : h('span', { class: 'tag noloc', text: 'no location' }),
            p.featured ? h('span', { class: 'tag feat', text: 'featured' }) : null,
            p.hidden ? h('span', { class: 'tag hid', text: 'hidden' }) : null,
            p.species ? speciesName(p.species) : 'no species',
          ),
        ),
      ),
    ),
  );
  const all = list.length > 0 && list.every((p) => S.selected.has(p.id));
  $('#select-all').checked = all;
  renderBulk();
  renderOtherPins();
}

$('#photo-search').addEventListener('input', renderList);
$('#photo-filter').addEventListener('change', renderList);
$('#select-all').addEventListener('change', (e) => {
  for (const p of filteredPhotos()) e.target.checked ? S.selected.add(p.id) : S.selected.delete(p.id);
  renderList();
});

function renderBulk() {
  const n = S.selected.size;
  $('#bulk').hidden = n === 0;
  $('#bulk-count').textContent = `${n} photo${n === 1 ? '' : 's'} selected`;
}

// ======================= editor =======================
const form = $('#photo-form');
function speciesOptions(sel, value, emptyLabel) {
  const keys = Object.keys(S.species).sort((a, b) => speciesName(a).localeCompare(speciesName(b)));
  sel.replaceChildren(h('option', { value: '', text: emptyLabel }), ...keys.map((k) => h('option', { value: k, text: speciesName(k), selected: k === value })));
  sel.value = value || '';
}

function selectPhoto(id) {
  if (id === S.active) return;
  if (S.dirty && !confirm('Discard unsaved changes to this photo?')) return;
  S.active = id;
  fillForm();
  renderList();
}

function fillForm() {
  const p = S.photos.find((x) => x.id === S.active);
  $('#editor').style.visibility = p ? 'visible' : 'hidden';
  if (!p) return;
  $('#ed-img').src = `/thumbs/${p.id}.jpg`;
  const c = p.camera || {};
  $('#ed-meta').textContent = [fmtDate(p.date), p.file, [c.focalLength, c.aperture, c.shutter, c.iso].filter(Boolean).join(' · ')].filter(Boolean).join('  ·  ');
  $('#ed-title').value = p.title || '';
  $('#ed-title').placeholder = speciesName(p.species) || 'Untitled';
  speciesOptions($('#ed-species'), p.species, '(none / scenery)');
  $('#ed-notes').value = p.notes || '';
  $('#ed-featured').checked = !!p.featured;
  $('#ed-hidden').checked = !!p.hidden;
  $('#ed-locname').value = p.location?.name || '';
  $('#ed-lat').value = hasLoc(p) ? p.location.lat : '';
  $('#ed-lng').value = hasLoc(p) ? p.location.lng : '';
  setDirty(false);
  syncMarkerFromFields(true);
  renderPlaces();
}

function setDirty(v) {
  S.dirty = v;
  $('#dirty').hidden = !v;
}
form.addEventListener('input', (e) => {
  setDirty(true);
  if (e.target.id === 'ed-lat' || e.target.id === 'ed-lng') syncMarkerFromFields(false);
  if (e.target.id === 'ed-species') $('#ed-title').placeholder = speciesName(e.target.value) || 'Untitled';
});

function readLocation() {
  const lat = $('#ed-lat').value.trim();
  const lng = $('#ed-lng').value.trim();
  if (!lat && !lng) return null;
  const la = Number(lat), lo = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) throw new Error('Latitude/longitude are not valid numbers');
  return { name: $('#ed-locname').value.trim(), lat: la, lng: lo };
}

function setLocationFields(lat, lng, name) {
  $('#ed-lat').value = lat.toFixed(6);
  $('#ed-lng').value = lng.toFixed(6);
  if (name != null) $('#ed-locname').value = name;
  setDirty(true);
  syncMarkerFromFields(false);
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  await savePhoto();
});
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 's' && !$('#tab-photos').hidden) {
    e.preventDefault();
    savePhoto();
  }
});
addEventListener('beforeunload', (e) => { if (S.dirty) e.preventDefault(); });

async function savePhoto() {
  if (!S.active) return;
  try {
    const patch = {
      title: $('#ed-title').value,
      species: $('#ed-species').value,
      notes: $('#ed-notes').value,
      featured: $('#ed-featured').checked,
      hidden: $('#ed-hidden').checked,
      location: readLocation(),
    };
    const { photos } = await api('PATCH', '/api/photos', { ids: [S.active], patch });
    mergePhotos(photos);
    setDirty(false);
    toast('Saved');
    renderList();
    renderPlaces();
  } catch (err) {
    fail(err);
  }
}

function mergePhotos(updated) {
  for (const u of updated) {
    const i = S.photos.findIndex((p) => p.id === u.id);
    if (i >= 0) S.photos[i] = u;
  }
}

$('#clear-loc').addEventListener('click', () => {
  $('#ed-lat').value = $('#ed-lng').value = $('#ed-locname').value = '';
  setDirty(true);
  syncMarkerFromFields(false);
});

// Saved places: every distinct named location already used, one click to apply.
function renderPlaces() {
  const seen = new Map();
  for (const p of S.photos) if (hasLoc(p) && p.location.name) seen.set(p.location.name, p.location);
  const list = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  $('#places').replaceChildren(
    ...(list.length
      ? list.map((l) => h('button', { type: 'button', text: l.name, title: `${l.lat}, ${l.lng}`, onclick: () => { setLocationFields(l.lat, l.lng, l.name); map.setView([l.lat, l.lng], Math.max(map.getZoom(), 15)); } }))
      : [h('span', { class: 'hint', text: 'Places you name will show up here for one-click reuse.' })]),
  );
}

// ======================= map =======================
const map = L.map('admin-map').setView([40.6602, -73.9690], 13);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);
const editMarker = L.marker([0, 0], { draggable: true, autoPan: true });
editMarker.on('dragend', () => {
  const ll = editMarker.getLatLng();
  setLocationFields(ll.lat, ll.lng);
});
map.on('click', (e) => setLocationFields(e.latlng.lat, e.latlng.lng));

function syncMarkerFromFields(recenter) {
  const lat = Number($('#ed-lat').value), lng = Number($('#ed-lng').value);
  const ok = $('#ed-lat').value !== '' && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  if (!ok) { editMarker.remove(); return; }
  editMarker.setLatLng([lat, lng]).addTo(map);
  if (recenter) map.setView([lat, lng], Math.max(map.getZoom(), 15));
}

// Other photos' locations as small grey dots; click one to jump to that photo.
const othersLayer = L.layerGroup().addTo(map);
function renderOtherPins() {
  othersLayer.clearLayers();
  const icon = L.divIcon({ className: '', html: '<div class="other-pin"></div>', iconSize: [12, 12], iconAnchor: [6, 6] });
  for (const p of S.photos) {
    if (!hasLoc(p) || p.id === S.active) continue;
    L.marker([p.location.lat, p.location.lng], { icon, title: `${titleOf(p)}${p.location.name ? ' · ' + p.location.name : ''}` })
      .on('click', () => selectPhoto(p.id))
      .addTo(othersLayer);
  }
}

// Place search via OpenStreetMap Nominatim (public geocoder; light, user-triggered use only).
$('#geo-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('#geo-q').value.trim();
  if (!q) return;
  const box = $('#geo-results');
  try {
    const c = map.getCenter();
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&q=${encodeURIComponent(q)}&viewbox=${c.lng - 1},${c.lat + 1},${c.lng + 1},${c.lat - 1}`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Place search failed (${res.status})`);
    const results = await res.json();
    box.hidden = false;
    box.replaceChildren(
      ...(results.length
        ? results.map((r) =>
            h('li', {
              text: r.display_name,
              onclick: () => {
                const lat = Number(r.lat), lng = Number(r.lon);
                const short = r.name || r.display_name.split(',').slice(0, 2).join(',');
                setLocationFields(lat, lng, $('#ed-locname').value.trim() ? null : short);
                map.setView([lat, lng], 16);
                box.hidden = true;
              },
            }),
          )
        : [h('li', { text: 'No matches. Try a broader search, or click the map directly.' })]),
    );
  } catch (err) {
    fail(err);
  }
});
document.addEventListener('click', (e) => { if (!e.target.closest('#geo-results, #geo-form')) $('#geo-results').hidden = true; });

// ======================= bulk =======================
$('#bulk-apply').addEventListener('click', async () => {
  try {
    const loc = readLocation();
    if (!loc) throw new Error('Set a location first: click the map, search, or pick a saved place.');
    const ids = [...S.selected];
    if (!confirm(`Set location "${loc.name || `${loc.lat}, ${loc.lng}`}" on ${ids.length} photo(s)?`)) return;
    const { photos } = await api('PATCH', '/api/photos', { ids, patch: { location: loc } });
    mergePhotos(photos);
    if (S.selected.has(S.active)) setDirty(false);
    toast(`Location applied to ${ids.length} photo(s)`);
    renderList();
    renderPlaces();
  } catch (err) {
    fail(err);
  }
});
$('#bulk-species-apply').addEventListener('click', async () => {
  try {
    const species = $('#bulk-species').value;
    const ids = [...S.selected];
    const { photos } = await api('PATCH', '/api/photos', { ids, patch: { species } });
    mergePhotos(photos);
    toast(`Species set on ${ids.length} photo(s)`);
    renderList();
    if (S.selected.has(S.active) && !S.dirty) fillForm();
  } catch (err) {
    fail(err);
  }
});

// ======================= remove =======================
async function removePhotos(ids) {
  const names = ids.map((id) => titleOf(S.photos.find((p) => p.id === id))).slice(0, 3).join(", ");
  const label = ids.length === 1 ? '"' + names + '"' : ids.length + " photos (" + names + (ids.length > 3 ? ", …" : "") + ")";
  if (!confirm("Remove " + label + " from the website?\n\nThe web copies are deleted and Import will not bring them back. Your original files are not touched. (To just hide a photo temporarily, use the Hidden checkbox instead.)")) return;
  try {
    await api("POST", "/api/photos/remove", { ids });
    const idx = S.photos.findIndex((p) => p.id === S.active);
    S.photos = S.photos.filter((p) => !ids.includes(p.id));
    ids.forEach((id) => S.selected.delete(id));
    if (ids.includes(S.active)) {
      S.active = (S.photos[Math.min(idx, S.photos.length - 1)] || {}).id || null;
      setDirty(false);
      fillForm();
    }
    renderList();
    toast("Removed " + ids.length + " photo" + (ids.length === 1 ? "" : "s") + ". Push to GitHub to update the live site.");
  } catch (err) { fail(err); }
}
$("#remove-btn").addEventListener("click", () => S.active && removePhotos([S.active]));
$("#bulk-remove").addEventListener("click", () => S.selected.size && removePhotos([...S.selected]));

// ======================= import =======================
$('#import-btn').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = 'Importing…';
  try {
    const r = await api('POST', '/api/import', {});
    await loadData();
    refreshAll();
    const parts = [`${r.added.length} new`, `${r.updated.length} updated`];
    if (r.missing.length) parts.push(`${r.missing.length} no longer in the folder (left as-is; hide them if needed)`);
    toast(`Import done: ${parts.join(', ')}`);
    if (r.added.length) {
      $('#photo-filter').value = 'all';
      S.active = null;
      selectPhoto(r.added[0]);
    }
  } catch (err) {
    fail(err);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Import new photos';
  }
});

// ======================= species tab =======================
const spForm = $('#species-form');
function renderSpeciesList() {
  const keys = Object.keys(S.species).sort((a, b) => speciesName(a).localeCompare(speciesName(b)));
  $('#species-list').replaceChildren(
    ...keys.map((k) => h('li', { class: k === S.activeSpecies ? 'active' : '', onclick: () => editSpecies(k) }, h('div', { text: speciesName(k) }), h('div', { class: 's', text: S.species[k].scientific || '' }))),
  );
}
function editSpecies(key) {
  S.activeSpecies = key;
  const s = key ? S.species[key] : {};
  spForm.reset();
  spForm.key.value = key || '';
  spForm.key.readOnly = !!key;
  for (const f of ['common', 'scientific', 'family', 'length', 'wingspan', 'weight', 'status', 'summary', 'habitat', 'diet']) spForm[f].value = s[f] || '';
  spForm.facts.value = (s.facts || []).join('\n');
  spForm.aliases.value = (s.aliases || []).join(', ');
  const used = key ? S.photos.filter((p) => p.species === key).length : 0;
  $('#sp-usage').textContent = key ? `Used by ${used} photo${used === 1 ? '' : 's'}` : 'New species';
  $('#delete-species').hidden = !key;
  renderSpeciesList();
}
$('#new-species').addEventListener('click', () => { editSpecies(null); spForm.common.focus(); });
spForm.common.addEventListener('input', () => {
  if (!spForm.key.readOnly) spForm.key.value = spForm.common.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
});
spForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const key = spForm.key.value.trim();
  if (!spForm.key.readOnly && S.species[key]) return fail(new Error(`A species with ID "${key}" already exists`));
  const body = {};
  for (const f of ['common', 'scientific', 'family', 'length', 'wingspan', 'weight', 'status', 'summary', 'habitat', 'diet']) body[f] = spForm[f].value;
  body.facts = spForm.facts.value.split('\n').map((x) => x.trim()).filter(Boolean);
  body.aliases = spForm.aliases.value.split(',').map((x) => x.trim()).filter(Boolean);
  try {
    const r = await api('PUT', `/api/species/${encodeURIComponent(key)}`, body);
    S.species[r.key] = r.species;
    toast(`Saved ${r.species.common}`);
    editSpecies(r.key);
    speciesOptions($('#bulk-species'), '', 'Choose species…');
    if (S.active && !S.dirty) fillForm();
  } catch (err) {
    fail(err);
  }
});
$('#delete-species').addEventListener('click', async () => {
  const key = S.activeSpecies;
  if (!key || !confirm(`Delete ${speciesName(key)}? This can't be undone.`)) return;
  try {
    await api('DELETE', `/api/species/${encodeURIComponent(key)}`);
    delete S.species[key];
    toast('Deleted');
    editSpecies(Object.keys(S.species)[0] || null);
    speciesOptions($('#bulk-species'), '', 'Choose species…');
  } catch (err) {
    fail(err);
  }
});

// ---- look up a bird that is not in the catalog yet ----
const lookupBox = $("#lookup-results");
$("#lookup-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = $("#lookup-q").value.trim();
  if (q.length < 2) return;
  try {
    const { results } = await api("GET", "/api/lookup?q=" + encodeURIComponent(q));
    lookupBox.hidden = false;
    lookupBox.replaceChildren(...(results.length
      ? results.map((r) => h("li", { onclick: () => pickLookup(r.title) }, r.title, h("small", { text: r.snippet })))
      : [h("li", { text: "No matches. Try the full common name." })]));
  } catch (err) { fail(err); }
});
async function pickLookup(title) {
  try {
    const d = await api("GET", "/api/lookup?title=" + encodeURIComponent(title));
    lookupBox.hidden = true;
    editSpecies(null);
    spForm.common.value = d.common; spForm.common.dispatchEvent(new Event("input"));
    for (const f of ["scientific", "family", "status", "summary"]) spForm[f].value = d[f] || "";
    const existing = S.species[spForm.key.value];
    if (existing) toast(d.common + " is already in your list; editing it instead."), editSpecies(spForm.key.value);
    else {
      $("#sp-usage").textContent = "Draft from Wikipedia. Add size, habitat, diet and facts, then save.";
      toast("Draft filled in. Review it, add the rest, and Save species.");
    }
  } catch (err) { fail(err); }
}
$("#add-bird").addEventListener("click", () => {
  document.querySelector("[data-tab=species]").click();
  $("#lookup-q").focus();
});

// ======================= site tab =======================
const siteForm = $('#site-form');
function fillSite() {
  for (const f of ['title', 'tagline', 'photographer', 'about', 'contact', 'contactForm']) siteForm[f].value = S.site[f] || '';
}
siteForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = {};
  for (const f of ['title', 'tagline', 'photographer', 'about', 'contact', 'contactForm']) body[f] = siteForm[f].value;
  try {
    S.site = await api('PUT', '/api/site', body);
    toast('Site text saved');
  } catch (err) {
    fail(err);
  }
});

// ======================= boot =======================
function refreshAll() {
  speciesOptions($('#bulk-species'), '', 'Choose species…');
  renderList();
  fillForm();
  editSpecies(S.activeSpecies && S.species[S.activeSpecies] ? S.activeSpecies : Object.keys(S.species).sort((a, b) => speciesName(a).localeCompare(speciesName(b)))[0] || null);
  fillSite();
}

try {
  await loadData();
  const first = S.photos.find((p) => !hasLoc(p)) || S.photos[0];
  S.active = first?.id || null;
  if (S.photos.some((p) => !hasLoc(p))) $('#photo-filter').value = 'noloc';
  refreshAll();
} catch (err) {
  fail(err);
}
