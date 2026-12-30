import { createGlobe, distanceKm } from '/globe.js';

const $ = (id) => document.getElementById(id);
const NONE = '(none)'; // stands for a missing line or port
const PAGE = 200; // table rows added at a time

// Labels follow Terminal49's container status guide, which has none for "dropped" or "loaded".
const STATUS = {
  new: 'New', on_ship: 'On ship', available: 'Available', not_available: 'Not available',
  grounded: 'At terminal', awaiting_inland_transfer: 'Awaiting inland transfer', on_rail: 'On rail',
  picked_up: 'Picked up', off_dock: 'Available at shippers', delivered: 'Delivered',
  dropped: 'Dropped', loaded: 'Loaded', empty_returned: 'Empty returned',
};
const statusLabel = (s) => STATUS[s] || s || 'Unknown';

// The three stages of the journey, which the tabs and the table groups use.
const STAGES = { loading: 'Loading', arriving: 'Arriving', arrived: 'Arrived' };
const LANDED = new Set(['available', 'not_available', 'grounded', 'awaiting_inland_transfer', 'on_rail', 'picked_up', 'off_dock', 'delivered', 'dropped', 'empty_returned']);
const stageOf = (r) => (r.arrivedAt || LANDED.has(r.status) ? 'arrived' : r.departedAt || r.status === 'on_ship' ? 'arriving' : 'loading');

