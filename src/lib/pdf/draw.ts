/**
 * Lays a report out as an A4 PDF. Every piece of text is split by script, because no one font has Malayalam, Hindi,
 * English and ₹ together; pdfkit then joins the letters properly (ക്ഷ, ന്ത്ര, क्ष) as long as each run has its own font.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import { scriptLanguage } from "@/lib/sarvam/languages";

export type Grid = {
  /** Headings, or null for a plain grid. */
  columns: string[] | null;
  /** Which columns hold figures: they line up on the right. */
  numeric: boolean[];
  rows: { cells: string[]; total?: boolean }[];
};
/** `about` stands beside the heading in the contents. */
export type Part = { heading?: string; about?: string; text?: string; points?: string[]; grid?: Grid; note?: string; newPage?: boolean };
export type Report = {
  title: string;
  subtitle?: string;
  date: string;
  figures: { label: string; value: string }[];
  parts: Part[];
  /** Adds a list of the parts, with page numbers, starting at this part. */
  contentsFrom?: number;
};

const WORDS = {
  "en-IN": { contents: "Contents", page: "Page", of: "of", more: "continued" },
  "ml-IN": { contents: "ഉള്ളടക്കം", page: "പേജ്", of: "/", more: "തുടർച്ച" },
  "hi-IN": { contents: "विषय सूची", page: "पृष्ठ", of: "/", more: "जारी" },
};

const INK = "#17181c";
const SOFT = "#6a6c75";
const LINE = "#dcdde2";
const PALE = "#f5f5f7";
const RED = "#d3122a";
const MARGIN = 44;
const FOOT = 40;
const MAX_CELL_LINES = 24;

type FontKey = "latin" | "ml" | "hi";
const FILES: Record<FontKey, string> = { latin: "NotoSans", ml: "NotoSansMalayalam", hi: "NotoSansDevanagari" };
const fonts = new Map<string, Buffer>();
function font(key: string): Buffer {
  let data = fonts.get(key);
  if (!data) fonts.set(key, (data = readFileSync(path.join(process.cwd(), "assets", "fonts", `${key}.ttf`))));
  return data;
}

const clean = (s: string) =>
  s
    .normalize("NFC")
    .replace(/\t/g, " ")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b\u200e\u200f\u202a-\u202e\ufe0f]|\p{Extended_Pictographic}/gu, "");

const scriptOf = (ch: string): FontKey | null => (/[\u0D00-\u0D7F]/.test(ch) ? "ml" : /[\u0900-\u097F]/.test(ch) ? "hi" : /[\u200c\u200d]/.test(ch) ? null : "latin");
type Run = { font: FontKey; text: string };
function runsOf(text: string): Run[] {
  const runs: Run[] = [];
  for (const ch of text) {
    const last = runs[runs.length - 1];
    const f = scriptOf(ch) ?? last?.font ?? "latin";
    if (last?.font === f) last.text += ch;
    else runs.push({ font: f, text: ch });
  }
  return runs;
}

type Style = { size: number; bold?: boolean; color?: string };

