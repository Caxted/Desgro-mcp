import Link from "next/link";
import type { ReactNode } from "react";
import { DataTable, Kpi, KpiGrid } from "@/components/accounts-ui";
import { Callout, Card, Empty, Pill } from "@/components/ui";
import { drcr, rupees, shortDate } from "@/lib/format";
import { ledgerView, profitAndLoss, snapshot, type Books, type ProfitAndLoss } from "@/lib/tally/books";
import type { CategoryWords } from "@/lib/tally/categories";
import { fixedAssets, salesAndPurchases, stockView } from "@/lib/tally/details";

/**
 * The six views of the Accounts page. Each one takes a company's books (already read from Tally) and lays out
 * what lib/tally/details.ts and books.ts worked out. Nothing here talks to Tally.
 */

export const TABS = [
  { key: "overview", label: "Overview" },
  { key: "pl", label: "Profit & loss" },
  { key: "balances", label: "Balances" },
  { key: "stock", label: "Stock" },
  { key: "sales", label: "Sales & purchases" },
  { key: "assets", label: "Fixed assets" },
] as const;
export type TabKey = (typeof TABS)[number]["key"];

/** Where each balance filter points. The value is the name of the group in Tally ("" means every ledger). */
export const BALANCE_FILTERS = [
  { group: "", label: "All" },
  { group: "Bank Accounts", label: "Bank" },
  { group: "Cash-in-Hand", label: "Cash" },
  { group: "Sundry Debtors", label: "Customers" },
  { group: "Sundry Creditors", label: "Suppliers" },
] as const;

export function accountsHref(p: { company: string; tab?: TabKey; group?: string; demo?: boolean }): string {
  const q = new URLSearchParams({ company: p.company });
  if (p.tab && p.tab !== "overview") q.set("tab", p.tab);
  if (p.group) q.set("group", p.group);
  if (p.demo) q.set("demo", "1");
  return `/accounts?${q.toString()}`;
}

export function Warnings({ list }: { list: string[] }) {
  if (list.length === 0) return null;
  return (
    <Callout tone="warn" title="Worth a look">
      {list.map((w) => (
        <p key={w}>{w}</p>
      ))}
    </Callout>
  );
}

const Notes = ({ list }: { list: string[] }) => (
  <>
    {list.map((n) => (
      <p key={n} className="note">
        {n}
      </p>
    ))}
  </>
);

type View = { books: Books; company: string; demo: boolean };

// ---------- overview ----------