const LINE_COLORS = {
  MAEU: '#2f8fc4', SUDU: '#2f8fc4', MSCU: '#c79a1b', CMDU: '#3d5fb5', APLU: '#3d5fb5', HLCU: '#d9661f', ONEY: '#c9317f', COSU: '#4a7fd6',
  OOLU: '#b8433f', EGLV: '#2c8f55', HDMU: '#7a5cc0', YMLU: '#a3653a', ZIMU: '#5d7287', WHLC: '#2a9d94',
};
const lineColor = (scac) => LINE_COLORS[scac] || '#8893a0';
const brighten = (hex) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.65 + 255 * 0.35).toString(16).padStart(2, '0')).join('')}`; // to stand out on the dark globe
const OUTGOING = '#3ddc84', INCOMING = '#ff9d5c', ROUTE = '#8fc3ff';

// Container owner codes that belong to a shipping line, as line -> codes. Leasing companies' codes
// (TRHU, TEMU, TCNU...) are left out on purpose: their containers move between lines.
const OWNER_CODES = {
  MSCU: 'MSCU MSMU MSDU MEDU MSNU MSBU MSGU', MAEU: 'MAEU MRKU MSKU MRSU MNBU PONU MMAU MWCU SUDU HASU',
  CMDU: 'CMAU CGMU ECMU APZU APHU APRU', ONEY: 'ONEU NYKU KKFU KKTU MOAU MORU MOTU MOFU', HLCU: 'HLBU HLXU HAMU FANU UACU UASU',
  COSU: 'CSNU CSLU CCLU', OOLU: 'OOLU OOCU', EGLV: 'EMCU EGSU EGHU EITU EISU', HDMU: 'HDMU HMMU KOCU', YMLU: 'YMLU YMMU',
  WHLC: 'WHLU WHSU', ZIMU: 'ZIMU ZCSU', PCIU: 'PCIU', '12PD': 'SITU', SIKU: 'SIKU', SKLU: 'SKLU SKHU', KMTU: 'KMTU', TXZJ: 'TSSU', SMLM: 'SMCU',
};
const OWNERS = Object.fromEntries(Object.entries(OWNER_CODES).flatMap(([scac, codes]) => codes.split(' ').map((code) => [code, scac])));

let data = null;
let selectedLine = '', direction = 'all', stage = 'all', shown = PAGE;
const sort = { column: null, direction: 1 }; // no column: soonest arrival first, then latest arrived first

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const swatch = (scac) => {
  const node = el('i', { className: 'swatch' });
  node.style.background = lineColor(scac);
  return node;
};
function pressable(text, pressed, onclick, count) {
  const button = el('button', { type: 'button', onclick }, text);
  if (count != null) button.append(el('span', { className: 'count', textContent: count.toLocaleString() }));
  button.setAttribute('aria-pressed', String(pressed));
  return button;
}
// Replaces a list of buttons without losing keyboard focus.
function replaceKeepingFocus(host, nodes) {
  const index = [...host.querySelectorAll('button')].indexOf(document.activeElement);
  host.replaceChildren(...nodes);
  if (index >= 0) host.querySelectorAll('button')[index]?.focus({ preventScroll: true });
}

// ---- Dates ----

// Dates are shown as local dates at the port. If Terminal49 doesn't know the timezone, it sends local
// time marked as UTC, so UTC is the right way to read it.
function formatDate(iso, timeZone) {
  if (!iso) return '';
  const date = new Date(iso);
  if (isNaN(date)) return '';
  const options = { day: 'numeric', month: 'short', year: 'numeric' };
  try { return date.toLocaleDateString('en-AU', { ...options, timeZone: timeZone || 'UTC' }); }
  catch { return date.toLocaleDateString('en-AU', options); }
}
function formatTime(iso, timeZone) {
  const options = { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' };
  const date = new Date(iso);
  if (isNaN(date)) return String(iso ?? '');
  try { return date.toLocaleString('en-AU', timeZone ? { ...options, timeZone, timeZoneName: 'short' } : { ...options, timeZone: 'UTC' }); }
  catch { return date.toLocaleString('en-AU', { ...options, timeZone: 'UTC' }); }
}
const departure = (r) => r.departedAt || r.etdAt;
const arrival = (r) => r.arrivedAt || r.etaAt;

// ---- Ports ----

const countries = new Intl.DisplayNames('en', { type: 'region' });
function countryOf(code) {
  try { return countries.of(code.slice(0, 2)); } catch { return ''; }
}
const loadingPort = (r) => r.polCode || r.polName || NONE;
const dischargePort = (r) => r.podCode || r.podName || NONE;
function portName(key) {
  for (const r of data.containers) {
    if (loadingPort(r) === key) return r.polName;
    if (dischargePort(r) === key) return r.podName;
  }
  return data.options.ports.find(([code]) => code === key)?.[1] || key;
}
const placeOf = (key) => {
  if (data.places?.[key]) return data.places[key];
  const known = data.options.ports.find(([code]) => code === key);
  return known ? [known[2], known[3]] : null;
};

// ---- Filters ----

const lineKey = (r) => r.lineScac || r.lineName || NONE;
const searchText = new WeakMap();
function textOf(r) {
  if (!searchText.has(r)) {
    searchText.set(r, [r.number, r.billOfLading, r.vessel, r.voyage, r.lineName, r.lineScac, r.polName, r.polCode, r.podName, r.podCode,
      r.polCode && countryOf(r.polCode), r.podCode && countryOf(r.podCode)].filter(Boolean).join(' ').toLowerCase());
  }
  return searchText.get(r);
}

// Leaves out the filters named in `except`, so a list of choices keeps showing its alternatives.
function filterRows(...except) {
  const use = (name) => !except.includes(name);
  const words = $('search').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const port = use('port') && $('port').value, status = $('status').value;
  const way = use('direction') ? direction : 'all';
  return data.containers.filter((r) =>
    (!port || (way !== 'in' && loadingPort(r) === port) || (way !== 'out' && dischargePort(r) === port))
    && (!use('line') || !selectedLine || lineKey(r) === selectedLine)
    && (!use('stage') || stage === 'all' || stageOf(r) === stage)
    && (!status || r.status === status)
    && words.every((w) => textOf(r).includes(w)));
}

function selectPort(key) {
  $('port').value = $('port').value === key ? '' : key;
  direction = 'all';
  update();
}
function selectLine(key) {
  selectedLine = selectedLine === key ? '' : key;
  update();
}
function update() {
  shown = PAGE;
  render();
}

function countBy(rows, keysOf) {
  const counts = new Map();
  for (const r of rows) for (const key of new Set(keysOf(r))) counts.set(key, (counts.get(key) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
}

function fillSelects() {
  const fill = (select, all, yours, others) => {
    const previous = select.value;
    const group = (label, list) => el('optgroup', { label }, ...list.map(([value, textContent]) => el('option', { value, textContent })));
    select.replaceChildren(el('option', { value: '', textContent: all }));
    if (yours.length) select.append(group('In your containers', yours));
    if (others.length) select.append(group('No containers yet', others));
    if ([...select.options].some((o) => o.value === previous)) select.value = previous;
  };
  const byName = (a, b) => a[1].localeCompare(b[1]);

  const ports = countBy(data.containers, (r) => [loadingPort(r), dischargePort(r)]).filter(([key]) => key !== NONE);
  const usedPorts = new Set(ports.map(([key]) => key));
  fill($('port'), 'All ports',
    ports.map(([key, n]) => [key, `${portName(key)} (${n})`]).sort(byName),
    data.options.ports.filter(([code]) => !usedPorts.has(code)).map(([code, name]) => [code, `${name}, ${countryOf(code)}`]).sort(byName));

  const statuses = countBy(data.containers, (r) => [r.status]).filter(([key]) => key);
  const usedStatuses = new Set(statuses.map(([key]) => key));
  fill($('status'), 'All statuses',
    statuses.map(([key, n]) => [key, `${statusLabel(key)} (${n})`]).sort(byName),
    Object.entries(STATUS).filter(([key]) => !usedStatuses.has(key))); // in journey order
}

// ---- Shipping lines, ports and globe ----

function renderLines() {
  const rows = filterRows('line', 'stage');
  const groups = new Map();
  for (const r of rows) {
    const key = lineKey(r);
    if (!groups.has(key)) groups.set(key, { key, scac: r.lineScac, name: r.lineName || 'Not known yet', total: 0, loading: 0, arriving: 0, arrived: 0 });
    const group = groups.get(key);
    group.total++;
    group[stageOf(r)]++;
  }
  const sorted = [...groups.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const all = { key: '', name: 'All lines', total: rows.length, loading: 0, arriving: 0, arrived: 0 };
  for (const g of sorted) for (const s of Object.keys(STAGES)) all[s] += g[s];

  replaceKeepingFocus($('lines'), [all, ...sorted].map((g) => {
    const choose = () => selectLine(g.key);
    const button = pressable(g.name, g.key === selectedLine, (e) => { e.stopPropagation(); choose(); });
    if (g.key) button.prepend(swatch(g.scac));
    return el('tr', { className: g.key === selectedLine ? 'selected' : '', onclick: choose }, el('th', { scope: 'row' }, button),
      ...Object.keys(STAGES).map((s) => el('td', { className: g[s] ? `tone ${s}` : 'zero', textContent: g[s].toLocaleString() })),
      el('td', { textContent: g.total.toLocaleString() }));
  }));
}

function renderPorts() {
  const ports = countBy(filterRows('port', 'direction'), (r) => [loadingPort(r), dischargePort(r)]).filter(([key]) => key !== NONE);
  const selected = $('port').value;
  if (selected && !ports.some(([key]) => key === selected)) ports.unshift([selected, 0]);
  replaceKeepingFocus($('ports'), ports.length
    ? ports.map(([key, n]) => pressable(portName(key), key === selected, () => selectPort(key), n))
    : [el('p', { className: 'muted', textContent: 'No ports for these filters.' })]);
}

let globe, detailGlobe;
function renderMap() {
  const port = $('port').value;
  const rows = filterRows();

  $('direction').hidden = !port;
  if (port) {
    const around = filterRows('direction');
    const choices = [['all', 'Both ways', around.length], ['out', 'Outgoing', around.filter((r) => loadingPort(r) === port).length], ['in', 'Incoming', around.filter((r) => dischargePort(r) === port).length]];
    replaceKeepingFocus($('direction'), choices.map(([key, name, n]) => {
      const button = pressable(name, direction === key, () => { direction = key; update(); }, n);
      if (key !== 'all') {
        const mark = el('i', { className: 'swatch' });
        mark.style.background = key === 'out' ? OUTGOING : INCOMING;
        button.prepend(mark);
      }
      return button;
    }));
  }

  const routes = new Map(), unplaced = new Set();
  for (const r of rows) {
    const from = loadingPort(r), to = dischargePort(r);
    for (const key of [from, to]) if (key !== NONE && !placeOf(key)) unplaced.add(portName(key));
    if (!placeOf(from) || !placeOf(to)) continue;
    const id = `${from}>${to}`;
    if (!routes.has(id)) routes.set(id, { from: placeOf(from), to: placeOf(to), color: from === port ? OUTGOING : INCOMING, count: 0, rows: [] });
    routes.get(id).count++;
    routes.get(id).rows.push(r);
  }
  const points = countBy(rows, (r) => [loadingPort(r), dischargePort(r)])
    .filter(([key]) => placeOf(key) && key !== port)
    .map(([key]) => ({ key, at: placeOf(key), label: portName(key), size: 4 }));
  if (port && placeOf(port)) points.unshift({ key: port, at: placeOf(port), label: portName(port), size: 7, color: '#ffd166' });

  $('map-title').textContent = port ? portName(port) : 'All routes';
  const places = points.length ? `${plural(routes.size, 'route')} between ${plural(points.length, 'port')}` : 'No routes to show';
  if (!port) for (const route of routes.values()) route.color = brighten(lineColor(countBy(route.rows, (r) => [r.lineScac])[0][0]));
  const busiest = Math.max(1, ...[...routes.values()].map((r) => r.count));
  const crowded = routes.size > 30; // thinner, see-through lines, so the map stays readable
  globe.show({
    points, focus: port ? placeOf(port) : null,
    routes: [...routes.values()].map((r) => ({ ...r, color: crowded ? `${r.color}80` : r.color, width: crowded ? 1.2 : 1.5 + (busiest > 1 ? 1.5 * r.count / busiest : 0.5) })),
  }, `Globe: ${places}`);
  $('map-note').textContent = `${places}. Drag to turn, or select a port. ${port ? '' : 'Routes have the colour of their main shipping line. '}Lines are direct, not the ship's actual path.${unplaced.size ? ` Position not known: ${[...unplaced].join(', ')}.` : ''} Imagery: NASA Blue Marble.`;
}

