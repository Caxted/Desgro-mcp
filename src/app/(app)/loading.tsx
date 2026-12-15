import { DashboardSkeleton } from "@/components/ui";

/** Shown inside the frame the instant you tap a tab, until the page itself is ready. */
export default function Loading() {
  return (
    <div className="page page-wide page-loading">
      <div className="page-head" aria-hidden="true">
        <div>
          <div className="skel" style={{ width: 240, maxWidth: "70%", height: 30 }} />
          <div className="skel" style={{ width: 160, maxWidth: "50%", marginTop: 12 }} />
        </div>
      </div>
      <DashboardSkeleton />
    </div>
  );
}
