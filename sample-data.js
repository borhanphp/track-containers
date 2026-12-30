// Made-up rows, shown only when TERMINAL49_API_KEY is not set.

const LINES = [
  ['MAEU', 'Maersk'],
  ['MSCU', 'MSC'],
  ['CMDU', 'CMA CGM'],
  ['HLCU', 'Hapag-Lloyd'],
  ['ONEY', 'ONE'],
];
const LOADING = [
  ['CNSHG', 'Shanghai'],
  ['SGSIN', 'Singapore'],
  ['CNNBG', 'Ningbo'],
  ['VNSGN', 'Ho Chi Minh City'],
];
const DISCHARGE = [
  ['USLAX', 'Los Angeles'],
  ['USLGB', 'Long Beach'],
  ['USNYC', 'New York'],
  ['USSAV', 'Savannah'],
];
const STATUSES = ['on_ship', 'on_ship', 'available', 'not_available', 'picked_up', 'empty_returned', 'new'];
const LANDED = new Set(['available', 'not_available', 'picked_up', 'empty_returned']);

const DAY = 24 * 60 * 60 * 1000;
const daysFromNow = (n) => new Date(Date.now() + n * DAY).toISOString();

export const sampleLines = LINES;

// The same shape as fetchDetails() in server.js returns.
export function sampleDetails(id) {
  const row = sampleContainers().find((r) => r.id === id);
  if (!row) return null;
  return {
    container: {
      number: row.number,
      current_status: row.status,
      available_for_pickup: row.status === 'available',
      pol_vessel_departed_at: row.departedAt,
      pod_arrived_at: row.arrivedAt,
      pickup_lfd: row.lastFreeDay,
      pod_timezone: row.timezone,
      holds_at_pod_terminal: row.holds.map((name) => ({ name, status: 'hold', description: name })),
      fees_at_pod_terminal: [],
    },
    shipment: {
      bill_of_lading_number: row.billOfLading,
      shipping_line_name: row.lineName,
      shipping_line_scac: row.lineScac,
      port_of_lading_name: row.polName,
      port_of_discharge_name: row.podName,
      pod_vessel_name: row.vessel,
      pod_voyage_number: row.voyage,
      pol_etd_at: row.etdAt,
      pol_timezone: row.polTimezone,
      pod_eta_at: row.etaAt,
      pod_timezone: row.timezone,
    },
    terminal: { name: row.terminal },
    events: [
      row.departedAt
        ? { event: 'container.transport.vessel_departed', timestamp: row.departedAt, location_locode: row.polCode, timezone: row.polTimezone, data_source: 'sample' }
        : { event: 'container.transport.estimated.vessel_departed', timestamp: row.etdAt, location_locode: row.polCode, timezone: row.polTimezone, data_source: 'sample' },
      row.arrivedAt
        ? { event: 'container.transport.vessel_arrived', timestamp: row.arrivedAt, location_locode: row.podCode, timezone: row.timezone, data_source: 'sample' }
        : { event: 'container.transport.estimated.vessel_arrived', timestamp: row.etaAt, location_locode: row.podCode, timezone: row.timezone, data_source: 'sample' },
    ],
  };
}

export function sampleContainers() {
  return Array.from({ length: 36 }, (_, i) => {
    const [lineScac, lineName] = LINES[(i * 2 + (i >> 2)) % LINES.length];
    const [polCode, polName] = LOADING[(i * 3 + (i >> 2)) % LOADING.length];
    const [podCode, podName] = DISCHARGE[(i + (i >> 3)) % DISCHARGE.length];
    const status = STATUSES[i % STATUSES.length];
    const landed = LANDED.has(status);
    return {
      id: `sample-${i}`,
      number: `DEMO${String(1000001 + i * 137)}`,
      size: i % 3 ? '40 ft high cube dry' : '20 ft standard dry',
      status,
      lineScac,
      lineName,
      billOfLading: `SAMPLE${String(5001 + i)}`,
      polCode,
      polName,
      podCode,
      podName,
      terminal: landed ? 'Sample Terminal' : null,
      vessel: 'SAMPLE VESSEL',
      voyage: `${100 + (i % 9)}E`,
      departedAt: status === 'new' ? null : daysFromNow(-20 - (i % 5)),
      etdAt: status === 'new' ? daysFromNow((i % 3) + 1) : null,
      polTimezone: 'Asia/Singapore', // every sample loading port is within an hour of it
      arrivedAt: landed ? daysFromNow(-(i % 9) - 1) : null,
      etaAt: landed ? null : daysFromNow((i % 14) + (status === 'new' ? 18 : 2)),
      timezone: podCode === 'USLAX' || podCode === 'USLGB' ? 'America/Los_Angeles' : 'America/New_York',
      lastFreeDay: status === 'available' ? daysFromNow((i % 5) + 1) : null,
      holds: status === 'not_available' ? ['customs'] : [],
    };
  });
}