// ---- Container list ----

const portButton = (key, name) => (name ? el('button', { type: 'button', className: 'link', textContent: name, title: `Show ${name}`, onclick: (e) => { e.stopPropagation(); $('port').value = ''; selectPort(key); } }) : '–');
const COLUMNS = [
  { title: 'Container', sort: (r) => r.number, cell: (r) => [el('button', { type: 'button', className: 'open', textContent: r.number || 'View details' }), r.size] },
  { title: 'Shipping line', sort: (r) => r.lineName, cell: (r) => [r.lineName ? el('span', { className: 'line-name' }, swatch(r.lineScac), r.lineName) : '–', r.lineScac] },
  { title: 'Vessel', sort: (r) => r.vessel, cell: (r) => [r.vessel, r.voyage && `Voyage ${r.voyage}`] },
  { title: 'Loading port', sort: (r) => r.polName, cell: (r) => [portButton(loadingPort(r), r.polName), r.polCode] },
  { title: 'Destination', sort: (r) => r.podName, cell: (r) => [portButton(dischargePort(r), r.podName), [r.podCode, r.terminal].filter(Boolean).join(', ')] },
  { title: 'Departure', sort: (r) => departure(r) && Date.parse(departure(r)), cell: (r) => [formatDate(departure(r), r.polTimezone), r.departedAt ? 'Departed' : r.etdAt ? 'Estimated' : ''] },
  { title: 'Arrival', sort: (r) => arrival(r) && Date.parse(arrival(r)), cell: (r) => [formatDate(arrival(r), r.timezone), r.arrivedAt ? 'Arrived' : r.etaAt ? 'Estimated' : ''] },
  { title: 'Status', sort: (r) => statusLabel(r.status), cell: (r) => [statusBadge(r), r.holds.length ? plural(r.holds.length, 'hold') : ''] },
  { title: 'Last free day', sort: (r) => r.lastFreeDay && Date.parse(r.lastFreeDay), cell: (r) => [formatDate(r.lastFreeDay, r.timezone)] },
  { title: 'Bill of lading', sort: (r) => r.billOfLading, cell: (r) => [r.billOfLading] },
];
const statusBadge = (r) => el('span', { className: `status ${stageOf(r)}`, textContent: statusLabel(r.status) });

