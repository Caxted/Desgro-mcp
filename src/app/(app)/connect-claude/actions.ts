"use server";

import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { allowedUrl, readAuthorizeRequest, refusedUrl } from "@/lib/claude/oauth";

/**
 * The owner's answer. Everything is checked again here, because a form's hidden fields can be edited.
 * Next.js refuses form posts that come from another website, so only this page can press Allow.
 */
export async function answerClaude(formData: FormData): Promise<void> {
  const session = await getSession();
  if (!session) redirect("/login?error=signin_required");
  const request = readAuthorizeRequest((name) => formData.get(name));
  if (!request) redirect("/connect-claude");
  redirect(formData.get("answer") === "allow" ? allowedUrl(request, session.email) : refusedUrl(request));
}
