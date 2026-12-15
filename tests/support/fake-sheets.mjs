// A small in-memory Google Sheets: tabs of cells, A1 ranges (A1, A1:C3, 1:1, A:C), and the handful of
// calls this app makes. Like the real API it trims trailing empty cells, rejects unknown tabs with a 400,
// and records every call so tests can prove that proposing never writes.
import { googleError } from "./fake-gmail.mjs";

export const SHEET_ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde";

const colNum = (s) => [...s.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const empty = (v) => v === undefined || v === null || v === "";

function parseRef(ref) {
  const part = (p) => {
    const m = /^\$?([A-Za-z]*)\$?(\d*)$/.exec(p);
    if (!m || (!m[1] && !m[2])) return null;
    return { c: m[1] ? colNum(m[1]) : null, r: m[2] ? Number(m[2]) : null };
  };
  const [a, b = a] = ref.split(":");
  const p1 = part(a);
  const p2 = part(b);
  if (!p1 || !p2) return null;
  return {
    c1: p1.c ?? 1,
    r1: p1.r ?? 1,
    c2: p2.c ?? Infinity,
    r2: p2.r ?? Infinity,
  };
}

export function makeFakeSheets({ id = SHEET_ID, title = "Daily Tracker", tabs = {} } = {}) {
  const data = new Map(Object.entries(tabs).map(([name, rows]) => [name, rows.map((r) => [...r])]));
  const gids = new Map([...data.keys()].map((name, i) => [name, 100 + i]));
  const calls = [];
  const bad = (range) => googleError(400, { error: { message: `Unable to parse range: ${range}` } }, `Unable to parse range: ${range}`);

  function locate(range) {
    const m = /^(?:'((?:[^']|'')+)'|([^!']+))!(.+)$/.exec(range ?? "");
    if (!m) throw bad(range);
    const wanted = (m[1] ?? m[2]).replace(/''/g, "'");
    const name = [...data.keys()].find((n) => n === wanted) ?? [...data.keys()].find((n) => n.toLowerCase() === wanted.toLowerCase());
    const box = parseRef(m[3]);
    if (!name || !box) throw bad(range);
    return { name, rows: data.get(name), ...box };
  }

  function check(spreadsheetId) {
    if (spreadsheetId !== id) throw googleError(404, { error: { message: "Requested entity was not found." } }, "Requested entity was not found.");
  }

  const cellsOf = (rows) => rows.reduce((n, r) => n + r.filter((v) => !empty(v)).length, 0);

  const api = {
    calls,
    callsTo: (name) => calls.filter((c) => c.name === name),
    get writes() {
      return calls.filter((c) => ["values.update", "values.append", "values.clear", "batchUpdate", "create"].includes(c.name));
    },
    /** The cells of a tab, for assertions. */
    tab: (name) => data.get(name),
    /** Simulates someone else editing a cell (1-based row/column) after a change was proposed. */
    touch(name, row, col, value) {
      const rows = data.get(name);
      while (rows.length < row) rows.push([]);
      while (rows[row - 1].length < col) rows[row - 1].push("");
      rows[row - 1][col - 1] = value;
    },
    spreadsheets: {
      async get(args) {
        calls.push({ name: "spreadsheets.get", args });
        check(args.spreadsheetId);
        return {
          data: {
            spreadsheetId: id,
            properties: { title },
            sheets: [...data.keys()].map((name) => ({
              properties: { sheetId: gids.get(name), title: name, gridProperties: { rowCount: 1000, columnCount: 26 } },
            })),
          },
        };
      },
      values: {
        async get(args) {
          calls.push({ name: "values.get", args });
          check(args.spreadsheetId);
          const loc = locate(args.range);
          const out = [];
          for (let r = loc.r1; r <= Math.min(loc.r2, loc.rows.length); r++) {
            const row = (loc.rows[r - 1] ?? []).slice(loc.c1 - 1, Number.isFinite(loc.c2) ? loc.c2 : undefined);
            while (row.length && empty(row[row.length - 1])) row.pop();
            out.push(row);
          }
          while (out.length && out[out.length - 1].length === 0) out.pop();
          return { data: { range: args.range, majorDimension: "ROWS", values: out.length ? out : undefined } };
        },
        async update(args) {
          calls.push({ name: "values.update", args: structuredClone(args) });
          check(args.spreadsheetId);
          const loc = locate(args.range);
          let n = 0;
          args.requestBody.values.forEach((row, i) => {
            row.forEach((v, j) => {
              api.touch(loc.name, loc.r1 + i, loc.c1 + j, v);
              n++;
            });
          });
          return { data: { updatedCells: n, updatedRange: args.range } };
        },
        async append(args) {
          calls.push({ name: "values.append", args: structuredClone(args) });
          check(args.spreadsheetId);
          const loc = locate(args.range);
          let last = loc.rows.length;
          while (last > 0 && loc.rows[last - 1].every(empty)) last--;
          args.requestBody.values.forEach((row, i) => row.forEach((v, j) => api.touch(loc.name, last + 1 + i, 1 + j, v)));
          return { data: { updates: { updatedRows: args.requestBody.values.length, updatedRange: `${loc.name}!A${last + 1}` } } };
        },
        async clear(args) {
          calls.push({ name: "values.clear", args: structuredClone(args) });
          check(args.spreadsheetId);
          const loc = locate(args.range);
          for (let r = loc.r1; r <= Math.min(loc.r2, loc.rows.length); r++) {
            for (let c = loc.c1; c <= Math.min(loc.c2, loc.rows[r - 1].length); c++) loc.rows[r - 1][c - 1] = "";
          }
          return { data: { clearedRange: args.range } };
        },
      },
    },
  };
  api.filledCells = (name) => cellsOf(data.get(name));
  return api;
}
