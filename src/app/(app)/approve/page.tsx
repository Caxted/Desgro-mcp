import { Icon, type IconName } from "@/components/icons";
import { Review } from "@/components/review";
import { Callout, LinkButton, Pill, ProblemCallout } from "@/components/ui";
import { requireSession, sessionSecret } from "@/lib/auth";
import { describeProposal } from "@/lib/edits/approve";
import type { Preview } from "@/lib/proposals";
import ApproveForm from "./approve-form";
import { demoKind, demoPreview } from "./demo";
import { DEMO_TOKEN } from "./state";

export const dynamic = "force-dynamic";

const HEADER_ICON: Record<Preview["action"], IconName> = {
  update: "pencil",
  delete: "trash",
  append: "sheet",
  clear: "trash",
  draft: "mail",
};

/**
 * Where a proposed change waits for the owner. Opening this page only LOOKS (it reads the live data and
 * writes nothing); the change is made only when the owner presses the button, which runs a Server Action
 * that checks their sign-in again. /approve?demo=1 shows a made-up example (add &kind=delete, sheet or email).
 */
export default async function ApprovePage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const demo = params.demo === "1";
  const token = typeof params.t === "string" ? params.t : "";

  await requireSession(demo ? "/approve?demo=1" : `/approve?t=${encodeURIComponent(token)}`);

  const result = demo
    ? ({ ok: true, preview: demoPreview(demoKind(params.kind)), stale: null, minutesLeft: 30 } as const)
    : await describeProposal(token, { secret: sessionSecret() });

  if (!result.ok) {
    return (
      <div className="page page-narrow">
        <header className="page-head">
          <h1>Review a change</h1>
        </header>
        <ProblemCallout problem={result.problem} />
        <div className="btn-row">
          <LinkButton href={demo ? "/?demo=1" : "/"} variant="secondary">
            Back to today
          </LinkButton>
        </div>
      </div>
    );
  }

  const { preview, stale, minutesLeft } = result;
  const reassurance =
    preview.area === "drafts"
      ? "This only saves a draft in Gmail. Nothing is sent. You decide whether to send it."
      : "Nothing changes until you press the button. Only you can approve this.";

  return (
    <div className="page page-narrow">
      <header className="page-head page-head-stack">
        <Pill tone={stale ? "warn" : "info"} dot>
          {stale ? "Out of date" : "For your review"}
        </Pill>
        <h1 className="approve-title">{preview.title}</h1>
        <p className="sub">{preview.summary}</p>
      </header>

      <section className="card" aria-label="Review this change" translate="no">
        <div className="card-head">
          <span className="card-icon">
            <Icon name={HEADER_ICON[preview.action]} />
          </span>
          <h2 className="card-title clamp1">{preview.subject}</h2>
          <span className="card-sub nowrap">{minutesLeft} min left</span>
        </div>

        {stale ? (
          <>
            <Callout tone="warn" title="This changed since it was prepared">
              {stale}
            </Callout>
            <details className="more">
              <summary>What was proposed</summary>
              <Review preview={preview} />
            </details>
            <div className="btn-row">
              <LinkButton href={demo ? "/?demo=1" : "/"} variant="secondary">
                Back to today
              </LinkButton>
            </div>
          </>
        ) : (
          <>
            <Review preview={preview} />
            <ApproveForm
              token={demo ? DEMO_TOKEN : token}
              label={preview.confirmLabel}
              destructive={preview.destructive}
              reassurance={reassurance}
              demo={demo}
            />
          </>
        )}
      </section>

      <p className="footer-note">
        The assistant can only suggest changes. Nothing happens until you approve it here.
      </p>
    </div>
  );
}
