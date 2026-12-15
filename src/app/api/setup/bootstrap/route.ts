import { NextRequest, NextResponse } from "next/server";
import { google } from "googleapis";
import { getAuthedClient } from "@/lib/google";
import { sessionFromRequest } from "@/lib/auth";
import { getTrackerSheetId, saveTrackerSheetId } from "@/lib/settings";
import { toConnectionError } from "@/lib/google-errors";
import { problemFrom } from "@/lib/problems";
import { TABS } from "@/lib/sheet-schema";

// Creates the tracker spreadsheet (if none is saved yet) with one tab per entry in TABS, headers
// written in row 1, and remembers its id. Run once from /setup.
// If a sheet is already saved, it just makes sure every tab and header exists.
export async function POST(req: NextRequest) {
  // This creates a file in the owner's Google Drive, so it must never be callable by strangers.
  if (!sessionFromRequest(req)) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }

  try {
    const auth = getAuthedClient();
    const sheets = google.sheets({ version: "v4", auth });

    let spreadsheetId = await getTrackerSheetId();
    const created = !spreadsheetId;

    if (!spreadsheetId) {
      const made = await sheets.spreadsheets.create({
        requestBody: {
          properties: { title: "DesGro Daily Tracker" },
          sheets: Object.keys(TABS).map((title) => ({
            properties: { title },
          })),
        },
      });
      spreadsheetId = made.data.spreadsheetId!;
    } else {
      // Make sure every tab exists already (idempotent re-run).
      const existing = await sheets.spreadsheets.get({ spreadsheetId });
      const existingTitles = new Set(existing.data.sheets?.map((s) => s.properties?.title) ?? []);
      const missing = Object.keys(TABS).filter((t) => !existingTitles.has(t));
      if (missing.length) {
        await sheets.spreadsheets.batchUpdate({
          spreadsheetId,
          requestBody: {
            requests: missing.map((title) => ({ addSheet: { properties: { title } } })),
          },
        });
      }
    }

    // Write headers (row 1) for every tab — overwrite is safe/idempotent.
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId,
      requestBody: {
        valueInputOption: "RAW",
        data: Object.entries(TABS).map(([tab, headers]) => ({
          range: `${tab}!A1`,
          values: [headers as unknown as string[]],
        })),
      },
    });

    // Remember which sheet is ours. If there is nowhere to save it, say so, so the page can show the id to be added by hand.
    let saved = true;
    if (created) {
      try {
        await saveTrackerSheetId(spreadsheetId);
      } catch (e) {
        saved = false;
        console.error("[setup] Couldn't save the tracker sheet id:", e instanceof Error ? e.message : "unknown error");
      }
    }

    return NextResponse.json({
      spreadsheetId,
      created,
      saved,
      url: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    });
  } catch (e) {
    // Always answer with JSON in plain words, so the setup page can show something useful
    // (e.g. "Turn on the Google Sheets API") instead of a crashed request.
    const failure = toConnectionError(e, "Google Sheets");
    const problem = problemFrom(failure, "tracker");
    return NextResponse.json(
      { error: problem.title, message: problem.body, action: problem.action ?? null },
      { status: 502 }
    );
  }
}
