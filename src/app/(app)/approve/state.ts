import type { Problem } from "@/lib/problems";

/** What the approve form shows after the button is pressed. Plain data, so it can cross from server to browser. */
export type ApproveState =
  | { status: "idle" }
  | { status: "done"; title: string; message: string; link?: { label: string; href: string }; demo?: boolean }
  /** `retry`: nothing was written, so the same button can be pressed again. */
  | { status: "failed"; problem: Problem; retry: boolean };

export const IDLE: ApproveState = { status: "idle" };

/** The sample page (/approve?demo=1) uses this instead of a real link. It can never write anything. */
export const DEMO_TOKEN = "demo";
