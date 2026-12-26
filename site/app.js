// Public portfolio. Reads data/*.json (edited via the admin panel) and renders
// the hero, gallery, map, field guide and lightbox. Pure static: deployable anywhere.

const $ = (sel) => document.querySelector(sel);

// Tiny element builder. Text is always set via textContent, never innerHTML.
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

const state = { photos: [], species: {}, site: {}, filters: { species: 'all', location: 'all', date: 'all' }, sort: 'newest', visible: [], lbIndex: 0 };

const fmtDate = (iso, opts = { month: 'long', day: 'numeric', year: 'numeric' }) =>
  iso ? new Date(iso).toLocaleDateString(undefined, opts) : '';
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '');
const speciesOf = (p) => state.species[p.species] || null;
const titleOf = (p) => p.title || speciesOf(p)?.common || 'Untitled';
const hasLoc = (p) => p.location && Number.isFinite(p.location.lat) && Number.isFinite(p.location.lng);
const locName = (p) => (hasLoc(p) ? p.location.name || `${p.location.lat.toFixed(4)}, ${p.location.lng.toFixed(4)}` : '');
const altOf = (p) => {
  const s = speciesOf(p);
  return [titleOf(p), s && s.common !== titleOf(p) ? s.common : null, locName(p) ? `at ${locName(p)}` : null].filter(Boolean).join(', ');
};
const thumb = (p) => `thumbs/${p.id}.jpg`;
const full = (p) => `photos/${p.id}.jpg`;
const guideUrl = (s) => `https://www.allaboutbirds.org/guide/${encodeURIComponent(s.common.replace(/ /g, '_').replace(/'/g, ''))}`;