const STAGE_ORDER = Object.keys(STAGES);
function compare(a, b) {
  const stages = STAGE_ORDER.indexOf(stageOf(a)) - STAGE_ORDER.indexOf(stageOf(b));
  if (stages) return stages;
  const byArrival = sort.column == null;
  const get = COLUMNS[byArrival ? 6 : sort.column].sort;
  const way = byArrival ? (stageOf(a) === 'arrived' ? -1 : 1) : sort.direction;
  const x = get(a), y = get(b);
  const noX = x == null || x === '', noY = y == null || y === '';
  if (noX || noY) return noX - noY; // blanks last, whichever way it is sorted
  return way * (typeof x === 'number' ? x - y : String(x).localeCompare(String(y)));
}

function renderList() {
  const rows = filterRows().sort(compare);
  const anyStage = filterRows('stage');
  const stageCount = (list) => Object.fromEntries(STAGE_ORDER.map((s) => [s, list.filter((r) => stageOf(r) === s).length]));
  const tabCounts = stageCount(anyStage), counts = stageCount(rows);

  replaceKeepingFocus($('tabs'), [['all', 'All', anyStage.length], ...STAGE_ORDER.map((s) => [s, STAGES[s], tabCounts[s]])]
    .map(([key, name, n]) => Object.assign(pressable(name, stage === key, () => { stage = key; update(); }, n), { className: key })));

  COLUMNS.forEach((_, i) => {
    const th = $('head').children[i];
    if (i === sort.column) th.setAttribute('aria-sort', sort.direction > 0 ? 'ascending' : 'descending');
    else th.removeAttribute('aria-sort');
  });

  const nodes = [];
  rows.slice(0, shown).forEach((r, i, list) => {
    const s = stageOf(r);
    if (!i || stageOf(list[i - 1]) !== s) {
      nodes.push(el('tr', { className: `group ${s}` }, el('th', { colSpan: COLUMNS.length, scope: 'colgroup' }, el('span', {}, `${STAGES[s]} containers`, el('span', { className: 'count', textContent: counts[s].toLocaleString() })))));
    }
    const row = el('tr', { className: r.id === opened?.id ? 'selected' : '', onclick: () => { if (!String(getSelection())) openDetails(r); } }, // not while selecting text to copy
      ...COLUMNS.map((col) => {
        const [main, sub] = col.cell(r);
        const td = el('td', {}, main || '–');
        if (sub) td.append(el('small', { textContent: sub }));
        return td;
      }));
    row.dataset.id = r.id;
    nodes.push(row);
  });
  $('rows').replaceChildren(...nodes);
  $('more').hidden = rows.length <= shown;
  $('more').textContent = `Show ${Math.min(PAGE, rows.length - shown).toLocaleString()} more (${shown.toLocaleString()} of ${rows.length.toLocaleString()} shown)`;

  const all = data.containers.length;
  const breakdown = (get) => countBy(rows, (r) => [get(r) || 'not known']).slice(0, 5).map(([name, n]) => `${name} ${n.toLocaleString()}`).join(', ');
  $('summary').textContent = (rows.length === all ? plural(all, 'container') : `${rows.length.toLocaleString()} of ${plural(all, 'container')}`)
    + (rows.length ? `. By line: ${breakdown((r) => r.lineName)}. By type: ${breakdown((r) => r.size)}.` : '.');
  $('stack').replaceChildren(...rows.slice(0, 120).map((r) => {
    const box = el('i', { title: [r.lineName, r.number].filter(Boolean).join(', ') });
    box.style.backgroundColor = lineColor(r.lineScac);
    return box;
  }));
  renderEmpty(rows.length, all);
}