export async function drawReport(report: Report): Promise<{ pdf: Buffer; pages: number }> {
  const words = WORDS[scriptLanguage(`${report.title} ${report.subtitle ?? ""}`)];
  const doc = new PDFDocument({ size: "A4", margin: 0, bufferPages: true, info: { Title: clean(report.title), Creator: "DesGro Daily" } });
  const chunks: Buffer[] = [];
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  for (const f of Object.values(FILES)) for (const w of ["Regular", "Bold"]) doc.registerFont(`${f}-${w}`, font(`${f}-${w}`));

  let y = MARGIN;
  let pageCount = 1;
  const width = () => doc.page.width - MARGIN * 2;
  const bottom = () => doc.page.height - MARGIN - FOOT + 10;
  const isWide = () => doc.page.width > doc.page.height;
  const addPage = (wide = isWide()) => {
    doc.addPage({ size: "A4", margin: 0, layout: wide ? "landscape" : "portrait" });
    pageCount++;
    y = MARGIN;
  };
  const room = (need: number) => {
    if (y + need > bottom()) addPage();
  };

  // ---------- words ----------
  const setFont = (f: FontKey, s: Style) => doc.font(`${FILES[f]}-${s.bold ? "Bold" : "Regular"}`).fontSize(s.size);
  const widths = new Map<string, number>();
  function measure(text: string, s: Style): number {
    const key = `${s.bold ? "b" : "r"}${text}`;
    let w = widths.get(key); // kept for size 1, since width grows evenly with size
    if (w === undefined) {
      w = 0;
      for (const r of runsOf(text)) w += setFont(r.font, { ...s, size: 100 }).widthOfString(r.text) / 100;
      widths.set(key, w);
    }
    return w * s.size;
  }
  function wrap(text: string, limit: number, s: Style): string[] {
    const max = limit + 0.05; // a column made exactly as wide as its longest word must still fit it
    const lines: string[] = [];
    const space = measure(" ", s);
    for (const paragraph of clean(text).split("\n")) {
      let line = "";
      let used = 0;
      for (const word of paragraph.split(/ +/).filter(Boolean)) {
        const w = measure(word, s);
        if (line && used + space + w <= max) {
          line += ` ${word}`;
          used += space + w;
          continue;
        }
        if (line) lines.push(line);
        line = word;
        used = w;
        if (w <= max) continue;
        // One very long word (a link, an account code): cut between whole letters, never inside a joined one.
        line = "";
        used = 0;
        for (const { segment } of new Intl.Segmenter("ml", { granularity: "grapheme" }).segment(word)) {
          const g = measure(segment, s);
          if (line && used + g > max) {
            lines.push(line);
            line = "";
            used = 0;
          }
          line += segment;
          used += g;
        }
      }
      lines.push(line);
    }
    return lines;
  }
  /** One line, with its baseline at `base`. */
  function put(line: string, x: number, base: number, s: Style) {
    for (const r of runsOf(line)) {
      setFont(r.font, s).fillColor(s.color ?? INK).text(r.text, x, base, { lineBreak: false, baseline: "alphabetic" });
      x += measure(r.text, s);
    }
  }
  const lead = (s: Style) => s.size * 1.6;
  function paragraph(text: string, s: Style, indent = 0) {
    for (const line of wrap(text, width() - indent, s)) {
      room(lead(s));
      put(line, MARGIN + indent, y + s.size * 1.1, s);
      y += lead(s);
    }
  }

  // ---------- top of the first page ----------
  doc.rect(MARGIN, y, 46, 4).fill(RED);
  y += 18;
  paragraph(report.title, { size: 23, bold: true });
  if (report.subtitle) paragraph(report.subtitle, { size: 11.5, color: SOFT });
  y += 2;
  paragraph(report.date, { size: 9, color: SOFT });
  y += 8;
  doc.moveTo(MARGIN, y).lineTo(MARGIN + width(), y).lineWidth(0.8).stroke(LINE);
  y += 16;

  if (report.figures.length) {
    const across = report.figures.length === 4 ? 4 : Math.min(3, report.figures.length);
    const gap = 10;
    const w = (width() - gap * (across - 1)) / across;
    for (let i = 0; i < report.figures.length; i += across) {
      const boxes = report.figures.slice(i, i + across).map((f) => {
        const label = wrap(f.label, w - 24, { size: 8.5 });
        let size = 17;
        while (size > 10 && measure(clean(f.value), { size, bold: true }) > w - 24) size -= 0.5;
        return { label, size, value: wrap(f.value, w - 24, { size, bold: true }) };
      });
      const h = Math.max(...boxes.map((b) => 22 + b.label.length * 13.6 + b.value.length * b.size * 1.5));
      room(h);
      boxes.forEach((b, n) => {
        const x = MARGIN + n * (w + gap);
        doc.roundedRect(x, y, w, h, 6).fill(PALE);
        let at = y + 21;
        for (const l of b.label) {
          put(l, x + 12, at, { size: 8.5, color: SOFT });
          at += 13.6;
        }
        at += b.size * 0.7;
        for (const l of b.value) {
          put(l, x + 12, at, { size: b.size, bold: true });
          at += b.size * 1.5;
        }
      });
      y += h + gap;
    }
    y += 10;
  }

  // ---------- tables ----------
  const PAD = 5;
  function plan(grid: Grid, size: number) {
    const count = Math.max(grid.columns?.length ?? 0, ...grid.rows.slice(0, 1).map((r) => r.cells.length));
    const least: number[] = [];
    const natural: number[] = [];
    for (let c = 0; c < count; c++) {
      let min = 16;
      let max = 16;
      const look = (text: string, bold: boolean) => {
        const s = { size, bold };
        const t = clean(text);
        // A figure is never broken over two lines; words may be.
        for (const w of grid.numeric[c] && !bold ? [t] : t.split(/\s+/)) min = Math.max(min, measure(w, s));
        max = Math.max(max, measure(t.replace(/\n/g, " "), s));
      };
      if (grid.columns) look(grid.columns[c] ?? "", true);
      for (const r of grid.rows.length > 400 ? grid.rows.filter((_, i) => i % Math.ceil(grid.rows.length / 400) === 0) : grid.rows) look(r.cells[c] ?? "", !!r.total);
      least.push(Math.min(min, 96) + PAD * 2);
      natural.push(Math.min(max, 230) + PAD * 2);
    }
    return { least, natural };
  }
  const total = (list: number[]) => list.reduce((a, b) => a + b, 0);
  const PORTRAIT = 595.28 - MARGIN * 2;
  const wantsWide = (grid?: Grid) => {
    if (!grid) return false;
    const p = plan(grid, 8.5);
    return total(p.least) > PORTRAIT || total(p.natural) > PORTRAIT * 1.7;
  };

  function table(grid: Grid, heading?: string) {
    let size = 8.5;
    let p = plan(grid, size);
    if (total(p.least) > width()) p = plan(grid, (size = 7));
    // Too many columns for one page even so: the rest follow as a second table, with the first column repeated.
    const sets: number[][] = [];
    let set: number[] = [];
    p.least.forEach((w, i) => {
      if (set.length && total(set.map((c) => p.least[c])) + w > width()) {
        sets.push(set);
        set = p.least[0] + w <= width() ? [0] : [];
      }
      set.push(i);
    });
    sets.push(set);

    sets.forEach((cols, part) => {
      if (part) y += 14;
      const least = cols.map((c) => p.least[c]);
      const extra = cols.map((c) => Math.max(0, p.natural[c] - p.least[c]));
      const spare = width() - total(least);
      const share = total(extra) ? Math.min(1, spare / total(extra)) : 0;
      let w = least.map((l, i) => l + extra[i] * share);
      const left = width() - total(w);
      if (left > 0 && grid.columns) w = w.map((v) => v + (left * v) / (width() - left)); // fill the width
      const full = total(w);
      const step = size * 1.55;

      const row = (cells: string[], kind: "head" | "body" | "total", stripe = false) => {
        const s: Style = { size, bold: kind !== "body", color: kind === "head" ? "#ffffff" : INK };
        const lines = cols.map((c, i) => {
          const all = wrap(cells[c] ?? "", w[i] - PAD * 2, s);
          return all.length > MAX_CELL_LINES ? [...all.slice(0, MAX_CELL_LINES - 1), "…"] : all;
        });
        const h = Math.max(...lines.map((l) => l.length)) * step + 7;
        if (kind !== "head" && y + h > bottom()) {
          addPage();
          if (heading) {
            put(`${clean(heading).slice(0, 90)} (${words.more})`, MARGIN, y + 8, { size: 8.5, color: SOFT });
            y += 18;
          }
          if (grid.columns) row(grid.columns, "head");
        }
        if (kind === "head") doc.rect(MARGIN, y, full, h).fill(INK);
        else if (kind === "total") doc.rect(MARGIN, y, full, h).fill("#e9e9ee");
        else if (stripe) doc.rect(MARGIN, y, full, h).fill(PALE);
        let x = MARGIN;
        lines.forEach((l, i) => {
          l.forEach((line, n) => {
            const at = grid.numeric[cols[i]] ? x + w[i] - PAD - measure(line, s) : x + PAD;
            if (line) put(line, at, y + 3.5 + size * 1.08 + n * step, s);
          });
          x += w[i];
        });
        y += h;
        if (kind !== "head") doc.moveTo(MARGIN, y).lineTo(MARGIN + full, y).lineWidth(0.4).stroke(LINE);
      };
      room(70);
      if (grid.columns) row(grid.columns, "head");
      grid.rows.forEach((r, i) => row(r.cells, r.total ? "total" : "body", i % 2 === 1));
    });
    y += 12;
  }

  // ---------- the parts ----------
  const firstPage: number[] = [];
  const contents: { page: number; right: number; base: number; part: number }[] = [];
  function listContents(from: number) {
    const s = { size: 9.5 };
    room(80);
    paragraph(words.contents, { size: 14, bold: true });
    y += 4;
    // Two to a line, so a file with forty tabs still has its contents on one page.
    const gap = 24;
    const w = (width() - gap) / 2;
    let n = 0;
    for (let i = from; i < report.parts.length; i++) {
      const { heading, about } = report.parts[i];
      if (!heading) continue;
      const second = n++ % 2 === 1;
      if (!second) room(17);
      const x = MARGIN + (second ? w + gap : 0);
      const [line, more] = wrap(about ? `${heading}  ·  ${about}` : heading, w - 36, s);
      put(more ? `${line}…` : line, x, y + 11, s);
      doc.goTo(x, y, w, 16, `part${i}`);
      doc.moveTo(x, y + 17).lineTo(x + w, y + 17).lineWidth(0.4).stroke(LINE);
      contents.push({ page: pageCount - 1, right: x + w, base: y + 11, part: i });
      if (second) y += 17;
    }
    if (n % 2 === 1) y += 17;
    y += 16;
  }

  report.parts.forEach((part, i) => {
    if (report.contentsFrom === i) listContents(i);
    const wide = wantsWide(part.grid);
    if (part.newPage || wide !== isWide()) {
      if (y > MARGIN || wide !== isWide()) addPage(wide);
    }
    if (part.heading) {
      room(part.grid ? 110 : 64);
      doc.addNamedDestination(`part${i}`, "XYZ", 0, y, null);
      doc.outline.addItem(clean(part.heading));
      y += 4;
      paragraph(part.heading, { size: 14, bold: true });
      y += 3;
    }
    firstPage[i] = pageCount;
    if (part.text) {
      paragraph(part.text, { size: 10 });
      y += 6;
    }
    for (const point of part.points ?? []) {
      room(16);
      doc.circle(MARGIN + 5, y + 7.6, 1.7).fill(RED);
      paragraph(point, { size: 10 }, 15);
      y += 2;
    }
    if (part.points?.length) y += 6;
    if (part.grid) table(part.grid, part.heading);
    if (part.note) {
      paragraph(part.note, { size: 8.5, color: SOFT });
      y += 6;
    }
    y += 6;
  });

  // ---------- page numbers, now that they are known ----------
  for (const c of contents) {
    doc.switchToPage(c.page);
    const n = String(firstPage[c.part]);
    put(n, c.right - measure(n, { size: 9.5 }), c.base, { size: 9.5, color: SOFT });
  }
  for (let i = 0; i < pageCount; i++) {
    doc.switchToPage(i);
    const s = { size: 8, color: SOFT };
    const base = doc.page.height - 30;
    doc.moveTo(MARGIN, base - 14).lineTo(MARGIN + width(), base - 14).lineWidth(0.5).stroke(LINE);
    const number = `${words.page} ${i + 1} ${words.of} ${pageCount}`;
    const right = measure(number, s);
    const [name, more] = wrap(report.title, width() - right - 30, s);
    put(more ? `${name}…` : name, MARGIN, base, s);
    put(number, MARGIN + width() - right, base, s);
  }
  doc.end();
  return { pdf: await finished, pages: pageCount };
}
