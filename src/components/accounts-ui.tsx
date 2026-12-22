import type { ReactNode } from "react";
import { Pill } from "@/components/ui";
import { rupees, shortDate } from "@/lib/format";
import type { Snapshot } from "@/lib/tally/books";
import { financialYearStart } from "@/lib/tally/requests";

/**
 * Small pieces shared by Today's "Your business" cards and the Accounts page, so the same number is laid out the
 * same way in both places: a small label, then the figure.
 */

/** One figure with its label. A negative one is on the unusual side (for example customers owing less than nothing). */
export function Kpi({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="kpi">
      <dt className="kpi-label">{label}</dt>
      <dd className="kpi-value">
        <span className="figure">{rupees(value)}</span>
        {value < 0 && <span className="kpi-hint">unusual side</span>}
      </dd>
      {hint && <p className="kpi-note">{hint}</p>}
    </div>
  );
}

/** The four figures an owner looks at first, then how the year is going. */
export function KpiGrid({ snap }: { snap: Snapshot }) {
  const since = shortDate(financialYearStart(snap.as_on));
  return (
    <>
      <dl className="kpis">
        <Kpi label="Cash and bank" value={snap.cash_and_bank} />
        <Kpi label="Customers owe you" value={snap.receivables} />
        <Kpi label="You owe suppliers" value={snap.payables} />
        <Kpi label="Sales this year" value={snap.sales_this_year} hint={`Since ${since}`} />
      </dl>
      <ResultRow net={snap.net_result} since={since} stockIncluded={snap.stock_included} />
    </>
  );
}

/** "Profit this year" or "Loss this year", with a coloured pill so it can be read at a glance. */
export function ResultRow({ net, since, stockIncluded }: { net: number; since: string; stockIncluded: boolean }) {
  const profit = net >= 0;
  return (
    <div className="result-row">
      <div>
        <p className="row-title">{profit ? "Profit" : "Loss"} this year</p>
        <p className="row-meta">
          Since {since}
          {stockIncluded ? "" : " · stock not included"}
        </p>
      </div>
      <div className="row-aside">
        <Pill tone={profit ? "ok" : "bad"}>{profit ? "Profit" : "Loss"}</Pill>
        <span className="figure result-figure">{rupees(Math.abs(net))}</span>
      </div>
    </div>
  );
}

/** A table that stays readable on a phone: the first column is the name, every other column is a right-aligned number. */
export function DataTable({
  head,
  children,
  foot,
}: {
  head: string[];
  children: ReactNode;
  foot?: ReactNode;
}) {
  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={`${h}-${i}`} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
        {foot && <tfoot>{foot}</tfoot>}
      </table>
    </div>
  );
}
