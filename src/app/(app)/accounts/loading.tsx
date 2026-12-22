import { SkeletonCard } from "@/components/ui";

/** Shown inside the frame the instant you open Accounts, until the page itself is ready. */
export default function Loading() {
  return (
    <div className="page page-wide page-loading">
      <div className="page-head" aria-hidden="true">
        <div>
          <div className="skel" style={{ width: 160, maxWidth: "50%", height: 30 }} />
          <div className="skel" style={{ width: 220, maxWidth: "60%", marginTop: 12 }} />
        </div>
      </div>
      <SkeletonCard rows={4} />
      <SkeletonCard rows={3} />
    </div>
  );
}
