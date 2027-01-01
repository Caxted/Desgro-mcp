import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { WorkbookError } from "@/lib/workbook/analyze";
import type { OpenSheet } from "@/lib/workbook/tools";
import type { Workbook } from "@/lib/workbook/types";
import { drawReport } from "./draw";
import { fileName, planReport } from "./report";

/** A finished file on its way to the owner's screen. The server doesn't keep it. */
export type MadeFile = { name: string; pages: number; base64: string };

const cell = z.union([z.string().max(1000), z.number()]);
const column = z.string().max(100);

/** For the in-app chat: `files` is where the finished PDF is left for the chat to hand over (see lib/chat/run.ts). */
export function registerPdfTool(server: McpServer, files: MadeFile[], excel: Workbook | null, openSheet: OpenSheet) {
  server.registerTool(
    "make_pdf",
    {
      title: "Make a PDF",
      description:
        "Make a professional PDF report and give it to the owner. Use it whenever they ask for a PDF or a report to print or share. The app does the design: title block, boxes of key figures, headed sections, tables, contents and page numbers. Write title, headings and text in the language the owner's own request is written in (a request typed or spoken in English gets an English PDF), even when your reply to them is in another language, unless they ask for another. For the open Excel file: whole_excel adds every tab in full, with a summary table and totals the app works out itself (so don't make one), or `tabs` adds just some; `excel_table` in a section adds a selected, sorted or grouped table. For a Google Sheet, pass its spreadsheet_id and use whole_excel, tabs and excel_table in the same way. Never retype Excel or sheet rows into `table`. Figures you write must come from the calculation tools. Plain text only, no markdown.",
      inputSchema: {
        title: z.string().min(1).max(150),
        subtitle: z.string().max(250).optional(),
        figures: z.array(z.object({ label: z.string().max(80), value: z.string().max(60) })).max(9).optional().describe("Up to 9 key figures shown in boxes, e.g. Total sales / ₹12,34,567"),
        sections: z
          .array(
            z.object({
              heading: z.string().max(150).optional(),
              text: z.string().max(5000).optional(),
              points: z.array(z.string().max(600)).max(40).optional().describe("Bullet points"),
              table: z.object({ columns: z.array(column).max(12), rows: z.array(z.array(cell).max(12)).max(200) }).optional().describe("A small table of things that are not in the Excel file"),
              excel_table: z
                .object({
                  tab: z.string().max(200).optional(),
                  columns: z.array(column).max(30).optional().describe("Which columns, in order. Leave out for all"),
                  filters: z
                    .array(
                      z.object({
                        column,
                        is: z.enum(["equals", "not_equals", "contains", "more_than", "less_than", "on_or_after", "on_or_before", "empty", "not_empty"]),
                        value: z.union([z.string().max(300), z.number()]).optional(),
                      })
                    )
                    .max(8)
                    .optional(),
                  sort_by: column.optional(),
                  sort: z.enum(["highest_first", "lowest_first"]).optional(),
                  limit: z.number().int().min(1).max(3000).optional(),
                  total_columns: z.array(column).max(10).optional().describe("Money or quantity columns to add up in a last row"),
                  group_by: column.optional().describe("One row for each value of this column, with `action` worked out on `column`"),
                  action: z.enum(["sum", "average", "count", "smallest", "largest"]).optional(),
                  column: column.optional(),
                })
                .optional(),
            })
          )
          .max(40)
          .optional(),
        spreadsheet_id: z.string().max(300).optional().describe("Take whole_excel, tabs and excel_table from this Google Sheet instead of the open Excel file"),
        whole_excel: z.boolean().optional().describe("Add every tab of the open Excel file in full"),
        tabs: z.array(z.string().max(200)).max(100).optional().describe("Add only these tabs in full"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ spreadsheet_id, ...ask }) => {
      const book = spreadsheet_id ? await openSheet(spreadsheet_id) : excel;
      try {
        const report = planReport(ask, book);
        const { pdf, pages } = await drawReport(report);
        const name = fileName(report.title);
        files.push({ name, pages, base64: pdf.toString("base64") });
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ made: name, pages, parts: report.parts.map((p) => p.heading).filter(Boolean).slice(0, 60), next: "The PDF is on the owner's screen with Open and Download buttons. Say in one or two sentences what is in it. Do not repeat its contents or write a link." }),
            },
          ],
        };
      } catch (e) {
        if (!(e instanceof WorkbookError)) throw e;
        return { content: [{ type: "text" as const, text: e.message }], isError: true };
      }
    }
  );
}
