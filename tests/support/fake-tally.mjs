// A pretend Tally: a real HTTP server that answers the XML requests this app sends, from a small set of books.
// It is built from Tally's documented request/response shapes and from how its exports are known to behave
// (capital-letter tags, TYPE attributes, "&#4; Primary", UTF-16 answers). It is NOT real Tally, so a passing test
// here shows the app handles those shapes, not that a particular TallyPrime version sends them.
import http from "node:http";

// Credit-positive amounts: a credit balance is positive, a debit balance negative.
// Hand-worked totals for motors-style "Motors" (used by the tests):
//   sales 4,800,000 + closing stock 1,500,000 - opening stock 1,000,000 - purchases 3,400,000 - direct expenses 20,000 = gross 1,880,000
//   gross + indirect income 10,000 - indirect expenses 600,000 = net profit 1,290,000
//   cash and bank 1,300,000 (Dr), customers owe 450,000, suppliers are owed 200,000
export const MOTORS = {
  name: "Acme Motors",
  groups: [
    ["Current Assets", ""],
    ["Bank Accounts", "Current Assets"],
    ["Cash-in-Hand", "Current Assets"],
    ["Sundry Debtors", "Current Assets"],
    ["Current Liabilities", ""],
    ["Sundry Creditors", "Current Liabilities"],
    ["Sales Accounts", ""],
    ["Purchase Accounts", ""],
    ["Direct Expenses", ""],
    ["Indirect Expenses", ""],
    ["Indirect Incomes", ""],
    ["Fixed Assets", ""],
    ["Plant and Machinery", "Fixed Assets"],
  ],
  ledgers: [
    ["Cash", "Cash-in-Hand", -50000],
    ["Workshop Equipment", "Plant and Machinery", -150000],
    ["Showroom Building", "Fixed Assets", -2000000],
    ["HDFC Bank", "Bank Accounts", -1250000],
    ["Ravi Traders", "Sundry Debtors", -300000],
    ["Sharma & Sons", "Sundry Debtors", -150000],
    ["Spare Parts Supplier", "Sundry Creditors", 200000],
    ["Vehicle Sales", "Sales Accounts", 4000000],
    ["Spare Sales", "Sales Accounts", 600000],
    ["Service Income", "Sales Accounts", 200000],
    ["Vehicle Purchases", "Purchase Accounts", -3000000],
    ["Spare Purchases", "Purchase Accounts", -400000],
    ["Freight Inward", "Direct Expenses", -20000],
    ["Showroom Rent", "Indirect Expenses", -240000],
    ["Salaries", "Indirect Expenses", -360000],
    ["Interest Received", "Indirect Incomes", 10000],
    ["Old Dormant Ledger", "Sundry Debtors", 0],
  ],
  // stock groups: [name, parent]; items: [name, stock group, opening value, closing value, quantity text]
  stockGroups: [
    ["Vehicles", ""],
    ["Hatchbacks", "Vehicles"],
    ["Spare Parts", ""],
  ],
  stock: [
    ["Swift Dzire", "Hatchbacks", 800000, 1200000, "3 Nos"],
    ["Brake Pads", "Spare Parts", 200000, 300000, "1,200 Nos"],
  ],
};

export const DEVELOPERS = {
  name: "Acme Developers",
  groups: [
    ["Current Assets", ""],
    ["Bank Accounts", "Current Assets"],
    ["Sales Accounts", ""],
    ["Direct Expenses", ""],
    ["Fixed Assets", ""],
  ],
  ledgers: [
    ["ICICI Bank", "Bank Accounts", -900000],
    ["Flat Sales", "Sales Accounts", 7000000],
    ["Construction Cost", "Direct Expenses", -5000000],
    ["Land", "Fixed Assets", -2500000],
  ],
  stockGroups: [],
  stock: [], // a company with no inventory
};

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const unesc = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/**
 * options:
 *   companies   the books to serve (default: Motors and Developers)
 *   key         when set, requests must carry this key (as Bearer in Authorization, or raw in `keyHeader`)
 *   keyHeader   the header the key must be in (default "authorization")
 *   convention  "dr-negative" (default), "dr-positive" (debits come as positive numbers) or "suffix" (1234.50 Dr / 99 Cr)
 *   utf16       answer in UTF-16LE with a byte-order mark, like some Tally versions
 *   mode        "ok" | "html" (a login page) | "error502" | "notfound" | "redirect" | "slow" | "huge"
 *   failStock / failGroups / failStockGroups   make that one question fail with a Tally error
 */
