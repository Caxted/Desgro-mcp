import { TallyError } from "./errors";

/**
 * A small, forgiving XML reader, written for what Tally sends. Tally's XML is regular, but it isn't always
 * valid: it can contain characters XML forbids (the well-known "&#4; Primary"), and the answer may be
 * UTF-16. A strict parser would refuse the whole answer over one such character, so this one removes them.
 *
 * Tag and attribute names are upper-cased, because Tally writes them in capitals and a tool shouldn't
 * care. Text is kept as sent; read it through textOf().
 */

export type XNode = { name: string; attrs: Record<string, string>; children: XNode[]; text: string };

const MAX_NODES = 600_000;
const MAX_DEPTH = 64;

const legalCode = (c: number): boolean =>
  c === 0x9 || c === 0xa || c === 0xd || (c >= 0x20 && c <= 0xd7ff) || (c >= 0xe000 && c <= 0xfffd) || (c >= 0x10000 && c <= 0x10ffff);

/** Drops characters (and numeric references like &#4;) that XML does not allow. */
export function cleanTallyXml(raw: string): string {
  const noRefs = raw.replace(/&#(?:[xX]([0-9a-fA-F]+)|(\d+));/g, (whole, hex: string | undefined, dec: string | undefined) => {
    const code = hex !== undefined ? parseInt(hex, 16) : parseInt(dec ?? "", 10);
    return legalCode(code) ? whole : "";
  });
  let out = "";
  let from = 0;
  for (let i = 0; i < noRefs.length; i++) {
    const c = noRefs.charCodeAt(i);
    if ((c < 0x20 && c !== 9 && c !== 10 && c !== 13) || c === 0xfffe || c === 0xffff) {
      out += noRefs.slice(from, i);
      from = i + 1;
    }
  }
  return from === 0 ? noRefs : out + noRefs.slice(from);
}

function decode(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#[xX][0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, e: string) => {
    switch (e) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      case "apos":
        return "'";
    }
    const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return legalCode(code) ? String.fromCodePoint(code) : "";
  });
}

/** The index of the ">" that ends a tag, ignoring any ">" inside a quoted attribute value. */
function tagEnd(s: string, from: number): number {
  let quote = "";
  for (let k = from; k < s.length; k++) {
    const ch = s[k];
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === ">") return k;
  }
  return -1;
}

const tooBig = () => new TallyError("too_big", "Tally's answer was too large to read. Ask for something narrower.");

export function parseXml(input: string): XNode {
  const root: XNode = { name: "#ROOT", attrs: {}, children: [], text: "" };
  const stack: XNode[] = [root];
  const n = input.length;
  let i = 0;
  let nodes = 0;

  while (i < n) {
    const top = stack[stack.length - 1];
    const lt = input.indexOf("<", i);
    if (lt === -1) {
      top.text += decode(input.slice(i));
      break;
    }
    if (lt > i) top.text += decode(input.slice(i, lt));

    if (input.startsWith("<!--", lt)) {
      const end = input.indexOf("-->", lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    if (input.startsWith("<![CDATA[", lt)) {
      const end = input.indexOf("]]>", lt + 9);
      top.text += input.slice(lt + 9, end === -1 ? n : end);
      i = end === -1 ? n : end + 3;
      continue;
    }
    if (input.startsWith("<?", lt) || input.startsWith("<!", lt)) {
      const end = input.indexOf(">", lt + 2);
      i = end === -1 ? n : end + 1;
      continue;
    }

    const gt = tagEnd(input, lt + 1);
    if (gt === -1) break; // a cut-off answer: keep what was read
    let body = input.slice(lt + 1, gt);
    i = gt + 1;

    if (body.startsWith("/")) {
      const name = body.slice(1).trim().toUpperCase();
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].name === name) {
          stack.length = k;
          break;
        }
      }
      continue;
    }

    const selfClosing = body.endsWith("/");
    if (selfClosing) body = body.slice(0, -1);
    const nameMatch = /^[^\s/]+/.exec(body);
    if (!nameMatch) continue;
    const node: XNode = { name: nameMatch[0].toUpperCase(), attrs: {}, children: [], text: "" };
    const attrRe = /([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    const rest = body.slice(nameMatch[0].length);
    for (let m = attrRe.exec(rest); m; m = attrRe.exec(rest)) node.attrs[m[1].toUpperCase()] = decode(m[2] ?? m[3] ?? "");

    if (++nodes > MAX_NODES) throw tooBig();
    top.children.push(node);
    if (!selfClosing) {
      if (stack.length >= MAX_DEPTH) throw tooBig();
      stack.push(node);
    }
  }
  return root;
}

// ---------- reading the tree ----------

export const textOf = (n: XNode | undefined | null): string => (n ? n.text.trim() : "");

export const firstChild = (n: XNode | undefined | null, name: string): XNode | undefined => n?.children.find((c) => c.name === name);

/** The first node with this name anywhere below `n`, depth first. */
export function findFirst(n: XNode, name: string): XNode | undefined {
  for (const c of n.children) {
    if (c.name === name) return c;
    const deeper = findFirst(c, name);
    if (deeper) return deeper;
  }
  return undefined;
}