// When a search finds nothing, says whether that number is in the database, and offers to add it.
function renderEmpty(found, all) {
  $('empty').hidden = found > 0;
  if (found) return;
  const number = clean($('search').value);
  if (!all) {
    $('empty').textContent = 'Your Terminal49 account has no containers yet. Track a bill of lading, booking or container number in Terminal49 and it will appear here.';
  } else if (data.containers.some((r) => r.number === number)) {
    $('empty').textContent = `${number} is hidden by the other filters. Clear them to see it.`;
  } else if (saved.has(number)) {
    $('empty').textContent = `${number} is in your container database, but Terminal49 is not tracking it. Track it in Terminal49 and it will appear here.`;
  } else if (isValid(number)) {
    $('empty').replaceChildren(`Terminal49 is not tracking ${number}. `, el('button', { type: 'button', className: 'link', textContent: 'Add it to your database', onclick: () => {
      saved.set(number, { line: OWNERS[number.slice(0, 4)] || '', added: new Date().toISOString() });
      if (!store()) saved.delete(number);
      renderDatabase();
      renderEmpty(found, all);
    } }));
  } else $('empty').textContent = 'No containers match these filters.';
}

function render() {
  if (!data) return;
  renderLines();
  renderPorts();
  renderMap();
  renderList();
}

// ---- Details of one container: every field Terminal49 returns ----

const EVENTS = {
  empty_out: 'Empty container picked up', full_in: 'Full container received at port',
  vessel_loaded: 'Loaded on vessel', vessel_departed: 'Vessel departed',
  vessel_arrived: 'Vessel arrived', vessel_berthed: 'Vessel berthed', vessel_discharged: 'Unloaded from vessel',
  transshipment_arrived: 'Arrived at transshipment port', transshipment_discharged: 'Unloaded at transshipment port',
  transshipment_loaded: 'Loaded at transshipment port', transshipment_departed: 'Departed transshipment port',
  feeder_arrived: 'Feeder vessel arrived', feeder_discharged: 'Unloaded from feeder vessel',
  feeder_loaded: 'Loaded on feeder vessel', feeder_departed: 'Feeder vessel departed',
  rail_loaded: 'Loaded on rail', rail_departed: 'Rail departed', rail_arrived: 'Rail arrived', rail_unloaded: 'Unloaded from rail',
  arrived_at_inland_destination: 'Arrived at inland destination',
  available: 'Available for pickup', not_available: 'Not available for pickup',
  full_out: 'Full container collected', delivered: 'Delivered', empty_in: 'Empty container returned',
};
const SOURCES = { ais: 'Vessel position (AIS)' };

const FIELD_NAMES = {
  created_at: 'Added to Terminal49', terminal_checked_at: 'Terminal last checked',
  pol_vessel_loaded_at: 'Loaded on vessel', pol_vessel_departed_at: 'Vessel departed loading port',
  pod_arrived_at: 'Arrived at discharge port', pod_discharged_at: 'Unloaded at discharge port',
  pickup_appointment_on: 'Pickup appointment date', delivery_appointment_on: 'Delivery appointment date',
  pod_full_out_chassis_number: 'Chassis number at collection', ref_numbers: 'Reference numbers',
  empty_out_at: 'Empty container picked up', pol_full_in_at: 'Full container received at loading port',
  pod_full_out_at: 'Full container collected', final_destination_full_out_at: 'Full container collected at final destination',
  empty_terminated_at: 'Empty container returned', weight_in_lbs: 'Weight', number: 'Container number',
  bl_number: 'Bill of lading', bill_of_lading_number: 'Bill of lading number', user_provided_mbl_number: 'Bill of lading you entered', user_provided_booking_number: 'Booking number you entered',
  provided_data: 'Terminal reports',
};
const WORDS = {
  pod: 'discharge port', pol: 'loading port', lading: 'loading', lfd: 'last free day', ind: 'inland destination', ssl: 'shipping line',
  eta: 'estimated arrival', ata: 'actual arrival', etd: 'estimated departure', atd: 'actual departure',
  locode: 'code', scac: 'SCAC', imo: 'IMO', firms: 'FIRMS', smdg: 'SMDG', bic: 'BIC', id: 'ID',
};
function fieldName(path) {
  const text = path.map((key) => FIELD_NAMES[key]
    || key.replace(/_(at|on)$/, '').split('_').map((w) => WORDS[w] || w).join(' ')).join(': ');
  return text[0].toUpperCase() + text.slice(1);
}
const plain = (text) => String(text ?? '').replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());

// Each time is shown in the timezone of the place it happened.
function zoneFor(key, { container, shipment }) {
  if (/^(created|updated|terminal_checked)_at$|tracking/.test(key)) return Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (/^(pol_|empty_out)/.test(key)) return shipment.pol_timezone;
  if (/^empty_terminated/.test(key)) return container.empty_terminated_timezone;
  if (/^destination_/.test(key)) return shipment.destination_timezone;
  if (/^(final_destination|delivered|delivery|ind_)/.test(key)) return container.final_destination_timezone;
  return container.pod_timezone || shipment.pod_timezone;
}

