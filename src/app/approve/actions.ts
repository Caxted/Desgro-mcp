"use server";

import { getSession, sessionSecret } from "@/lib/auth";
import { approveProposal } from "@/lib/edits/approve";
import type { Problem } from "@/lib/problems";
import { DEMO_TOKEN, type ApproveState } from "./state";

/**
 * The ONE place a proposed change is applied. It runs only for the signed-in owner (the assistant's MCP
 * key can't reach this: it is a form post from the owner's browser, checked against their session cookie).
 * Next.js also refuses form posts that come from another website.
 */

const SIGNED_OUT: Problem = {
  kind: "other",
  tone: "warn",
  title: "Please sign in again",
  body: "Your sign-in ran out, so nothing was changed. Sign in, then open the approval link again.",
  action: { label: "Sign in", href: "/login" },
};

const BAD_LINK: Problem = {
  kind: "other",
  tone: "warn",
  title: "This link isn't valid any more",
  body: "Approval links last 30 minutes and work once. Ask the assistant to prepare the change again.",
};

export async function approveAction(_previous: ApproveState, formData: FormData): Promise<ApproveState> {
  const session = await getSession();
  if (!session) return { status: "failed", problem: SIGNED_OUT, retry: false };

  const token = formData.get("token");
  if (typeof token !== "string" || token.length === 0 || token.length > 5000) {
    return { status: "failed", problem: BAD_LINK, retry: false };
  }

  if (token === DEMO_TOKEN) {
    return {
      status: "done",
      demo: true,
      title: "That's how it works",
      message: "This was only a sample, so nothing was changed. A real change looks just like this once you approve it.",
    };
  }

  const result = await approveProposal(token, { secret: sessionSecret() });
  if (!result.ok) return { status: "failed", problem: result.problem, retry: result.retry };
  return { status: "done", title: result.outcome.title, message: result.outcome.message, link: result.outcome.link };
}
