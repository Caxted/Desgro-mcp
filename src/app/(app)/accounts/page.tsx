import Link from "next/link";
import { Suspense } from "react";
import { Callout, LinkButton, SectionProblem, SkeletonCard } from "@/components/ui";
import { Icon } from "@/components/icons";
import { requireSession } from "@/lib/auth";
import { loadCompany } from "@/lib/dashboard-data";
import { demoCompanyNames } from "@/lib/demo-data";
import { longDate } from "@/lib/format";
import { problemFromTally } from "@/lib/problems";
import { chosenCompanies } from "@/lib/tally/service";
import {
  AssetsView,
  BALANCE_FILTERS,
  BalancesView,
  OverviewView,
  ProfitLossView,
  SalesView,
  StockView,
  TABS,
  accountsHref,
  type TabKey,
} from "./views";

export const dynamic = "force-dynamic";

const first = (v: string | string[] | undefined): string => (Array.isArray(v) ? (v[0] ?? "") : (v ?? ""));

export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  await requireSession("/accounts");
  const params = await searchParams;
  const demo = first(params.demo) === "1";
  const companies = demo ? demoCompanyNames() : await chosenCompanies();

  if (companies.length === 0) {
    return (
      <div className="page page-wide">
        <header className="page-head">
          <div>
            <h1>Accounts</h1>
            <p className="sub">{longDate()}</p>
          </div>
        </header>
        <Callout
          tone="info"
          title="Connect your accounts (Tally)"
          actions={
            <LinkButton href="/setup#tally">
              <Icon name="rupee" size={17} />
              Connect Tally
            </LinkButton>
          }
        >
          Once Tally is connected, each company&apos;s profit and loss, balances, stock, sales and purchases and fixed assets are here.
          It only reads: nothing can be changed in Tally from this site.
        </Callout>
      </div>
    );
  }

  const asked = first(params.company);
  const company = companies.includes(asked) ? asked : companies[0];
  const tab: TabKey = TABS.find((t) => t.key === first(params.tab))?.key ?? "overview";
  const group = BALANCE_FILTERS.find((f) => f.group === first(params.group))?.group ?? "";

  return (
    <div className="page page-wide">
      <header className="page-head">
        <div>
          <h1>Accounts</h1>
          <p className="sub">{company}</p>
        </div>
        {!demo && (
          <div className="page-actions">
            <LinkButton href={`/chat?q=${encodeURIComponent(`How is ${company} doing this year?`)}`} variant="secondary">
              <Icon name="sparkle" size={17} />
              Ask the assistant
            </LinkButton>
          </div>
        )}
      </header>

      {companies.length > 1 && (
        <nav className="subnav" aria-label="Company">
          {companies.map((c) => (
            <Link key={c} href={accountsHref({ company: c, tab, demo })} className="subnav-link" aria-current={c === company ? "page" : undefined}>
              {c}
            </Link>
          ))}
        </nav>
      )}

      <nav className="subnav subnav-tabs" aria-label="What to look at">
        {TABS.map((t) => (
          <Link key={t.key} href={accountsHref({ company, tab: t.key, demo })} className="subnav-link" aria-current={t.key === tab ? "page" : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>

      {/* Tally can be slow, so the header and tabs are on screen first and the figures arrive when Tally answers. */}
      <Suspense
        key={`${company}|${tab}|${group}`}
        fallback={
          <div role="status" aria-label="Reading Tally">
            <SkeletonCard rows={4} />
            <SkeletonCard rows={3} />
          </div>
        }
      >
        <Body demo={demo} company={company} tab={tab} group={group} />
      </Suspense>
    </div>
  );
}

async function Body({ demo, company, tab, group }: { demo: boolean; company: string; tab: TabKey; group: string }) {
  const loaded = await loadCompany(demo, company);
  if (!loaded.ok) return <SectionProblem title={company} icon="rupee" problem={problemFromTally(loaded.error)} />;
  const { books, words } = loaded.data;
  const view = { books, company, demo };

  switch (tab) {
    case "pl":
      return <ProfitLossView {...view} />;
    case "balances":
      return <BalancesView {...view} group={group} />;
    case "stock":
      return <StockView {...view} words={words} />;
    case "sales":
      return <SalesView {...view} words={words} />;
    case "assets":
      return <AssetsView {...view} />;
    default:
      return <OverviewView {...view} />;
  }
}