function fieldValue(path, value, details) {
  if (value === true) return 'Yes';
  if (value === false) return 'No';
  if (Array.isArray(value)) return value.map((v) => (typeof v === 'object' ? JSON.stringify(v) : v)).join(', ');
  const key = path[0];
  if (key === 'current_status') return statusLabel(value);
  if (key === 'weight_in_lbs') return `${value.toLocaleString()} lb (${Math.round(value * 0.45359237).toLocaleString()} kg)`;
  if (key === 'equipment_length') return `${value} ft`;
  if (/^\d{4}-\d\d-\d\d$/.test(value)) return formatDate(value);
  if (/^\d{4}-\d\d-\d\dT/.test(value)) {
    const zone = zoneFor(key, details);
    return /lfd|deadlines/.test(path.join()) ? formatDate(value, zone) : formatTime(value, zone);
  }
  return /^[a-z]+(_[a-z]+)*$/.test(value) ? plain(value) : String(value);
}

// Turns nested fields into one flat list of [path, value].
const flatten = (object, path = []) => Object.entries(object).flatMap(([key, value]) =>
  value && typeof value === 'object' && !Array.isArray(value) ? flatten(value, [...path, key]) : [[[...path, key], value]]);

function fieldList(object, details, skip = []) {
  return el('dl', { className: 'fields' }, ...flatten(object).filter(([path]) => !skip.includes(path[0])).map(([path, value]) => {
    const blank = value == null || value === '' || (Array.isArray(value) && !value.length);
    return el('div', { className: blank ? 'is-empty' : '' },
      el('dt', { textContent: fieldName(path) }),
      el('dd', { textContent: blank ? '–' : fieldValue(path, value, details) }));
  }));
}

function smallTable(titles, rows) {
  return el('div', { className: 'scroll' }, el('table', {},
    el('thead', {}, el('tr', {}, ...titles.map((t) => el('th', { scope: 'col', textContent: t })))),
    el('tbody', {}, ...rows.map((cells) => el('tr', {}, ...cells.map((c) => el('td', { textContent: c || '–' })))))));
}

const heading = (text) => el('h3', { textContent: text });
const note = (text) => el('p', { className: 'muted', textContent: text });

// The journey in five steps. A step counts as done if it has a date, or if the status is already past it.
function renderSteps(r, container = {}) {
  const reached = { on_ship: 2, picked_up: 4, delivered: 4, dropped: 4, empty_returned: 5 }[r.status] || (LANDED.has(r.status) ? 3 : 0);
  const from = r.polName || 'loading port', to = r.podName || 'destination';
  const collected = container.pod_full_out_at || container.final_destination_full_out_at;
  const steps = [
    [`Received at ${from}`, container.pol_full_in_at, r.polTimezone],
    [`${r.departedAt || reached >= 2 ? 'Departed' : 'Departs'} ${from}`, r.departedAt, r.polTimezone, r.etdAt],
    [`${r.arrivedAt || reached >= 3 ? 'Arrived at' : 'Arrives at'} ${to}`, r.arrivedAt, r.timezone, r.etaAt],
    ['Collected', collected, r.timezone],
    ['Empty returned', container.empty_terminated_at, container.empty_terminated_timezone || r.timezone],
  ];
  const last = Math.max(reached, steps.findLastIndex(([, date]) => date) + 1);
  $('steps').replaceChildren(...steps.map(([name, date, zone, estimate], i) => {
    const item = el('li', { className: i < last ? 'done' : '' }, el('strong', { textContent: name }),
      el('span', { className: 'muted', textContent: date ? formatDate(date, zone) : i < last ? 'Date not reported' : estimate ? `${formatDate(estimate, zone)} (estimated)` : 'Not yet' }));
    if (i === last - 1) item.setAttribute('aria-current', 'step');
    return item;
  }));
}

function renderFacts(r) {
  const from = placeOf(loadingPort(r)), to = placeOf(dischargePort(r));
  const km = from && to && distanceKm(from, to);
  const days = r.etaAt && !r.arrivedAt ? Math.ceil((Date.parse(r.etaAt) - Date.now()) / 864e5) : null;
  const withCode = (name, code) => (name && code && name !== code ? `${name} (${code})` : name);
  const facts = [
    ['Loading port', withCode(r.polName, r.polCode)],
    ['Destination', withCode(r.podName, r.podCode)],
    ['Terminal', r.terminal],
    [r.departedAt ? 'Departed' : 'Estimated departure', formatDate(departure(r), r.polTimezone)],
    [r.arrivedAt ? 'Arrived' : 'Estimated arrival', formatDate(arrival(r), r.timezone) + (days > 0 ? `, in ${plural(days, 'day')}` : '')],
    ['Vessel', [r.vessel, r.voyage && `voyage ${r.voyage}`].filter(Boolean).join(', ')],
    ['Shipping line', withCode(r.lineName, r.lineScac)],
    ['Type', r.size],
    ['Bill of lading', r.billOfLading],
    ['Last free day', formatDate(r.lastFreeDay, r.timezone)],
    ['Holds', r.holds.join(', ')],
    ['Direct distance', km && `${km.toLocaleString()} km (${Math.round(km / 1.852).toLocaleString()} nautical miles)`],
  ];
  $('facts').replaceChildren(...facts.filter(([, value]) => value).map(([name, value]) => el('div', {}, el('dt', { textContent: name }), el('dd', { textContent: value }))));

  // There is no live position here, so the ship is placed by how much of the trip's time has passed.
  let ship = null;
  if (stageOf(r) === 'arriving' && r.departedAt && r.etaAt) {
    const start = Date.parse(r.departedAt), end = Date.parse(r.etaAt);
    if (end > start) ship = Math.max(0.03, Math.min(0.97, (Date.now() - start) / (end - start)));
  }
  const points = [];
  if (from) points.push({ key: 'from', at: from, label: r.polName, size: 6, color: OUTGOING });
  if (to) points.push({ key: 'to', at: to, label: r.podName, size: 6, color: INCOMING });
  detailGlobe.show({ points, routes: from && to ? [{ from, to, color: ROUTE, width: 3, ship }] : [] }, `Globe: ${r.polName || 'unknown'} to ${r.podName || 'unknown'}`);
  $('detail-note').textContent = !from || !to ? 'The position of one or both ports is not known.'
    : `Direct line between the ports.${ship == null ? '' : ' The ship is placed by its dates, not by a live position.'}`;
}

