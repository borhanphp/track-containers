// Serves the dashboard and reads containers from Terminal49.
// The API key stays here: Terminal49's docs say not to put it in browser code.

import http from 'node:http';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createContainerFile } from './container-file.js';
import { PORTS } from './ports.js';
import { sampleContainers, sampleDetails, sampleLines } from './sample-data.js';

const fromHere = (path) => fileURLToPath(new URL(path, import.meta.url));
if (existsSync(fromHere('.env'))) process.loadEnvFile(fromHere('.env'));

const API_KEY = (process.env.TERMINAL49_API_KEY || '').trim();
const API_URL = process.env.TERMINAL49_API_URL || 'https://api.terminal49.com/v2';
const PORT = Number(process.env.PORT) || 3049;
const MAX_CONTAINERS = Number(process.env.MAX_CONTAINERS) || 2000;
const PAGE_SIZE = 50; // the most Terminal49 allows
const PARALLEL_REQUESTS = 5;
const CACHE_MS = 60_000;

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function callApi(path, body) {
  let res;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Token ${API_KEY}`,
        Accept: 'application/vnd.api+json, application/json',
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new ApiError(502, `Could not reach Terminal49 (${err.name === 'TimeoutError' ? 'timed out' : err.message}).`);
  }

  const reply = await res.json().catch(() => null);
  if (res.ok && reply?.data) return reply;

  const first = reply?.errors?.[0];
  const detail = first?.detail || first?.title || `HTTP ${res.status}`;
  if (res.status === 401 || res.status === 403) {
    throw new ApiError(
      res.status,
      `Terminal49 refused the API key: ${detail}. Check TERMINAL49_API_KEY in .env. On the free plan, reading containers also needs full API access, which you turn on from the Developers page.`,
    );
  }
  if (res.status === 429) {
    const wait = res.headers.get('retry-after');
    throw new ApiError(429, `Terminal49's request limit was reached. Try again in ${wait ? `${wait} seconds` : 'a minute'}.`);
  }
  throw new ApiError(502, `Terminal49 returned an error: ${detail}.`);
}

function fetchPage(page) {
  const params = new URLSearchParams({
    'page[number]': page,
    'page[size]': PAGE_SIZE,
    include: 'shipment,pod_terminal',
    sort: '-created_at', // stays put while we page through
  });
  return callApi(`/containers?${params}`);
}

// Every line Terminal49 supports, as [scac, name]. Loaded once, because it rarely changes.
let lines = null;
async function getLines() {
  if (!API_KEY) return sampleLines;
  if (lines) return lines;
  try {
    const { data } = await callApi('/shipping_lines');
    lines = data
      .filter((l) => l.attributes.scac !== 'TEST') // Terminal49's own test carrier
      .map((l) => [l.attributes.scac, l.attributes.short_name || l.attributes.name]);
    return lines;
  } catch (err) {
    console.error(`Could not load the shipping line list: ${err.message}`);
    return []; // the filter still lists the lines in your containers
  }
}

const containerFile = createContainerFile(fromHere('containers.csv'), fromHere('lookups.json'));

// Predicts which line is moving a container. This does not start tracking it.
async function predictLine(number) {
  if (!API_KEY) throw new ApiError(400, 'Looking up a shipping line needs a Terminal49 API key in .env.');
  const { data } = await callApi('/tracking_requests/infer_number', { number });
  const { decision, selected } = data.attributes.shipping_line || {};
  const found = decision !== 'no_prediction' && selected?.scac;
  return { scac: found ? selected.scac : null, confidence: found ? selected.confidence : null };
}

const SIZE_WORDS = { high_cube: 'high cube' };

// Port and shipping line are on the shipment, not on the container.
function toRow(container, included) {
  const related = (name) => {
    const ref = container.relationships?.[name]?.data;
    return (ref && included.get(`${ref.type}:${ref.id}`)?.attributes) || {};
  };
  const c = container.attributes || {};
  const s = related('shipment');
  const terminal = related('pod_terminal');

  return {
    id: container.id,
    number: c.number,
    size: [
      c.equipment_length && `${c.equipment_length} ft`,
      SIZE_WORDS[c.equipment_height] || c.equipment_height,
      c.equipment_type,
    ].filter(Boolean).join(' '),
    status: c.current_status || null,
    lineScac: s.shipping_line_scac || null,
    lineName: s.shipping_line_short_name || s.shipping_line_name || s.shipping_line_scac || null,
    billOfLading: s.bill_of_lading_number || null,
    polCode: s.port_of_lading_locode || null,
    polName: s.port_of_lading_name || s.port_of_lading_locode || null,
    podCode: s.port_of_discharge_locode || null,
    podName: s.port_of_discharge_name || s.port_of_discharge_locode || null,
    terminal: terminal.nickname || terminal.name || null,
    vessel: s.pod_vessel_name || null,
    voyage: s.pod_voyage_number || null,
    arrivedAt: c.pod_arrived_at || s.pod_ata_at || null,
    etaAt: s.pod_eta_at || null,
    timezone: c.pod_timezone || s.pod_timezone || null,
    lastFreeDay: c.pickup_lfd || null,
    holds: (c.holds_at_pod_terminal || []).filter((h) => h.status !== 'pending').map((h) => h.description || h.name).filter(Boolean),
  };
}