export async function startFakeTally(options = {}) {
  const state = {
    companies: options.companies ?? [MOTORS, DEVELOPERS],
    key: options.key ?? null,
    keyHeader: (options.keyHeader ?? "authorization").toLowerCase(),
    convention: options.convention ?? "dr-negative",
    utf16: Boolean(options.utf16),
    mode: options.mode ?? "ok",
    failStock: Boolean(options.failStock),
    failGroups: Boolean(options.failGroups),
    failStockGroups: Boolean(options.failStockGroups),
  };
  const requests = []; // { company, id, type, from, to, headers, xml }
  let redirectTargetHits = 0;

  const amount = (credit) => {
    if (state.convention === "dr-positive") return (-credit).toFixed(2);
    if (state.convention === "suffix") return `${Math.abs(credit).toFixed(2)} ${credit < 0 ? "Dr" : "Cr"}`;
    return credit.toFixed(2);
  };

  const envelope = (body) =>
    `<?xml version="1.0"?><ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER><BODY><DESC><CMPINFO><COMPANY>1</COMPANY></CMPINFO></DESC><DATA><COLLECTION>${body}</COLLECTION></DATA></BODY></ENVELOPE>`;
  const lineError = (text) => `<ENVELOPE><LINEERROR>${esc(text)}</LINEERROR></ENVELOPE>`;

  function answer(req, xml) {
    const id = /<ID>([^<]*)<\/ID>/.exec(xml)?.[1] ?? "";
    const type = /<COLLECTION [^>]*><TYPE>([^<]*)<\/TYPE>/.exec(xml)?.[1] ?? "";
    const companyName = unesc(/<SVCURRENTCOMPANY>([^<]*)<\/SVCURRENTCOMPANY>/.exec(xml)?.[1] ?? "");
    const from = /<SVFROMDATE[^>]*>([^<]*)</.exec(xml)?.[1] ?? "";
    const to = /<SVTODATE[^>]*>([^<]*)</.exec(xml)?.[1] ?? "";
    requests.push({ company: companyName, id, type, from, to, headers: req.headers, xml });

    if (id === "List of Companies" || type === "Company") {
      return envelope(state.companies.map((c) => `<COMPANY NAME="${esc(c.name)}" RESERVEDNAME=""><NAME TYPE="String">${esc(c.name)}</NAME></COMPANY>`).join(""));
    }
    const company = state.companies.find((c) => c.name === companyName);
    if (!company) return lineError(`Could not set 'SVCurrentCompany' to '${companyName}'`);

    if (type === "Ledger") {
      return envelope(
        company.ledgers
          .map(
            ([name, parent, credit]) =>
              `<LEDGER NAME="${esc(name)}" RESERVEDNAME=""><PARENT TYPE="String">${esc(parent)}</PARENT><CLOSINGBALANCE TYPE="Amount">${amount(credit)}</CLOSINGBALANCE></LEDGER>`
          )
          .join("")
      );
    }
    if (type === "Group") {
      if (state.failGroups) return lineError("Group collection is not available");
      return envelope(
        company.groups
          .map(([name, parent]) => `<GROUP NAME="${esc(name)}" RESERVEDNAME=""><PARENT TYPE="String">${parent ? esc(parent) : "&#4; Primary"}</PARENT></GROUP>`)
          .join("")
      );
    }
    if (type === "StockItem") {
      if (state.failStock) return lineError("Stock item collection is not available");
      return envelope(
        company.stock
          .map(
            ([name, group, opening, closing, quantity]) =>
              `<STOCKITEM NAME="${esc(name)}"><PARENT TYPE="String">${group ? esc(group) : "&#4; Primary"}</PARENT><OPENINGVALUE TYPE="Amount">${opening.toFixed(2)}</OPENINGVALUE><CLOSINGVALUE TYPE="Amount">${closing.toFixed(2)}</CLOSINGVALUE><CLOSINGBALANCE TYPE="Quantity">${esc(quantity ?? "")}</CLOSINGBALANCE></STOCKITEM>`
          )
          .join("")
      );
    }
    if (type === "StockGroup") {
      if (state.failStockGroups) return lineError("Stock group collection is not available");
      return envelope(
        (company.stockGroups ?? [])
          .map(([name, parent]) => `<STOCKGROUP NAME="${esc(name)}" RESERVEDNAME=""><PARENT TYPE="String">${parent ? esc(parent) : "&#4; Primary"}</PARENT></STOCKGROUP>`)
          .join("")
      );
    }
    return `<RESPONSE>Unknown Request, cannot be processed</RESPONSE>`;
  }

  const server = http.createServer((req, res) => {
    if (req.url === "/elsewhere") {
      redirectTargetHits++;
      res.end("you should not be here");
      return;
    }
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (state.key) {
        const sent = req.headers[state.keyHeader];
        const expected = state.keyHeader === "authorization" ? `Bearer ${state.key}` : state.key;
        if (sent !== expected) {
          requests.push({ company: "", id: "(refused)", type: "", from: "", to: "", headers: req.headers, xml: body });
          res.writeHead(401, { "Content-Type": "text/plain" });
          res.end("Unauthorized");
          return;
        }
      }
      if (state.mode === "html") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end("<html><body><h1>Please sign in</h1></body></html>");
        return;
      }
      if (state.mode === "error502") {
        res.writeHead(502);
        res.end("Bad gateway");
        return;
      }
      if (state.mode === "notfound") {
        res.writeHead(404);
        res.end("nope");
        return;
      }
      if (state.mode === "redirect") {
        res.writeHead(302, { Location: `http://127.0.0.1:${server.address().port}/elsewhere` });
        res.end();
        return;
      }
      if (state.mode === "slow") return; // never answers
      if (state.mode === "huge") {
        res.writeHead(200, { "Content-Type": "text/xml" });
        res.end(`<ENVELOPE>${"<X>1</X>".repeat(2_000_000)}</ENVELOPE>`);
        return;
      }
      const xml = answer(req, body);
      if (state.utf16) {
        const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, "utf16le")]);
        res.writeHead(200, { "Content-Type": "text/xml; charset=utf-16" });
        res.end(bytes);
      } else {
        res.writeHead(200, { "Content-Type": "text/xml; charset=utf-8" });
        res.end(xml);
      }
    });
  });

  await new Promise((resolve) => server.listen(options.port ?? 0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url,
    requests,
    state,
    redirectTargetHits: () => redirectTargetHits,
    close: () => new Promise((resolve) => (server.closeAllConnections?.(), server.close(resolve))),
  };
}
