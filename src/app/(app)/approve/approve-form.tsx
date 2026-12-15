"use client";

import { useActionState } from "react";
import { Callout, LinkButton, ProblemCallout } from "@/components/ui";
import { approveAction } from "./actions";
import { IDLE, type ApproveState } from "./state";

/** Only ever send people to a normal https page (the link comes from Google's own reply, but belt and braces). */
const safeHref = (href: string) => (/^https:\/\//i.test(href) ? href : undefined);

/**
 * The approve button. Nothing here can change anything by itself: it posts the link to a Server Action
 * that checks the owner's sign-in, re-checks the live data, and applies the change once.
 */
export default function ApproveForm({
  token,
  label,
  destructive,
  reassurance,
  demo,
}: {
  token: string;
  label: string;
  destructive: boolean;
  reassurance: string;
  demo: boolean;
}) {
  const [state, formAction, pending] = useActionState<ApproveState, FormData>(approveAction, IDLE);
  const back = demo ? "/?demo=1" : "/";

  if (state.status === "done") {
    const href = state.link ? safeHref(state.link.href) : undefined;
    return (
      <div aria-live="polite">
        <Callout tone="ok" title={state.title}>
          {state.message}
        </Callout>
        <div className="btn-row">
          {state.link && href && (
            <LinkButton href={href} variant="secondary" external>
              {state.link.label}
            </LinkButton>
          )}
          <LinkButton href={back} variant="primary">
            Back to today
          </LinkButton>
        </div>
      </div>
    );
  }

  return (
    <form action={formAction} aria-busy={pending} className="approve-form">
      <input type="hidden" name="token" value={token} />

      <div aria-live="polite">{state.status === "failed" && <ProblemCallout problem={state.problem} />}</div>

      {/* After a failure that wrote nothing (say Google needed reconnecting) the same button works again. After one that might have written, it doesn't come back. */}
      {(state.status === "idle" || state.retry) && (
        <div className="btn-row approve-actions">
          <button type="submit" className={destructive ? "btn btn-danger" : "btn btn-primary"} disabled={pending}>
            {pending ? "Working…" : state.status === "failed" ? "Try again" : label}
          </button>
          <LinkButton href={back} variant="ghost">
            Not now
          </LinkButton>
        </div>
      )}
      {state.status === "failed" && !state.retry && (
        <div className="btn-row">
          <LinkButton href={back} variant="secondary">
            Back to today
          </LinkButton>
        </div>
      )}

      {state.status === "idle" && <p className="muted small approve-note">{reassurance}</p>}
    </form>
  );
}
