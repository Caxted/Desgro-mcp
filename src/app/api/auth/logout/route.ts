import { NextResponse } from "next/server";
import { appUrl, endSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

// POST only: a plain link or <img> on another site must not be able to sign you out.
export async function POST() {
  const res = NextResponse.redirect(appUrl("/login"), 303); // 303: the browser follows with GET
  endSession(res);
  return res;
}
