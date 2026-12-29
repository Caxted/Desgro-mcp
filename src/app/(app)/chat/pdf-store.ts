/** The PDFs Nila made, kept in this browser beside the open Excel file. The server never stores them. */
import { saved } from "./file-store";

const recent = new Map<string, Blob>();
const key = (id: string) => `pdf:${id}`;

export function keepPdf(id: string, base64: string) {
  const pdf = new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: "application/pdf" });
  recent.set(id, pdf);
  void saved("readwrite", (s) => s.put(pdf, key(id)));
}

export async function getPdf(id: string): Promise<Blob | null> {
  const pdf = recent.get(id) ?? (await saved("readonly", (s) => s.get(key(id))));
  return pdf instanceof Blob ? pdf : null;
}

export function forgetPdfs(ids: string[]) {
  for (const id of ids) {
    recent.delete(id);
    void saved("readwrite", (s) => s.delete(key(id)));
  }
}

const prints = new Map<string, string>();
async function printOf(id: string, pdf: Blob): Promise<string> {
  let print = prints.get(id);
  if (!print) {
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", await pdf.arrayBuffer()));
    prints.set(id, (print = Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("")));
  }
  return print;
}

/** What Nila may attach to an email: the newest PDFs of this chat, by name and fingerprint. */
export async function listPdfs(cards: { id: string; name: string }[]) {
  const all = await Promise.all(
    cards.slice(-10).map(async ({ id, name }) => {
      const pdf = await getPdf(id);
      return pdf ? [{ id, name, size: pdf.size, sha256: await printOf(id, pdf) }] : [];
    })
  );
  return all.flat();
}

export async function pdfAsBase64(id: string): Promise<string> {
  const pdf = await getPdf(id);
  if (!pdf) return "";
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(pdf);
  });
}
