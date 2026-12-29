/**
 * The Excel file open in the chat. It is read in this browser and kept here (IndexedDB), so it is still open
 * after a reload. The app's server never stores it: its values travel with each question and are then forgotten.
 */
import { MAX_FILE_BYTES, MAX_WORKBOOK_BYTES, cleanWorkbook, type Workbook } from "@/lib/workbook/types";

type State = { book: Workbook | null; opening: boolean; problem: string };
const EMPTY: State = { book: null, opening: false, problem: "" };
let state = EMPTY;
let loaded = false;
/** Goes up whenever the owner opens or closes a file, so a slower, older action can't undo it. */
let turn = 0;
const listeners = new Set<() => void>();
function set(next: State) {
  state = next;
  listeners.forEach((l) => l());
}

export const fileStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    if (!loaded) {
      loaded = true;
      void restore();
    }
    return () => void listeners.delete(listener);
  },
  get: () => state,
  getServer: () => EMPTY,
};
export const getWorkbook = () => state.book;

/** One small box in the browser's database. Fails quietly (private mode): the file just won't survive a reload. */
export function saved(mode: IDBTransactionMode, ask: (s: IDBObjectStore) => IDBRequest): Promise<unknown> {
  return new Promise((resolve) => {
    try {
      const open = indexedDB.open("dg_files", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("files");
      open.onerror = () => resolve(null);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction("files", mode);
        const request = ask(tx.objectStore("files"));
        tx.oncomplete = () => {
          db.close();
          resolve(request.result);
        };
        tx.onerror = tx.onabort = () => {
          db.close();
          resolve(null);
        };
      };
    } catch {
      resolve(null);
    }
  });
}

async function restore() {
  const mine = turn;
  const book = cleanWorkbook(await saved("readonly", (s) => s.get("current")));
  if (book && mine === turn) set({ ...EMPTY, book });
}

/** Returns true if the file is now open. */
export async function openFile(file: File): Promise<boolean> {
  const mine = ++turn;
  const fail = (problem: string) => {
    if (mine === turn) set({ ...state, opening: false, problem });
    return false;
  };
  if (!/\.(xlsx|xls|xlsm|xlsb|ods|csv)$/i.test(file.name)) return fail("That isn't an Excel file. Choose one that ends in .xlsx, .xls or .csv.");
  if (file.size > MAX_FILE_BYTES) return fail("That file is too big (over 15 MB).");
  set({ ...state, opening: true, problem: "" });
  try {
    const [{ parseWorkbook }, data] = await Promise.all([import("@/lib/workbook/parse"), file.arrayBuffer()]);
    const book = parseWorkbook(data, file.name);
    if (!book.tabs.some((t) => t.rows.length)) return fail("That file is empty.");
    if (new Blob([JSON.stringify(book)]).size > MAX_WORKBOOK_BYTES) return fail("That file has too much in it to open here. Save the tabs you need as a smaller file and try again.");
    if (mine !== turn) return false;
    set({ ...EMPTY, book });
    void saved("readwrite", (s) => s.put(book, "current"));
    return true;
  } catch (e) {
    return fail(/password|encrypt/i.test(String(e)) ? "That file has a password. Remove the password in Excel, then open it again." : "Couldn't read that file. Check that it opens in Excel, then try again.");
  }
}

export function closeFile() {
  turn++;
  set(EMPTY);
  void saved("readwrite", (s) => s.delete("current"));
}