function renderDetails(row, details) {
  const { container, shipment, terminal, events } = details;
  const holds = container.holds_at_pod_terminal || [];
  const fees = container.fees_at_pod_terminal || [];
  renderSteps(row, container);

  const toggle = el('input', { type: 'checkbox' });
  const all = el('details', { className: 'all-fields' },
    el('summary', { textContent: 'All fields from Terminal49' }),
    el('label', { className: 'check' }, toggle, 'Show empty fields'),
    heading('Container'), fieldList(container, details, ['holds_at_pod_terminal', 'fees_at_pod_terminal']),
    heading('Shipment'), fieldList(shipment, details),
    heading('Discharge terminal'), Object.keys(terminal).length ? fieldList(terminal, details) : note('Not known yet.'));
  toggle.onchange = () => all.classList.toggle('show-empty', toggle.checked);

  $('detail-body').replaceChildren(
    heading('Journey'),
    events.length
      ? smallTable(['Event', 'When (local time there)', 'Where', 'Source'], events.map((e) => {
          const [, estimated, name] = e.event.match(/^container\.transport\.(estimated\.)?(.+)$/) || [null, '', e.event];
          return [(EVENTS[name] || plain(name)) + (estimated ? ' (estimated)' : ''), formatTime(e.timestamp, e.timezone),
            e.location_locode && portName(e.location_locode), SOURCES[e.data_source] || plain(e.data_source)];
        }))
      : note('No journey events yet.'),
    el('div', { className: 'two' },
      el('div', {}, heading('Holds at the terminal'),
        holds.length ? smallTable(['Hold', 'Code', 'Status'], holds.map((h) => [h.description, h.name, plain(h.status)])) : note('No holds reported.')),
      el('div', {}, heading('Fees at the terminal'),
        fees.length ? smallTable(['Fee', 'Amount'], fees.map((f) => [plain(f.type), [f.amount, f.currency_code].filter((v) => v != null).join(' ')])) : note('No fees reported.'))),
    all);
}

let opened = null;
function markOpened() {
  for (const tr of $('rows').children) tr.classList.toggle('selected', Boolean(opened) && tr.dataset.id === opened.id);
}
async function openDetails(row) {
  opened = row;
  markOpened();
  $('detail').hidden = false;
  $('detail').className = `panel detail ${stageOf(row)}`;
  $('detail-title').textContent = row.number || 'Container';
  $('detail-sub').replaceChildren(statusBadge(row), [row.lineName, row.size].filter(Boolean).join(', '));
  renderSteps(row);
  renderFacts(row);
  $('detail-body').replaceChildren(note('Loading the full journey…'));
  $('detail').focus({ preventScroll: true });
  $('detail').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  try {
    const res = await fetch(`/api/containers/${encodeURIComponent(row.id)}`);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error);
    if (opened === row) renderDetails(row, body); // unless another one was opened meanwhile
  } catch (err) {
    if (opened === row) $('detail-body').replaceChildren(el('p', { textContent: errorText(err) }));
  }
}
function closeDetails() {
  const id = opened?.id;
  opened = null;
  markOpened();
  $('detail').hidden = true;
  const row = [...$('rows').children].find((tr) => tr.dataset.id === id);
  row?.querySelector('.open').focus(); // back to where they were
}

// ---- Container database: numbers saved in this browser, next to the ones Terminal49 tracks ----

const STORE = 'container-database';
const saved = new Map(); // number -> { line, added }
try { for (const [number, line, added] of JSON.parse(localStorage.getItem(STORE)) || []) saved.set(number, { line, added }); } catch { /* start empty */ }
function store() {
  try {
    localStorage.setItem(STORE, JSON.stringify([...saved].map(([number, { line, added }]) => [number, line, added])));
    return true;
  } catch { return false; }
}

