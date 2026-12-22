# DesGro add-on for TallyPrime

Sends a company's figures from Tally to the DesGro site. For a Tally that runs on a hosting company's computer, which the site can't call directly.

- Sends every 15 minutes while Tally is open, and when someone picks **Send to DesGro** in Gateway of Tally.
- Sends ledgers with balances, groups, stock items and stock groups, for every company open in that Tally.
- Reads only. It can't add, change or delete anything in Tally.

**Not compiled or run on a real TallyPrime yet.** It is written from Tally's documentation. Treat the first build as a test.

## Files

| File | What it is |
|---|---|
| `DesgroPush.tdl` | The add-on. No secrets in it |
| `DesgroSettings.tdl` | The site's address and key. Made in the site's **Setup**, step 1. **Secret**, and never put in the repository |

## Build the .tcp (needs a TallyPrime Developer licence)

1. In TallyPrime Developer: **File > New Project**, then add both `.tdl` files.
2. **File > Active Project Properties > Build Options**: turn on **Authorisation required** and add the client's Tally serial number under **Target Serials**. The file is then built for that licence.
3. Press **F9** to build. The result is one `.tcp` file.

The key is inside the `.tcp`, so send it privately. If it leaks, use **Make a new settings file** in Setup: the old key stops at once, and the add-on has to be rebuilt.

## Test it before sending it to anyone

Use a TallyPrime with a **sample company**, not the client's books, and a test copy of the site.

1. **F1 > TDL & Add-on > F4 (Manage Local TDLs)**, set *Load selected TDL files on startup* to Yes and add the `.tcp`. Restart Tally.
2. **Gateway of Tally > Send to DesGro**.
3. Open the site's **Setup**. The company should be listed with the time it arrived. If a delivery was turned away, the reason is there.

Check these, because Tally's documentation doesn't settle them:

- [ ] It compiles with no errors.
- [ ] `HTTP Post` works from inside a function, and to an `https://` address.
- [ ] The `Authorization` header arrives. If not, Setup shows nothing and the site's log shows a 401.
- [ ] With two companies open, **both** appear in Setup, each with its own figures.
- [ ] The company and period on the user's screen don't change after a send.
- [ ] It sends by itself after 15 minutes, without a pop-up.
- [ ] Balances, Dr/Cr, stock and profit match TallyPrime's own reports.

## Give it to the hosting company

Send them the `.tcp` and ask them to:

1. Load it for **one** user only: one who can open every company and whose Tally stays open.
2. Allow outgoing HTTPS (port 443) from that computer to the site's address.

No incoming port has to be opened.

## Limits

- Figures are as fresh as the last send. If Tally is closed nothing is sent, and after 24 hours the site says the figures may be out of date.
- Only today's figures are sent, so the site can't answer for an earlier date.
- One company's delivery can be up to about 4.4 MB. Ledgers and stock items with nothing in them are left out to keep it small.
- Names in Indian scripts may arrive as question marks. If so, change `ASCII` to `UNICODE` in `DesgroPush.tdl`. That doubles the size.
