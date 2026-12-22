"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Callout } from "@/components/ui";
import { CATEGORY_LABELS, DEFAULT_WORDS, type CategoryKey, type CategoryWords } from "@/lib/tally/categories";

type Notice = { tone: "ok" | "warn"; title: string; text?: string };
type Sample = { company: string; rows: { name: string; group: string; amount: number; side: string | null }[] };
type Names = { stockGroups: string[]; salesLedgers: string[]; purchaseLedgers: string[]; stockRead: boolean };
type Checked = { companies: string[]; sample: Sample | null; names: Names | null };
type WordBoxes = Record<CategoryKey, string>;

const KINDS: CategoryKey[] = ["vehicle", "spare", "service"];
const toBoxes = (w: CategoryWords): WordBoxes => ({ vehicle: w.vehicle.join(", "), spare: w.spare.join(", "), service: w.service.join(", ") });

export type TallyFormInfo = {
  source: "saved" | "env";
  host: string;
  hasKey: boolean;
  keyHint: string | null;
  debitIsNegative: boolean;
  companies: string[];
  categories: CategoryWords;
} | null;

const inr = (n: number) => `\u20B9${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/**
 * Connects the company's Tally books. Two steps on purpose: "Check connection" asks Tally which companies it has and
 * shows a few real balances (nothing is saved yet), then "Save". The balances are there so a person can compare them
 * with TallyPrime and see that debit and credit are the right way round before anything is relied on.
 * The key is typed here once, goes to the server, and never comes back.
 */
export default function TallyForm({ info, canSave, demo }: { info: TallyFormInfo; canSave: boolean; demo: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [header, setHeader] = useState("Authorization");
  const [debitPositive, setDebitPositive] = useState(false);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [words, setWords] = useState<WordBoxes>(() => toBoxes(info?.categories ?? DEFAULT_WORDS));
  const [working, setWorking] = useState<"" | "check" | "save" | "remove" | "words">("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const showForm = editing || info === null;
  const keepKey = info !== null && info.source === "saved" && key.trim() === "";

  async function call(method: "POST" | "DELETE", body: object): Promise<{ ok: boolean; data: Record<string, unknown> }> {
    try {
      const res = await fetch("/api/setup/tally", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return { ok: res.ok, data };
    } catch {
      return { ok: false, data: { message: "Couldn't reach this site. Check your internet connection and try again." } };
    }
  }

  const fields = () => ({ url, key, keepKey, keyHeader: header, debitIsNegative: !debitPositive });
  const messageOf = (d: Record<string, unknown>) => (typeof d.message === "string" ? d.message : "Please try again.");

  /** Any change to what was typed means the last check no longer counts. */
  const edit = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setChecked(null);
    setNotice(null);
  };

  async function check(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim() || working) return;
    setWorking("check");
    setNotice(null);
    const r = await call("POST", { action: "check", ...fields() });
    setWorking("");
    if (r.ok) {
      const found = (r.data.companies as string[]) ?? [];
      setChecked({ companies: found, sample: (r.data.sample as Sample | null) ?? null, names: (r.data.names as Names | null) ?? null });
      setPicked(found.length <= 6 ? found : []);
    } else {
      setChecked(null);
      setNotice({ tone: "warn", title: "Couldn't connect to Tally", text: messageOf(r.data) });
    }
  }

  async function save() {
    if (!checked || picked.length === 0 || working) return;
    setWorking("save");
    setNotice(null);
    const r = await call("POST", { action: "save", ...fields(), companies: picked, categories: words });
    setWorking("");
    if (r.ok) {
      setKey("");
      setUrl("");
      setChecked(null);
      setEditing(false);
      router.refresh();
    } else {
      setNotice({ tone: "warn", title: "That wasn't saved", text: messageOf(r.data) });
    }
  }

  async function remove() {
    setWorking("remove");
    setNotice(null);
    const r = await call("DELETE", {});
    setWorking("");
    setConfirmRemove(false);
    if (r.ok) router.refresh();
    else setNotice({ tone: "warn", title: "The connection wasn't removed", text: messageOf(r.data) });
  }

  async function saveWords() {
    setWorking("words");
    setNotice(null);
    const r = await call("POST", { action: "words", categories: words });
    setWorking("");
    if (r.ok) {
      setNotice({ tone: "ok", title: "Saved", text: "Stock, sales and purchases are sorted with these words from now on." });
      router.refresh();
    } else {
      setNotice({ tone: "warn", title: "That wasn't saved", text: messageOf(r.data) });
    }
  }

  const disabled = demo || !canSave;

  return (
    <div>
      {info && !showForm && (
        <>
          <p className="keyline">
            <span className="keyline-label">Connected to</span>
            <code>{info.host}</code>
            <span className="muted small">{info.source === "saved" ? "saved here" : "set by whoever runs this site"}</span>
          </p>
          <p className="muted small" style={{ marginTop: 8 }}>
            {info.companies.length > 0 ? `Reading: ${info.companies.join(", ")}.` : "No company is chosen yet."}{" "}
            {info.hasKey ? `Gateway key ${info.keyHint}.` : "No gateway key."}{" "}
            {info.debitIsNegative ? "" : "Debit balances are read as positive numbers."}
          </p>
          <div className="btn-row">
            <button type="button" className="btn btn-secondary" onClick={() => setEditing(true)} disabled={demo || info.source === "env"}>
              Change connection
            </button>
            {info.source === "saved" &&
              (confirmRemove ? (
                <>
                  <button type="button" className="btn btn-danger" onClick={remove} disabled={working !== ""}>
                    {working === "remove" ? "Removing…" : "Yes, disconnect Tally"}
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={() => setConfirmRemove(false)} disabled={working !== ""}>
                    Keep it
                  </button>
                </>
              ) : (
                <button type="button" className="btn btn-ghost" onClick={() => setConfirmRemove(true)} disabled={demo}>
                  Disconnect Tally
                </button>
              ))}
          </div>
          {confirmRemove && <p className="muted small">The accounts disappear from Today and from the assistant. Nothing in Tally is touched.</p>}
          <details className="more">
            <summary>How stock, sales and purchases are sorted</summary>
            <WordsEditor words={words} onChange={setWords} disabled={working !== "" || demo || info.source === "env"} />
            {info.source === "saved" && (
              <div className="btn-row">
                <button type="button" className="btn btn-secondary" onClick={saveWords} disabled={working !== "" || demo || !canSave}>
                  {working === "words" ? "Saving…" : "Save these words"}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setWords(toBoxes(DEFAULT_WORDS))} disabled={working !== "" || demo}>
                  Back to the usual words
                </button>
              </div>
            )}
          </details>
        </>
      )}

      {showForm && (
        <form onSubmit={check} className="keyform" style={{ marginTop: 14 }}>
          <label htmlFor="tally-url" className="keyform-label">
            Where Tally answers
          </label>
          <input
            id="tally-url"
            className="keyform-input"
            type="text"
            inputMode="url"
            name="tally-url"
            value={url}
            onChange={(e) => edit(setUrl)(e.target.value)}
            placeholder="https://tally.yourcompany.com"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            disabled={working !== "" || demo}
          />

          <label htmlFor="tally-key" className="keyform-label" style={{ marginTop: 16 }}>
            Gateway key <span className="muted small">(only if the address needs one)</span>
          </label>
          <input
            id="tally-key"
            className="keyform-input"
            type="password"
            name="tally-key"
            value={key}
            onChange={(e) => edit(setKey)(e.target.value)}
            placeholder={info?.hasKey ? "Leave empty to keep the saved key" : "Optional"}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            disabled={working !== "" || demo}
          />

          <details className="more">
            <summary>More options</summary>
            <label htmlFor="tally-header" className="keyform-label">
              Header the key is sent in
            </label>
            <input
              id="tally-header"
              className="keyform-input"
              type="text"
              value={header}
              onChange={(e) => edit(setHeader)(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              disabled={working !== "" || demo}
            />
            <p className="muted small">
              &ldquo;Authorization&rdquo; sends it as a Bearer key. If the people who set up the gateway use another name, such as X-Api-Key,
              type that here and the key is sent as it is.
            </p>
            <label className="pick">
              <input type="checkbox" checked={debitPositive} onChange={(e) => edit(setDebitPositive)(e.target.checked)} disabled={working !== "" || demo} />
              <span>Debit balances come as positive numbers</span>
            </label>
            <p className="muted small">Leave this off unless the sample balances below show debit and credit the wrong way round.</p>
          </details>

          <div className="btn-row" style={{ marginTop: 14 }}>
            <button type="submit" className="btn btn-primary" disabled={working !== "" || demo || !url.trim()}>
              {working === "check" ? "Checking…" : "Check connection"}
            </button>
            {info && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setEditing(false);
                  setChecked(null);
                  setNotice(null);
                  setKey("");
                }}
                disabled={working !== ""}
              >
                Cancel
              </button>
            )}
          </div>
          <p className="muted small keyform-help">
            This only reads. Nothing here can add, change or delete anything in Tally. The key is kept encrypted on this site and never shown again.
          </p>
        </form>
      )}

      {showForm && checked && (
        <div style={{ marginTop: 16 }}>
          <Callout tone="ok" title={`Tally answered. ${checked.companies.length} ${checked.companies.length === 1 ? "company" : "companies"} found.`}>
            Tick the ones this app should read.
          </Callout>
          <div role="group" aria-label="Companies to read" style={{ marginTop: 8 }}>
            {checked.companies.map((name) => (
              <label className="pick" key={name}>
                <input
                  type="checkbox"
                  checked={picked.includes(name)}
                  onChange={(e) => setPicked((p) => (e.target.checked ? [...p, name] : p.filter((n) => n !== name)))}
                />
                <span>{name}</span>
              </label>
            ))}
          </div>

          {checked.sample && checked.sample.rows.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <p className="row-title">Does this match TallyPrime?</p>
              <p className="muted small">
                The biggest balances this app read from {checked.sample.company}. Compare them with TallyPrime. If debit and credit look the
                wrong way round, open More options above, tick the box, and check again.
              </p>
              <table className="sample">
                <tbody>
                  {checked.sample.rows.map((r) => (
                    <tr key={r.name}>
                      <td>
                        {r.name} <span className="muted small">&middot; {r.group}</span>
                      </td>
                      <td>
                        {inr(r.amount)} {r.side}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {checked.names && <NamesFound names={checked.names} />}
          <div style={{ marginTop: 12 }}>
            <p className="row-title">How should stock, sales and purchases be sorted?</p>
            <WordsEditor words={words} onChange={setWords} disabled={working !== "" || demo} />
          </div>

          <div className="btn-row" style={{ marginTop: 14 }}>
            <button type="button" className="btn btn-primary" onClick={save} disabled={working !== "" || disabled || picked.length === 0}>
              {working === "save" ? "Saving…" : "Save and connect"}
            </button>
          </div>
          {!canSave && !demo && (
            <p className="muted small">This site can&apos;t remember settings yet, so it can&apos;t keep the connection. See the note at the top of this page.</p>
          )}
        </div>
      )}

      {notice && (
        <div style={{ marginTop: 12 }}>
          <Callout tone={notice.tone} title={notice.title}>
            {notice.text}
          </Callout>
        </div>
      )}
    </div>
  );
}

/** What this company's Tally calls its stock groups and sales and purchase ledgers, so the words below can be matched to them. */
function NamesFound({ names }: { names: Names }) {
  const list = (title: string, items: string[]) =>
    items.length > 0 && (
      <p className="muted small">
        <strong>{title}:</strong> {items.join(", ")}
      </p>
    );
  return (
    <div style={{ marginTop: 12 }}>
      <p className="row-title">What your Tally calls things</p>
      {list("Stock groups", names.stockGroups)}
      {list("Sales ledgers", names.salesLedgers)}
      {list("Purchase ledgers", names.purchaseLedgers)}
      {!names.stockRead && <p className="muted small">Stock couldn&apos;t be read from this company, so there are no stock groups to show.</p>}
    </div>
  );
}

/** The sorting words on their own, for when Tally sends its figures here and there is no connection form to put them in. */
export function TallyWords({ words: saved, canSave }: { words: CategoryWords; canSave: boolean }) {
  const router = useRouter();
  const [words, setWords] = useState<WordBoxes>(toBoxes(saved));
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  async function save() {
    setWorking(true);
    const res = await fetch("/api/setup/tally", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "words", categories: words }),
    }).catch(() => null);
    setWorking(false);
    setNotice(res?.ok ? { tone: "ok", title: "Saved" } : { tone: "warn", title: "That wasn't saved", text: "Please try again." });
    if (res?.ok) router.refresh();
  }

  return (
    <details className="more">
      <summary>How stock, sales and purchases are sorted</summary>
      <WordsEditor words={words} onChange={setWords} disabled={working} />
      <div className="btn-row">
        <button type="button" className="btn btn-secondary" onClick={save} disabled={working || !canSave}>
          {working ? "Saving…" : "Save these words"}
        </button>
      </div>
      {notice && (
        <Callout tone={notice.tone} title={notice.title}>
          {notice.text}
        </Callout>
      )}
    </details>
  );
}

/**
 * Tally has no "vehicle" or "spare part" of its own, only the names you gave your stock groups and ledgers. So the
 * split is made by looking for these words in those names. Anything that matches none of them is shown as "Other".
 */
function WordsEditor({ words, onChange, disabled }: { words: WordBoxes; onChange: (w: WordBoxes) => void; disabled: boolean }) {
  return (
    <div className="keyform" style={{ marginTop: 8 }}>
      <p className="muted small">
        Tally has no &ldquo;vehicle&rdquo; or &ldquo;spare part&rdquo; of its own, only the names you gave your stock groups and
        ledgers. This app sorts them by looking for these words in those names. Separate words with commas. Anything that matches none
        is shown as &ldquo;{CATEGORY_LABELS.other}&rdquo;.
      </p>
      {KINDS.map((k) => (
        <div key={k}>
          <label htmlFor={`tally-words-${k}`} className="keyform-label" style={{ marginTop: 10 }}>
            {CATEGORY_LABELS[k]}
          </label>
          <input
            id={`tally-words-${k}`}
            className="keyform-input"
            type="text"
            value={words[k]}
            onChange={(e) => onChange({ ...words, [k]: e.target.value })}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            disabled={disabled}
          />
        </div>
      ))}
    </div>
  );
}