const clean = (text) => text.toUpperCase().replace(/[^A-Z0-9]/g, '');
// The last digit is a check digit worked out from the first ten characters (ISO 6346).
function isValid(number) {
  if (!/^[A-Z]{3}[UJZ]\d{7}$/.test(number)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const letter = number.charCodeAt(i) - 65;
    sum += (i < 4 ? letter + 10 + Math.floor((letter + 9) / 10) : Number(number[i])) * 2 ** i; // letters skip 11, 22 and 33
  }
  return sum % 11 % 10 === Number(number[10]);
}

let databaseLine = null; // null means all lines
function renderDatabase() {
  const tracked = new Map((data?.containers || []).map((r) => [r.number, r]));
  const names = new Map(data?.options.lines || []);
  const entries = [
    ...[...saved].filter(([number]) => !tracked.has(number)).map(([number, s]) => ({ number, scac: s.line, line: names.get(s.line) || s.line || 'Not known', source: `Added ${formatDate(s.added, Intl.DateTimeFormat().resolvedOptions().timeZone)}` })).reverse(),
    ...[...tracked.values()].map((r) => ({ number: r.number, scac: r.lineScac, line: r.lineName || 'Not known', source: data.sample ? 'Sample' : 'Terminal49', row: r })),
  ];
  const lines = countBy(entries, (e) => [e.line]);
  if (databaseLine != null && !lines.some(([name]) => name === databaseLine)) databaseLine = null;
  const choose = (name) => () => { databaseLine = name; renderDatabase(); };
  replaceKeepingFocus($('db-lines'), [pressable('All', databaseLine == null, choose(null), entries.length),
    ...lines.map(([name, n]) => pressable(name, name === databaseLine, choose(name), n))]);

  const wanted = clean($('db-search').value);
  const list = entries.filter((e) => (databaseLine == null || e.line === databaseLine) && (e.number || '').includes(wanted));
  $('db-rows').replaceChildren(...list.slice(0, PAGE).map(({ number, scac, line, source, row }) => el('tr', {},
    el('td', { className: 'number', textContent: number || '–' }),
    el('td', {}, el('span', { className: 'line-name' }, swatch(scac), line)),
    el('td', { className: row ? '' : 'muted', textContent: row ? `${row.polName || 'Not known'} to ${row.podName || 'not known'}` : 'Not tracked yet' }),
    el('td', { textContent: source }),
    el('td', {}, row
      ? el('button', { type: 'button', className: 'link', textContent: 'Track', ariaLabel: `Track ${number}`, onclick: () => openDetails(row) })
      : el('button', { type: 'button', className: 'link', textContent: 'Remove', ariaLabel: `Remove ${number}`, onclick: () => { saved.delete(number); store(); renderDatabase(); } })))));
  $('db-note').textContent = !list.length ? 'No containers here.' : list.length > PAGE ? `Showing the first ${PAGE} of ${list.length.toLocaleString()}. Search to find others.` : '';
}

// ---- Loading ----

const errorText = (err) => (err instanceof TypeError ? 'Could not reach the dashboard server. Check that it is still running.' : err.message);

async function load(refresh) {
  $('refresh').disabled = true;
  $('refresh').textContent = 'Loading…';
  try {
    const res = await fetch('/api/containers' + (refresh ? '?refresh' : ''));
    const body = await res.json();
    if (!res.ok) throw new Error(body.error);
    data = body;
    $('error').hidden = true;
    $('sample').hidden = !data.sample;
    $('limit').hidden = data.total <= data.containers.length;
    $('limit').textContent = `Showing the newest ${data.containers.length.toLocaleString()} of ${data.total.toLocaleString()} containers. Filters and counts cover only these. Raise MAX_CONTAINERS in .env to load more.`;
    $('loaded').textContent = `Loaded ${new Date(data.loadedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    if (selectedLine && !data.containers.some((r) => lineKey(r) === selectedLine)) selectedLine = '';
    fillSelects();
    render();
    renderDatabase();
  } catch (err) {
    if (err instanceof TypeError) console.error(err);
    $('error').textContent = errorText(err);
    $('error').hidden = false;
    if (!data) $('summary').textContent = 'No containers loaded.';
  } finally {
    $('refresh').disabled = false;
    $('refresh').textContent = 'Refresh';
  }
}

globe = createGlobe($('globe'), selectPort);
detailGlobe = createGlobe($('detail-globe'));
COLUMNS.forEach((col, i) => {
  const button = el('button', { type: 'button', textContent: col.title });
  button.onclick = () => {
    sort.direction = sort.column === i ? -sort.direction : 1;
    sort.column = i;
    update();
  };
  $('head').append(el('th', { scope: 'col' }, button));
});
$('port').onchange = () => { direction = 'all'; update(); };
$('status').onchange = update;
$('search').oninput = update;
$('db-search').oninput = renderDatabase;
$('more').onclick = () => { shown += PAGE; render(); };
$('filters').onsubmit = (e) => e.preventDefault();
$('filters').onreset = () => setTimeout(() => { // after the browser has cleared the fields
  selectedLine = '';
  direction = stage = 'all';
  update();
});
$('detail-close').onclick = closeDetails;
$('detail').onkeydown = (e) => { if (e.key === 'Escape') closeDetails(); };
$('refresh').onclick = () => load(true);
renderDatabase();
load(false);