async function load() {
  const get = (f) => fetch(`data/${f}`, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${f}: ${r.status}`))));
  const [photos, species, site] = await Promise.all([get('photos.json'), get('species.json'), get('site.json').catch(() => ({}))]);
  state.photos = photos.filter((p) => !p.hidden).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  state.species = species;
  state.site = site;
}

// ---------- hero / site text ----------
function renderSite() {
  const s = state.site;
  const title = s.title || 'bluejakes';
  document.title = `${title} · Bird Photography`;
  $('#brand').textContent = title;
  $('#site-title').textContent = title;
  $('#site-tagline').textContent = s.tagline || '';
  $('#about-text').textContent = s.about || '';
  $('#footer-name').textContent = `© ${new Date().getFullYear()} ${s.photographer || title}`;
  if (s.contact) {
    const c = s.contact;
    const href = /^https?:\/\//.test(c) ? c : c.includes('@') ? `mailto:${c}` : null;
    $('#contact').replaceChildren(href ? h('a', { href, text: c, target: href.startsWith('http') ? '_blank' : null, rel: 'noopener' }) : c);
  }

  wireContactForm(s.contactForm);
  wireAlerts(s.alertsUrl);

  const speciesCount = new Set(state.photos.map((p) => p.species).filter(Boolean)).size;
  const places = new Set(state.photos.filter(hasLoc).map(locKey)).size;
  const stats = [
    [speciesCount, 'Species'],
    [state.photos.length, 'Photographs'],
  ];
  if (places) stats.push([places, places === 1 ? 'Location' : 'Locations']);
  $('#stats').replaceChildren(...stats.map(([n, l]) => h('div', {}, h('dt', { text: l }), h('dd', { text: n }))));

  const gear = new Set();
  for (const p of state.photos) if (p.camera?.body) gear.add([p.camera.body, p.camera.lens].filter(Boolean).join(' with '));
  $('#gear').textContent = gear.size ? `Shot on ${[...gear].join('; ')}.` : '';

  // Hero: a random featured landscape photo (or any landscape photo).
  const wide = (p) => !p.width || p.width >= p.height;
  const pool = state.photos.filter((p) => p.featured && wide(p));
  const pick = (pool.length ? pool : state.photos.filter(wide))[Math.floor(Math.random() * (pool.length || state.photos.filter(wide).length))];
  if (pick) {
    const img = $('#hero-img');
    img.onload = () => img.classList.add('loaded');
    img.src = full(pick);
    img.alt = altOf(pick);
    const cap = $('#hero-caption');
    cap.textContent = [titleOf(pick), locName(pick)].filter(Boolean).join(' · ');
    cap.onclick = () => openLightbox(pick.id, state.photos);
  }
}

// ---------- new-photo alerts ----------
// RSS always works. If the alerts script URL is set in the admin, show the email form too.
function wireAlerts(endpoint) {
  const form = $('#alert-form');
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(endpoint || '')) return;
  form.hidden = false;
  $('#alerts-email-note').textContent = ', or get an email when new photos are added';
  const status = $('#alert-status');
  const btn = form.querySelector('button');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    status.className = 'cstatus';
    btn.disabled = true;
    status.textContent = 'Signing you up…';
    try {
      const body = new URLSearchParams(new FormData(form));
      body.set('action', 'subscribe');
      const res = await fetch(endpoint, { method: 'POST', body });
      const out = await res.json();
      if (!out.ok) { status.textContent = out.error; return; }
      form.reset();
      status.textContent = 'Almost done: if you are not already subscribed, check your email (and spam folder) for a confirmation link.';
      status.classList.add('ok');
    } catch {
      status.textContent = 'Sorry, that did not go through. Please try again in a moment.';
    } finally {
      btn.disabled = false;
    }
  });
}

// ---------- contact form ----------
function wireContactForm(endpoint) {
  const form = $('#contact-form');
  if (!/^https:\/\/formspree\.io\/f\/[A-Za-z0-9]+$/.test(endpoint || '')) { form.hidden = true; return; }
  form.hidden = false;
  const status = $('#cform-status');
  const btn = form.querySelector('button');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    status.className = 'cstatus';
    if (!form.reportValidity()) return;
    btn.disabled = true;
    status.textContent = 'Sending…';
    try {
      const res = await fetch(endpoint, { method: 'POST', headers: { Accept: 'application/json' }, body: new FormData(form) });
      if (!res.ok) throw new Error(String(res.status));
      form.reset();
      status.textContent = 'Thanks! Your message was sent.';
      status.classList.add('ok');
    } catch {
      status.textContent = 'Sorry, that did not go through. Please try again in a moment.';
      status.classList.add('err');
    } finally {
      btn.disabled = false;
    }
  });
}

// ---------- gallery ----------
const speciesLabel = (key) => (key ? state.species[key]?.common || key : 'Scenery');
// "Prospect Park, Boathouse" is a spot within the park "Prospect Park".
const parkOf = (p) => locName(p).split(',')[0].trim();
const byName = (a, b) => a.localeCompare(b);

// Each dropdown is one test. "all" always passes.
const matches = {
  species: (p, v) => (p.species || '') === v,
  location: (p, v) => (v === 'none' ? !hasLoc(p) : v.startsWith('park:') ? hasLoc(p) && parkOf(p) === v.slice(5) : locName(p) === v.slice(5)),
  date: (p, v) => (p.date || '').startsWith(v), // v is a month (YYYY-MM) or a day (YYYY-MM-DD)
};
// Photos passing every filter, optionally ignoring one (used to count that dropdown's options).
const filtered = (skip) =>
  state.photos.filter((p) => Object.entries(state.filters).every(([k, v]) => k === skip || v === 'all' || matches[k](p, v)));

// Lists are already newest first, and sort() is stable, so ties stay newest first.
const sorters = {
  newest: null,
  oldest: (a, b) => (a.date || '').localeCompare(b.date || ''),
  location: (a, b) => hasLoc(b) - hasLoc(a) || byName(locName(a) || '', locName(b) || ''),
  species: (a, b) => byName(speciesLabel(a.species), speciesLabel(b.species)),
};

// Options only list what exists under the other filters, so no choice leads to an empty gallery.
function fillSelect(key, allText, build) {
  const pool = filtered(key);
  const selected = state.filters[key];
  const option = (value, text) => {
    const n = value === 'all' ? pool.length : pool.filter((p) => matches[key](p, value)).length;
    return n || value === selected ? h('option', { value }, `${text} (${n})`) : null;
  };
  const sel = $(`#f-${key}`);
  sel.replaceChildren(...[option('all', allText), ...build(option)].filter(Boolean));
  sel.value = selected;
  sel.classList.toggle('active', selected !== 'all');
}

const group = (label, options) => {
  const list = options.filter(Boolean);
  return list.length ? h('optgroup', { label }, ...list) : null;
};

function renderFilters() {
  const unique = (list) => [...new Set(list)];

  fillSelect('species', 'All species', (option) =>
    unique(state.photos.map((p) => p.species || ''))
      .sort((a, b) => byName(speciesLabel(a), speciesLabel(b)))
      .map((k) => option(k, speciesLabel(k))));

  fillSelect('location', 'All locations', (option) => {
    const located = state.photos.filter(hasLoc);
    const parks = unique(located.map(parkOf)).sort(byName).map((park) => {
      const spots = unique(located.filter((p) => parkOf(p) === park).map(locName)).sort(byName);
      if (spots.length === 1) return option(`spot:${spots[0]}`, spots[0]);
      return group(park, [
        option(`park:${park}`, `All of ${park}`),
        ...spots.map((n) => option(`spot:${n}`, n === park ? `${park} (general)` : n.slice(n.indexOf(',') + 1).trim())),
      ]);
    });
    return [...parks, located.length < state.photos.length ? option('none', 'Not yet added') : null];
  });

  fillSelect('date', 'All dates', (option) => {
    const days = unique(state.photos.map((p) => (p.date || '').slice(0, 10)).filter(Boolean)).sort().reverse();
    return unique(days.map((d) => d.slice(0, 7))).map((month) => {
      const name = fmtDate(`${month}-01T00:00`, { month: 'long', year: 'numeric' });
      return group(name, [
        option(month, `All of ${name}`),
        // T00:00 makes this local time; a bare date would be read as UTC and show the day before.
        ...days.filter((d) => d.startsWith(month)).map((d) => option(d, fmtDate(`${d}T00:00`, { weekday: 'short', month: 'short', day: 'numeric' }))),
      ]);
    });
  });

  const n = filtered().length;
  const active = Object.values(state.filters).some((v) => v !== 'all');
  $('#f-count').textContent = active ? `Showing ${n} of ${state.photos.length} photos` : `${n} photos`;
  $('#f-reset').hidden = !active;
}

function resetFilters() {
  for (const k of Object.keys(state.filters)) state.filters[k] = 'all';
}

function update() {
  renderFilters();
  renderGrid();
}

// Used by the field guide: show every photo of one species.
function showSpecies(key) {
  resetFilters();
  state.filters.species = key;
  update();
}

function wireFilters() {
  for (const k of Object.keys(state.filters)) {
    $(`#f-${k}`).addEventListener('change', (e) => { state.filters[k] = e.target.value; update(); });
  }
  const sort = $('#f-sort');
  state.sort = sort.value; // browsers can restore the previous choice on reload
  sort.addEventListener('change', () => { state.sort = sort.value; renderGrid(); });
  $('#f-reset').addEventListener('click', () => { resetFilters(); update(); $('#f-species').focus(); });
}

function renderGrid() {
  const list = filtered();
  state.visible = sorters[state.sort] ? list.sort(sorters[state.sort]) : list;
  $('#grid').replaceChildren(
    ...state.visible.map((p) => {
      const s = speciesOf(p);
      const sub = [s && s.common !== titleOf(p) ? s.common : null, locName(p), fmtDate(p.date, { month: 'short', day: 'numeric' })].filter(Boolean).join(' · ');
      return h(
        'button',
        { class: 'tile', type: 'button', onclick: () => openLightbox(p.id, state.visible), 'aria-label': `Open ${titleOf(p)}` },
        h('img', { src: thumb(p), alt: altOf(p), loading: 'lazy', width: p.width, height: p.height }),
        h('span', { class: 'cap' }, h('span', { class: 't', text: titleOf(p) }), h('span', { class: 's', text: sub })),
      );
    }),
  );
}

// ---------- map ----------
let map;
let mapLayer;
const locKey = (p) => `${p.location.lat.toFixed(4)},${p.location.lng.toFixed(4)}`;

function renderMap() {
  const located = state.photos.filter(hasLoc);
  $('#map-empty').hidden = located.length > 0;
  $('#map-note').textContent = located.length
    ? `${located.length} of ${state.photos.length} photos mapped. Click a pin to see what was found there.`
    : '';
  if (!window.L) return;
  if (!map) {
    map = L.map('leaflet', { scrollWheelZoom: false, zoomControl: true }).setView([40.66, -73.97], 12);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      className: 'dark-tiles',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    map.on('click', () => map.scrollWheelZoom.enable());
    mapLayer = L.layerGroup().addTo(map);
  }
  mapLayer.clearLayers();
  if (!located.length) return;

  const groups = new Map();
  for (const p of located) {
    const k = locKey(p);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  }
  const bounds = [];
  for (const list of groups.values()) {
    const first = list[0];
    const ll = [first.location.lat, first.location.lng];
    bounds.push(ll);
    const pin = h('div', { class: 'pin', style: `background-image:url('${thumb(first)}')` }, list.length > 1 ? h('b', { text: list.length }) : null);
    const icon = L.divIcon({ html: pin.outerHTML, className: '', iconSize: [52, 52], iconAnchor: [26, 26], popupAnchor: [0, -26] });
    const popup = h(
      'div',
      { class: 'popup' },
      h('h4', { text: locName(first) }),
      h(
        'div',
        { class: 'popup-list' },
        ...list.map((p) => h('button', { type: 'button', title: titleOf(p), onclick: () => openLightbox(p.id, list) }, h('img', { src: thumb(p), alt: altOf(p) }))),
      ),
    );
    L.marker(ll, { icon, title: locName(first), alt: locName(first) }).bindPopup(popup).addTo(mapLayer);
  }
  map.fitBounds(bounds, { padding: [60, 60], maxZoom: 15 });
}

function showOnMap(p) {
  closeLightbox();
  $('#map').scrollIntoView();
  if (map && hasLoc(p)) {
    map.setView([p.location.lat, p.location.lng], 16);
    mapLayer.eachLayer((m) => {
      const ll = m.getLatLng();
      if (ll.lat.toFixed(4) === p.location.lat.toFixed(4) && ll.lng.toFixed(4) === p.location.lng.toFixed(4)) m.openPopup();
    });
  }
}

// ---------- field guide ----------
// Credit for data pulled in by the admin backfill (Wikipedia text is CC BY-SA; sizes come from Cornell).
function credits(src) {
  const links = [];
  if (src?.cornell?.startsWith('https://')) links.push(['Size: Cornell Lab, All About Birds', src.cornell]);
  if (src?.wikipedia?.startsWith('https://')) links.push(['Text: Wikipedia (CC BY-SA)', src.wikipedia]);
  if (!links.length) return null;
  return h('p', { class: 'sci', style: 'font-size:.75rem;margin:6px 0 0' }, ...links.flatMap(([t, u], i) => [i ? ' · ' : '', h('a', { href: u, target: '_blank', rel: 'noopener', text: t })]));
}

function renderGuide() {
  const bySpecies = new Map();
  for (const p of state.photos) {
    if (!p.species || !state.species[p.species]) continue;
    if (!bySpecies.has(p.species)) bySpecies.set(p.species, []);
    bySpecies.get(p.species).push(p);
  }
  const keys = [...bySpecies.keys()].sort((a, b) => state.species[a].common.localeCompare(state.species[b].common));
  $('#guide-grid').replaceChildren(
    ...keys.map((key) => {
      const s = state.species[key];
      const photos = bySpecies.get(key);
      const cover = photos.find((p) => p.featured) || photos[0];
      const places = [...new Set(photos.filter(hasLoc).map(locName))];
      const measure = [
        ['Length', s.length],
        ['Wingspan', s.wingspan],
        ['Weight', s.weight],
      ].filter(([, v]) => v);
      return h(
        'article',
        { class: 'card', id: `species-${key}` },
        h('img', { class: 'card-img', src: thumb(cover), alt: altOf(cover), loading: 'lazy', onclick: () => openLightbox(cover.id, photos) }),
        h(
          'div',
          { class: 'card-body' },
          h('div', {}, h('h3', { text: s.common }), s.scientific ? h('div', { class: 'sci', text: s.scientific }) : null),
          h('div', { class: 'badges' }, s.status ? h('span', { class: 'badge status', text: s.status }) : null, s.family ? h('span', { class: 'badge', text: s.family }) : null),
          measure.length ? h('dl', { class: 'measure' }, ...measure.map(([k, v]) => h('div', {}, h('dt', { text: k }), h('dd', { text: v })))) : null,
          s.summary ? h('p', { text: s.summary }) : null,
          s.facts?.length ? h('ul', { class: 'facts' }, ...s.facts.slice(0, 2).map((f) => h('li', { text: f }))) : null,
          s.facts?.length > 2 || s.habitat || s.diet
            ? h(
                'details',
                {},
                h('summary', { text: 'More about this bird' }),
                s.facts?.length > 2 ? h('ul', { class: 'facts' }, ...s.facts.slice(2).map((f) => h('li', { text: f }))) : null,
                h(
                  'dl',
                  { class: 'more', style: 'margin-top:10px' },
                  s.habitat ? [h('dt', { text: 'Habitat' }), h('dd', { text: s.habitat })] : null,
                  s.diet ? [h('dt', { text: 'Diet' }), h('dd', { text: s.diet })] : null,
                ),
              )
            : null,
          credits(s.sources),
          h(
            'div',
            { class: 'card-foot' },
            h('span', { text: places.length ? `Seen at ${places.join(', ')}` : `${photos.length} photo${photos.length > 1 ? 's' : ''}` }),
            h(
              'span',
              { class: 'row' },
              h('button', { class: 'linkbtn', type: 'button', text: `View photos (${photos.length})`, onclick: () => { showSpecies(key); $('#gallery').scrollIntoView(); } }),
              ' · ',
              h('a', { href: guideUrl(s), target: '_blank', rel: 'noopener', text: 'All About Birds ↗' }),
            ),
          ),
        ),
      );
    }),
  );
}

// ---------- lightbox ----------
let lbList = [];
function openLightbox(id, list) {
  lbList = list;
  state.lbIndex = Math.max(0, list.findIndex((p) => p.id === id));
  const dlg = $('#lightbox');
  if (!dlg.open) dlg.showModal();
  renderLightbox();
}
function closeLightbox() {
  const dlg = $('#lightbox');
  if (dlg.open) dlg.close();
}
function step(d) {
  if (!lbList.length) return;
  state.lbIndex = (state.lbIndex + d + lbList.length) % lbList.length;
  renderLightbox();
}

let lbMap = null;
function renderLightbox() {
  const p = lbList[state.lbIndex];
  if (!p) return;
  if (lbMap) { lbMap.remove(); lbMap = null; }
  const img = $('#lb-img');
  img.src = thumb(p); // show the cached thumb instantly, then swap in the full image
  const hi = new Image();
  hi.onload = () => { if (lbList[state.lbIndex] === p) img.src = hi.src; };
  hi.src = full(p);
  img.alt = altOf(p);
  $('#lb-prev').hidden = $('#lb-next').hidden = lbList.length < 2;
  history.replaceState(null, '', `#photo/${p.id}`);

  const s = speciesOf(p);
  const c = p.camera || {};
  const settings = [c.focalLength, c.aperture, c.shutter, c.iso].filter(Boolean).join(' · ');
  const meta = [
    s ? ['Species', s.common] : null,
    p.date ? ['Date', fmtDate(p.date)] : null,
    p.date ? ['Time', fmtTime(p.date)] : null,
    ['Location', hasLoc(p) ? locName(p) : 'Not yet added'],
  ].filter(Boolean);

  $('#lb-panel').replaceChildren(...[
    h('div', {}, h('h2', { text: titleOf(p) }), s?.scientific ? h('div', { class: 'sci', text: s.scientific }) : null),
    p.notes ? h('p', { class: 'notes', text: p.notes }) : null,
    h('dl', { class: 'meta' }, ...meta.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })])),
    hasLoc(p) && window.L ? h('div', { id: 'lb-map', role: 'img', 'aria-label': `Map showing ${locName(p)}` }) : null,
    hasLoc(p)
      ? h(
          'div',
          { class: 'row' },
          h('button', { class: 'linkbtn', type: 'button', text: 'Show on map', onclick: () => showOnMap(p) }),
          h('a', { href: `https://www.openstreetmap.org/?mlat=${p.location.lat}&mlon=${p.location.lng}#map=16/${p.location.lat}/${p.location.lng}`, target: '_blank', rel: 'noopener', text: 'Open in OpenStreetMap ↗' }),
        )
      : null,
    s ? h('h3', { text: `About the ${s.common}` }) : null,
    s?.summary ? h('p', { style: 'margin:0', text: s.summary }) : null,
    s?.facts?.length ? h('ul', { class: 'facts' }, ...s.facts.map((f) => h('li', { text: f }))) : null,
    s
      ? h(
          'div',
          { class: 'row' },
          h('button', { class: 'linkbtn', type: 'button', text: 'Field guide entry', onclick: () => { closeLightbox(); document.getElementById(`species-${p.species}`)?.scrollIntoView(); } }),
          h('a', { href: guideUrl(s), target: '_blank', rel: 'noopener', text: 'All About Birds ↗' }),
        )
      : null,
    c.body ? h('p', { class: 'gearline', text: [c.body, c.lens, settings].filter(Boolean).join(' · ') }) : null,
    lbList.length > 1 ? h('p', { class: 'gearline', text: `${state.lbIndex + 1} / ${lbList.length}` }) : null,
  ].filter(Boolean));

  if (hasLoc(p) && window.L) {
    const ll = [p.location.lat, p.location.lng];
    lbMap = L.map('lb-map', { scrollWheelZoom: false, attributionControl: true }).setView(ll, 15);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, className: 'dark-tiles', attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(lbMap);
    L.marker(ll, { title: locName(p) }).addTo(lbMap);
    setTimeout(() => lbMap && lbMap.invalidateSize(), 0);
  }
}