// Everything Terminal49 has on one container, with its own field names.
async function fetchDetails(id) {
  if (!API_KEY) {
    const details = sampleDetails(id);
    if (!details) throw new ApiError(404, 'That sample container does not exist.');
    return details;
  }
  const { data, included = [] } = await callApi(`/containers/${encodeURIComponent(id)}?include=shipment,pod_terminal,transport_events`);
  const attributesOf = (type) => included.filter((r) => r.type === type).map((r) => r.attributes);
  return {
    container: data.attributes,
    shipment: attributesOf('shipment')[0] || {},
    terminal: attributesOf('terminal')[0] || {},
    events: attributesOf('transport_event')
      .filter((e) => !e.invalidated_at) // replaced by a later correction
      .sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp))),
  };
}

async function loadContainers() {
  if (!API_KEY) {
    const containers = sampleContainers();
    return { sample: true, containers, total: containers.length, loadedAt: new Date().toISOString() };
  }

  const first = await fetchPage(1);
  const total = first.meta?.total ?? first.data.length;
  const pageCount = Math.ceil(Math.min(total, MAX_CONTAINERS) / PAGE_SIZE);

  const pages = [first];
  for (let next = 2; next <= pageCount; next += PARALLEL_REQUESTS) {
    const numbers = [];
    for (let n = next; n < next + PARALLEL_REQUESTS && n <= pageCount; n++) numbers.push(n);
    pages.push(...(await Promise.all(numbers.map(fetchPage))));
  }

  const rows = new Map(); // by id, in case a container moves between pages while loading
  for (const page of pages) {
    const included = new Map((page.included || []).map((r) => [`${r.type}:${r.id}`, r]));
    for (const container of page.data) rows.set(container.id, toRow(container, included));
  }
  return { sample: false, containers: [...rows.values()], total, loadedAt: new Date().toISOString() };
}

let cache = null;
let loading = null;

async function getContainers(refresh) {
  if (!refresh && cache && Date.now() - Date.parse(cache.loadedAt) < CACHE_MS) return cache;
  loading ??= loadContainers().finally(() => { loading = null; });
  cache = await loading;
  return cache;
}

async function readJson(req) {
  // Other websites can't send this content type here without permission, so they can't use up lookups.
  if (!String(req.headers['content-type']).startsWith('application/json')) throw new ApiError(415, 'Send JSON.');
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 100_000) throw new ApiError(413, 'Too much data.');
  }
  try { return JSON.parse(text); } catch { throw new ApiError(400, 'That is not valid JSON.'); }
}

const FILES = {
  '/': ['index.html', 'text/html'],
  '/file': ['file.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
};

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'POST' && url.pathname === '/api/file/lookup') {
      const { numbers } = (await readJson(req)) || {};
      if (!Array.isArray(numbers)) throw new ApiError(400, 'Send a list of container numbers.');
      return sendJson(res, 200, await containerFile.lookUp(numbers.map(String), predictLine));
    }
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'Only GET is supported.' });
    if (Object.hasOwn(FILES, url.pathname)) {
      const [name, type] = FILES[url.pathname];
      const content = await readFile(fromHere(`public/${name}`));
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-cache' });
      return res.end(content);
    }
    if (url.pathname === '/api/file') {
      const p = url.searchParams;
      const [result, lines] = await Promise.all([
        containerFile.search({ query: p.get('q') || '', line: p.get('line') || '', page: Number(p.get('page')) || 1 }),
        getLines(),
      ]);
      return sendJson(res, 200, { ...result, lines });
    }
    if (url.pathname === '/api/containers') {
      const [list, lineOptions] = await Promise.all([getContainers(url.searchParams.has('refresh')), getLines()]);
      return sendJson(res, 200, { ...list, options: { lines: lineOptions, ports: PORTS } });
    }
    const one = url.pathname.match(/^\/api\/containers\/([\w-]+)$/);
    if (one) return sendJson(res, 200, await fetchDetails(one[1]));
    sendJson(res, 404, { error: 'Not found.' });
  } catch (err) {
    if (!(err instanceof ApiError)) console.error(err);
    sendJson(res, err.status || 500, { error: err instanceof ApiError ? err.message : 'Something went wrong on the server. See its log.' });
  }
});

// Only this computer can open it, because the page has no login.
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Container dashboard: http://localhost:${PORT}`);
  if (!API_KEY) console.log('No TERMINAL49_API_KEY set, so it is showing sample data.');
});