export function OverviewView({ books, company, demo }: View) {
  const snap = snapshot(books);
  const debtors = ledgerView(books, { group: "Sundry Debtors", max: 5 });
  const creditors = ledgerView(books, { group: "Sundry Creditors", max: 5 });
  const list = (title: string, v: ReturnType<typeof ledgerView>, group: string) => (
    <Card
      title={title}
      icon="rupee"
      aside={v.ledger_count > 0 ? <span>{drcr(v.total)}</span> : undefined}
      foot={
        v.ledger_count > v.ledgers.length ? (
          <Link className="link" href={accountsHref({ company, tab: "balances", group, demo })}>
            See all {v.ledger_count}
          </Link>
        ) : undefined
      }
    >
      {v.ledgers.length === 0 ? (
        <Empty>Nothing here right now.</Empty>
      ) : (
        <ul className="rows">
          {v.ledgers.map((l) => (
            <li className="row" key={l.name}>
              <div className="row-main">
                <p className="row-title">{l.name}</p>
              </div>
              <div className="row-aside">
                <span className="figure">{drcr(l.balance)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );

  return (
    <>
      <Warnings list={snap.warnings} />
      <Card title="This year so far" icon="rupee" aside={<span className="hide-sm">As on {shortDate(snap.as_on)}</span>}>
        <KpiGrid snap={snap} />
      </Card>
      <div className="biz-grid">
        {list("Customers who owe you", debtors, "Sundry Debtors")}
        {list("You owe suppliers", creditors, "Sundry Creditors")}
      </div>
    </>
  );
}

// ---------- profit and loss ----------

type Section = ProfitAndLoss["sections"][number];

function Line({ label, amount, ledgers, more }: { label: string; amount: number; ledgers?: { name: string; amount: number }[]; more?: number }) {
  const head = (
    <>
      <span className="stmt-label">{label}</span>
      <span className="figure">{rupees(amount)}</span>
    </>
  );
  if (!ledgers || ledgers.length === 0) {
    return (
      <li className="stmt-row">
        <div className="stmt-line">{head}</div>
      </li>
    );
  }
  return (
    <li className="stmt-row">
      <details>
        <summary className="stmt-line">{head}</summary>
        <ul className="stmt-ledgers">
          {ledgers.map((l) => (
            <li key={l.name}>
              <span>{l.name}</span>
              <span className="figure">{rupees(l.amount)}</span>
            </li>
          ))}
          {more ? <li className="muted small">and {more} more</li> : null}
        </ul>
      </details>
    </li>
  );
}

function Result({ label, result }: { label: string; result: { amount: number; label: "profit" | "loss" } }) {
  const word = result.label === "profit" ? "profit" : "loss";
  return (
    <li className="stmt-result">
      <span className="stmt-label">
        {label} {word}
      </span>
      <span className="stmt-result-aside">
        <Pill tone={result.label === "profit" ? "ok" : "bad"}>{result.label === "profit" ? "Profit" : "Loss"}</Pill>
        <span className="figure">{rupees(result.amount)}</span>
      </span>
    </li>
  );
}

export function ProfitLossView({ books }: View) {
  const pl = profitAndLoss(books);
  const sec = (key: Section["key"]) => pl.sections.find((s) => s.key === key)!;
  const line = (key: Section["key"]) => {
    const s = sec(key);
    return <Line label={s.label} amount={s.total} ledgers={s.top_ledgers} more={s.more_ledgers} />;
  };
  const hasStock = pl.closing_stock !== null && pl.opening_stock !== null;

  return (
    <>
      <Warnings list={pl.warnings} />
      <Card
        title="Profit & loss"
        icon="rupee"
        aside={
          <span className="hide-sm">
            {shortDate(pl.period.from)} to {shortDate(pl.period.to)}
          </span>
        }
        foot={<Notes list={pl.notes} />}
      >
        <p className="stmt-head">Money in</p>
        <ul className="stmt">
          {line("sales")}
          {line("direct_income")}
          {hasStock && <Line label="Closing stock" amount={pl.closing_stock!} />}
        </ul>
        <p className="stmt-head">Money out</p>
        <ul className="stmt">
          {hasStock && <Line label="Opening stock" amount={pl.opening_stock!} />}
          {line("purchases")}
          {line("direct_expenses")}
        </ul>
        <ul className="stmt stmt-total">
          <Result label="Gross" result={pl.gross_result} />
        </ul>
        <p className="stmt-head">Other income and costs</p>
        <ul className="stmt">
          {line("indirect_income")}
          {line("indirect_expenses")}
        </ul>
        <ul className="stmt stmt-total">
          <Result label="Net" result={pl.net_result} />
        </ul>
      </Card>
    </>
  );
}

// ---------- balances ----------

export function BalancesView({ books, group, company, demo }: View & { group: string }) {
  const active = BALANCE_FILTERS.find((f) => f.group === group) ?? BALANCE_FILTERS[0];
  const all = active.group === "";
  const v = ledgerView(books, { group: all ? undefined : active.group, max: 40 });

  return (
    <>
      <nav className="subnav subnav-quiet" aria-label="Which balances">
        {BALANCE_FILTERS.map((f) => (
          <Link
            key={f.label}
            href={accountsHref({ company, tab: "balances", group: f.group, demo })}
            className="subnav-link"
            aria-current={f.group === active.group ? "page" : undefined}
          >
            {f.label}
          </Link>
        ))}
      </nav>
      <Warnings list={v.warnings} />
      {all && v.group_totals.length > 0 && (
        <Card title="By group" icon="rupee" aside={<span>{v.group_totals.length} groups</span>}>
          <ul className="rows">
            {v.group_totals.slice(0, 12).map((g) => (
              <li className="row" key={g.group}>
                <div className="row-main">
                  <p className="row-title">{g.group}</p>
                  <p className="row-meta">{g.ledgers} {g.ledgers === 1 ? "ledger" : "ledgers"}</p>
                </div>
                <div className="row-aside">
                  <span className="figure">{drcr(g.balance)}</span>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card
        title={all ? "Biggest balances" : active.label}
        icon="rupee"
        aside={<span>{all ? `${v.ledger_count} ledgers` : `${v.ledger_count} · ${drcr(v.total)}`}</span>}
        foot={v.truncated ? `Showing ${v.ledgers.length} of ${v.ledger_count}. Ask the assistant for the rest.` : undefined}
      >
        {v.ledgers.length === 0 ? (
          <Empty>No balances here.</Empty>
        ) : (
          <ul className="rows">
            {v.ledgers.map((l) => (
              <li className="row" key={`${l.group}-${l.name}`}>
                <div className="row-main">
                  <p className="row-title">{l.name}</p>
                  <p className="row-meta">{l.group}</p>
                </div>
                <div className="row-aside">
                  <span className="figure">{drcr(l.balance)}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

// ---------- stock ----------

export function StockView({ books, words }: View & { words: CategoryWords }) {
  const v = stockView(books, words);
  if (!v.available) {
    return (
      <>
        <Warnings list={v.warnings} />
        <Card title="Stock" icon="list">
          <Empty>{v.reason}</Empty>
        </Card>
      </>
    );
  }
  if (v.item_count === 0) {
    return (
      <>
        <Warnings list={v.warnings} />
        <Card title="Stock" icon="list">
          <Empty>This company has no stock items. If it should, check that its inventory is switched on in Tally.</Empty>
        </Card>
      </>
    );
  }

  return (
    <>
      <Warnings list={v.warnings} />
      <Card title="Stock value" icon="list" aside={<span className="hide-sm">As on {shortDate(v.as_on)}</span>} foot={<Notes list={v.notes} />}>
        <dl className="kpis">
          <Kpi label="In stock now" value={v.closing_value} hint={`${v.item_count} items`} />
          <Kpi label="At the start of the year" value={v.opening_value} />
        </dl>
      </Card>
      <div className="biz-grid">
        {v.categories.map((c) => (
          <Card key={c.key} title={c.label} icon="list" count={c.items || undefined} aside={<span className="figure">{rupees(c.closing_value)}</span>}>
            {c.top_items.length === 0 ? (
              <Empty>Nothing in stock under this heading.</Empty>
            ) : (
              <ul className="rows">
                {c.top_items.map((i) => (
                  <li className="row" key={`${i.group}-${i.name}`}>
                    <div className="row-main">
                      <p className="row-title">{i.name}</p>
                      <p className="row-meta">
                        {[i.quantity !== null ? `${i.quantity.toLocaleString("en-IN")} ${i.unit}`.trim() : "", i.group].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <div className="row-aside">
                      <span className="figure">{rupees(i.value)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ))}
      </div>
      {v.stock_groups.length > 0 && (
        <Card title="Stock groups" icon="list" aside={<span>{v.stock_groups.length}</span>}>
          <ul className="rows">
            {v.stock_groups.map((g) => (
              <li className="row" key={g.group}>
                <div className="row-main">
                  <p className="row-title">{g.group}</p>
                  <p className="row-meta">{g.items} {g.items === 1 ? "item" : "items"}</p>
                </div>
                <div className="row-aside">
                  <span className="figure">{rupees(g.value)}</span>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

// ---------- sales and purchases ----------

export function SalesView({ books, words }: View & { words: CategoryWords }) {
  const v = salesAndPurchases(books, words);
  const withLedgers = v.categories.filter((c) => c.sales_ledgers.length > 0 || c.purchase_ledgers.length > 0);

  const ledgers = (title: string, list: { name: string; amount: number }[]): ReactNode =>
    list.length > 0 && (
      <div>
        <p className="stmt-head">{title}</p>
        <ul className="stmt-ledgers open">
          {list.map((l) => (
            <li key={l.name}>
              <span>{l.name}</span>
              <span className="figure">{rupees(l.amount)}</span>
            </li>
          ))}
        </ul>
      </div>
    );

  return (
    <>
      <Warnings list={v.warnings} />
      <Card
        title="Sales & purchases"
        icon="rupee"
        aside={
          <span className="hide-sm">
            {shortDate(v.period.from)} to {shortDate(v.period.to)}
          </span>
        }
        foot={<Notes list={v.notes} />}
      >
        <DataTable
          head={["", "Sales", "Purchases"]}
          foot={
            <tr>
              <td>Total</td>
              <td>{rupees(v.totals.sales)}</td>
              <td>{rupees(v.totals.purchases)}</td>
            </tr>
          }
        >
          {v.categories.map((c) => (
            <tr key={c.key}>
              <td>{c.label}</td>
              <td>{rupees(c.sales)}</td>
              <td>{rupees(c.purchases)}</td>
            </tr>
          ))}
        </DataTable>
      </Card>
      {withLedgers.length > 0 && (
        <div className="biz-grid">
          {withLedgers.map((c) => (
            <Card key={c.key} title={c.label} icon="rupee">
              {ledgers("Sales ledgers", c.sales_ledgers)}
              {ledgers("Purchase ledgers", c.purchase_ledgers)}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

// ---------- fixed assets ----------

export function AssetsView({ books }: View) {
  const v = fixedAssets(books);
  return (
    <>
      <Warnings list={v.warnings} />
      <Card title="Fixed assets" icon="rupee" aside={<span className="hide-sm">As on {shortDate(v.as_on)}</span>} foot={<Notes list={v.notes} />}>
        {v.groups.length === 0 ? (
          <Empty>No fixed assets found. Tally keeps them under a group called &ldquo;Fixed Assets&rdquo;.</Empty>
        ) : (
          <dl className="kpis">
            <Kpi label="Book value of all fixed assets" value={v.total.side === "Dr" ? v.total.amount : -v.total.amount} hint={`${v.ledger_count} ${v.ledger_count === 1 ? "ledger" : "ledgers"}`} />
          </dl>
        )}
      </Card>
      {v.groups.length > 0 && (
        <div className="biz-grid">
          {v.groups.map((g) => (
            <Card key={g.group} title={g.group} icon="rupee" aside={<span className="figure">{drcr(g.total)}</span>}>
              <ul className="rows">
                {g.ledgers.map((l) => (
                  <li className="row" key={l.name}>
                    <div className="row-main">
                      <p className="row-title">{l.name}</p>
                    </div>
                    <div className="row-aside">
                      <span className="figure">{drcr(l.balance)}</span>
                    </div>
                  </li>
                ))}
              </ul>
              {g.more_ledgers > 0 && <p className="muted small">and {g.more_ledgers} more</p>}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