function wireLightbox() {
  const dlg = $('#lightbox');
  $('#lb-prev').onclick = () => step(-1);
  $('#lb-next').onclick = () => step(1);
  $('#lb-close').onclick = closeLightbox;
  dlg.addEventListener('close', () => {
    if (location.hash.startsWith('#photo/')) history.replaceState(null, '', location.pathname + location.search);
  });
  dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.classList.contains('lb-stage')) closeLightbox(); });
  document.addEventListener('keydown', (e) => {
    if (!dlg.open) return;
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === 'ArrowRight') step(1);
  });
  // Basic swipe support on touch screens.
  let x0 = null;
  dlg.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  dlg.addEventListener('touchend', (e) => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0;
    if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1);
    x0 = null;
  });
}

function openFromHash() {
  const m = location.hash.match(/^#photo\/(.+)$/);
  if (m && state.photos.some((p) => p.id === m[1])) openLightbox(m[1], state.photos);
}

// ---------- boot ----------
const bar = $('.topbar');
addEventListener('scroll', () => bar.classList.toggle('solid', scrollY > 80), { passive: true });

try {
  await load();
  renderSite();
  wireFilters();
  update();
  renderGuide();
  renderMap();
  wireLightbox();
  openFromHash();
  // Content renders after load, so re-apply section links like #guide once it exists.
  if (/^#(gallery|map|guide|about)$/.test(location.hash)) document.querySelector(location.hash)?.scrollIntoView();
} catch (err) {
  console.error(err);
  $('#grid').replaceChildren(
    h('p', { class: 'muted', text: 'Could not load the portfolio data. If you opened index.html directly from disk, run "npm start" and open http://localhost:4321 instead.' }),
  );
}
