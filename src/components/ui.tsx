import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import type { Problem } from "@/lib/problems";

/** Small building blocks shared by every screen. Server-safe: no state, no browser APIs. */

export type Tone = "info" | "warn" | "bad" | "ok";

// ---------- cards ----------

export function Card({
  title,
  icon,
  count,
  aside,
  foot,
  id,
  children,
}: {
  title: string;
  icon: IconName;
  /** A number shown as a small badge next to the title. */
  count?: number;
  /** Quiet text on the right of the title. */
  aside?: ReactNode;
  /** Small print under the content. */
  foot?: ReactNode;
  id?: string;
  children: ReactNode;
}) {
  return (
    <section className="card" id={id} aria-label={title}>
      <div className="card-head">
        <span className="card-icon">
          <Icon name={icon} />
        </span>
        <h2 className="card-title">{title}</h2>
        {typeof count === "number" && <span className="count">{count}</span>}
        {aside && <span className="card-sub">{aside}</span>}
      </div>
      {children}
      {foot && <div className="card-foot">{foot}</div>}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

// ---------- small bits ----------

export function Pill({ tone, dot, children }: { tone?: Tone; dot?: boolean; children: ReactNode }) {
  return (
    <span className={tone ? `pill pill-${tone}` : "pill"}>
      {dot && <span className="dot" aria-hidden="true" />}
      {children}
    </span>
  );
}

/** A button that is really a link. External links open in a new tab. Plain <a> on purpose: some targets are API routes. */
export function LinkButton({
  href,
  variant = "primary",
  small,
  external,
  children,
}: {
  href: string;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  small?: boolean;
  external?: boolean;
  children: ReactNode;
}) {
  return (
    <a
      className={`btn btn-${variant}${small ? " btn-sm" : ""}`}
      href={href}
      {...(external ? { target: "_blank", rel: "noreferrer" } : {})}
    >
      {children}
      {external && <Icon name="external" size={14} />}
    </a>
  );
}

// ---------- callouts ----------

const CALLOUT_ICON: Record<Tone, IconName> = {
  info: "info",
  warn: "alert",
  bad: "alert",
  ok: "check-circle",
};

export function Callout({
  tone = "info",
  title,
  actions,
  children,
}: {
  tone?: Tone;
  title: string;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={tone === "info" ? "callout" : `callout callout-${tone}`} role={tone === "bad" ? "alert" : "status"}>
      <span className="callout-icon">
        <Icon name={CALLOUT_ICON[tone]} size={18} />
      </span>
      <div className="callout-body">
        <p className="callout-title">{title}</p>
        {children && <div className="callout-text">{children}</div>}
        {actions && <div className="btn-row">{actions}</div>}
      </div>
    </div>
  );
}

/** A friendly version of "something went wrong", with one button and the technical text tucked away. */
export function ProblemCallout({ problem }: { problem: Problem }) {
  const { action } = problem;
  return (
    <Callout
      tone={problem.tone}
      title={problem.title}
      actions={
        action && (
          <LinkButton href={action.href} external={action.external} variant={problem.tone === "info" ? "primary" : "secondary"}>
            {action.label}
          </LinkButton>
        )
      }
    >
      {problem.body}
      {problem.details && (
        <details className="more">
          <summary>Show details</summary>
          <p>{problem.details}</p>
        </details>
      )}
    </Callout>
  );
}

/**
 * A card whose content couldn't be loaded. It keeps its title (so you know which part is affected)
 * and swaps the content for one sentence and one button, so a single hiccup never fills the page with red.
 */
export function SectionProblem({ title, icon, problem }: { title: string; icon: IconName; problem: Problem }) {
  const { action } = problem;
  return (
    <Card title={title} icon={icon}>
      <div className="problem">
        <p className="problem-title">{problem.title}</p>
        <p className="muted">{problem.body}</p>
        {action && (
          <div>
            <LinkButton href={action.href} external={action.external} variant="secondary" small>
              {action.label}
            </LinkButton>
          </div>
        )}
        {problem.details && (
          <details className="more">
            <summary>Show details</summary>
            <p>{problem.details}</p>
          </details>
        )}
      </div>
    </Card>
  );
}

// ---------- loading ----------

export function SkeletonCard({ rows = 3 }: { rows?: number }) {
  return (
    <div className="card" aria-hidden="true">
      <div className="skel" style={{ width: "34%", height: 16 }} />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skel" style={{ marginTop: 18, width: `${88 - i * 14}%` }} />
      ))}
    </div>
  );
}

/** Placeholder for the row of numbers at the top of Today. */
export function GlanceSkeleton() {
  return (
    <div className="glance" aria-hidden="true">
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="stat stat-skel">
          <div className="skel" style={{ width: 34, height: 34, borderRadius: 10 }} />
          <div className="skel" style={{ width: "50%", height: 22 }} />
        </div>
      ))}
    </div>
  );
}

/** Placeholder for the dashboard cards, in the same one-column / two-column shape as the real thing. */
export function DashGridSkeleton() {
  return (
    <div className="dash" role="status" aria-label="Loading your day">
      <div className="dash-main">
        <SkeletonCard rows={3} />
        <SkeletonCard rows={3} />
      </div>
      <div className="dash-side">
        <SkeletonCard rows={2} />
        <SkeletonCard rows={2} />
      </div>
    </div>
  );
}

export function DashboardSkeleton() {
  return (
    <>
      <GlanceSkeleton />
      <DashGridSkeleton />
    </>
  );
}
