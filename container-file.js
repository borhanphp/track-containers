// Searches containers.csv by number and shipping line.
//
// The file has only container numbers. The first four letters say who owns a container, so boxes owned
// by a shipping line are matched to it through owners.js. Leased boxes move between lines, so those stay
// unknown until Terminal49 is asked about that one number. Answers are kept in lookups.json.

import { existsSync } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { OWNERS } from './owners.js';

const PAGE_SIZE = 50;
export const MAX_LOOKUPS = PAGE_SIZE;
export const UNKNOWN = 'unknown';

// ISO 6346: the last digit is worked out from the other ten characters, which catches most typos.
const LETTER_VALUES = {};
let value = 10;
for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
  if (value % 11 === 0) value++;
  LETTER_VALUES[letter] = value++;
}
function problemWith(number) {
  if (!/^[A-Z]{4}\d{7}$/.test(number)) return 'Not a valid container number';
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += (LETTER_VALUES[number[i]] ?? Number(number[i])) * 2 ** i;
  return (sum % 11) % 10 === Number(number[10]) ? null : 'Check digit is wrong, may be a typo';
}

export function createContainerFile(csvPath, lookupsPath) {
  let numbers = [];
  let loadedVersion = null;
  let lookups = null; // number -> { scac, confidence, checkedAt }; scac is null if there was no prediction

  async function load() {
    lookups ??= existsSync(lookupsPath) ? JSON.parse(await readFile(lookupsPath, 'utf8')) : {};
    if (!existsSync(csvPath)) { numbers = []; loadedVersion = null; return false; }
    const { mtimeMs, size } = await stat(csvPath);
    const version = `${mtimeMs}:${size}`;
    if (version !== loadedVersion) { // read again only when the file has changed
      const text = await readFile(csvPath, 'utf8');
      const clean = text.split(/\r?\n/).map((line) => line.split(',')[0].toUpperCase().replace(/[^A-Z0-9]/g, ''));
      numbers = [...new Set(clean)].filter((n) => n && n !== 'CONTAINER').sort();
      loadedVersion = version;
    }
    return true;
  }

  const lineOf = (number) => lookups[number]?.scac || OWNERS[number.slice(0, 4)] || UNKNOWN;

  async function search({ query = '', line = '', page = 1 }) {
    if (!(await load())) return { missing: true };
    const text = query.toUpperCase().replace(/[^A-Z0-9]/g, '');

    const counts = {}; // by line, before the line filter, so the list keeps showing the alternatives
    const found = [];
    for (const number of numbers) {
      if (text && !number.includes(text)) continue;
      const itsLine = lineOf(number);
      counts[itsLine] = (counts[itsLine] || 0) + 1;
      if (!line || line === itsLine) found.push(number);
    }

    const pages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
    const current = Math.min(Math.max(1, Math.floor(page) || 1), pages);
    return {
      total: numbers.length,
      matched: found.length,
      page: current,
      pages,
      counts,
      rows: found.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map((number) => ({
        number,
        line: lineOf(number),
        owner: OWNERS[number.slice(0, 4)] || null,
        lookup: lookups[number] || null,
        problem: problemWith(number),
      })),
    };
  }

  // Vercel's disk is read-only, so there the answers last only until its server restarts.
  async function save() {
    try {
      await writeFile(lookupsPath, JSON.stringify(lookups));
      return true;
    } catch (err) {
      if (!['EROFS', 'EACCES', 'EPERM'].includes(err.code)) throw err;
      return false;
    }
  }

  // Asks Terminal49 about each number. `ask` returns { scac, confidence }. Stops at the first error, but
  // keeps the answers it already has.
  async function lookUp(wanted, ask) {
    await load();
    const known = new Set(numbers);
    const queue = [...new Set(wanted)].filter((n) => known.has(n) && !problemWith(n)).slice(0, MAX_LOOKUPS);
    let done = 0;
    let found = 0;
    let error = null;
    const worker = async () => {
      while (queue.length && !error) {
        const number = queue.shift();
        try {
          lookups[number] = { ...(await ask(number)), checkedAt: new Date().toISOString() };
          done++;
          if (lookups[number].scac) found++;
        } catch (err) {
          error ??= err;
        }
      }
    };
    await Promise.all(Array.from({ length: 5 }, worker));
    const saved = done ? await save() : true;
    if (error && !done) throw error;
    return { done, found, saved, error: error?.message || null };
  }

  return { search, lookUp };
}
