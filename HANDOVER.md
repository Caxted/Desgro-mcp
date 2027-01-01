# Handover checklist: giving this app to the client

Goal: after handover, **everything runs under the client's own accounts**, and nothing of yours is left in it.
Work top to bottom. Tick each box.

The app is built for **one business** (one owner's Google connection). That is the right fit for this client.

---

## A. Accounts the client owns (they create these, you can help)

| # | What | Why it must be theirs |
|---|---|---|
| 1 | **The Google account** whose Calendar, Gmail and Sheets the app should use | The app acts as this account |
| 2 | **A Google Cloud project** (console.cloud.google.com) | Holds the "Sign in / Connect Google" permission screen |
| 3 | **A Vercel account / team** (vercel.com) | Hosts the site. For a business, use a paid (Pro) plan; Vercel's free plan is for personal, non-commercial use |
| 4 | **An Anthropic account with billing** (console.anthropic.com) | The Nila page is billed to whoever owns this key |

- [ ] Client has all four, and you have been added as a **member** (not owner) wherever you still need to help.

---

## B. Google Cloud (in the client's project)

1. **APIs & Services → Library**: enable **Google Sheets API**, **Google Calendar API**, **Gmail API**, **Google Drive API** (to find sheets by name), and (for meeting notes) **Google Meet REST API**.
2. **OAuth consent screen**:
   - Client uses **Google Workspace** (work email on their own domain)? Choose **Internal**. Done, no warning screens, no weekly reconnect.
   - Client uses a plain **@gmail.com**? Choose **External**, fill in app name + their email, then press **Publish app** so the status says **In production**.
     If you leave it on "Testing", Google disconnects the app **every 7 days** and they would have to press Connect Google weekly.
     In production, Google may show a "hasn't verified this app" screen the first time: **Advanced → Go to (app)** is fine for the owner's own app.
3. **Credentials → Create credentials → OAuth client ID → Web application.**
   Authorized redirect URI: `https://THEIR-DOMAIN/api/auth/google/callback` (exactly; add `http://localhost:3000/api/auth/google/callback` only if you will still test locally).
4. Copy the **Client ID** and **Client secret**. Put them in Vercel (section D), nowhere else.

- [ ] Four APIs enabled · [ ] Consent screen set (Internal, or External + In production) · [ ] OAuth client created · [ ] Redirect URI matches the live domain

---

## C. Code and hosting

The project folder currently sits **inside a git repository in your home folder**, and it is not tracked on its own. Give the client their own repo:

```bash
cd desgro-mcp
git init
git add .
git status        # check: no .env.local, no client_secret_*.json, no .data/ in the list
git commit -m "DesGro Daily Tracker"
```

Then push to a repository the client owns (their GitHub), and **import it in Vercel**.

- [ ] Own repo created, secrets not in it (`.gitignore` already blocks `.env*` except `.env.example`, `.data/`, `client_secret_*.json`)
- [ ] Vercel project created from that repo

---

## D. Settings in Vercel

**Storage first:** Vercel project → **Storage → Create → Upstash Redis** (free tier is plenty) → connect it to this project.
Vercel adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` itself. Without this, "Connect Google" cannot save itself, and Setup shows a warning.

**Phone notifications:** also **Storage → Upstash → QStash** (free) → connect it to this project. It adds `QSTASH_TOKEN`. Without it, notices come only while the site is open in a tab (cards inside the app, and pop-ups on a computer).

Then **Settings → Environment Variables**:

| Name | Value | Notes |
|---|---|---|
| `GOOGLE_CLIENT_ID` | from section B | |
| `GOOGLE_CLIENT_SECRET` | from section B | Secret |
| `GOOGLE_REDIRECT_URI` | `https://THEIR-DOMAIN/api/auth/google/callback` | Must match section B exactly |
| `ALLOWED_EMAILS` | **only the client's address(es)** | Everyone listed can see the connected inbox. **Remove your own address.** |
| `SESSION_SECRET` | a **new** random value: `openssl rand -hex 32` | Do not reuse yours. Changing it later signs everyone out **and** means pressing Connect Google again |
| `MCP_API_KEY` | **leave it out** | If the client ever wants to connect Claude Code, they make their own **connection key** in Setup (section E, step 6). Only set this variable if you can't use storage |
| `ANTHROPIC_API_KEY` | **leave it out** | The client pastes their own key into **Setup, step 4**, once the site is live (section E). Only set this variable if you can't use storage. |
| `CHAT_MODEL` | *(optional)* | Default `claude-opus-5-5`. `claude-sonnet-5-5` costs about half and is fine for everyday questions |
| `GOOGLE_CALENDAR_ID` | *(optional)* | Default `primary` |

**Making the random value** (`SESSION_SECRET`). Works on any computer that has Node:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

(`openssl rand -hex 32` does the same if you have openssl.) Paste it straight into Vercel; don't save it in a chat or a file.

**Do not set** `GOOGLE_REFRESH_TOKEN` or `GOOGLE_SHEET_ID`. The Setup page saves both for the client.

Then **redeploy** so the settings take effect.

- [ ] Upstash connected · [ ] All values above set (all new, none copied from your own `.env.local`) · [ ] Redeployed

---

## E. First run (the client does this, on the live site, about 5 minutes)

1. Open the site → **Sign in with Google** (their account).
2. **Setup → Connect Google** → approve. They land back on Setup with "Google is connected".
3. **Setup → Create the tracker sheet.** Setup then shows the sheet as ready.
4. Setup → **Switch on Nila**: the client creates a key at console.anthropic.com (API keys → Create key, with a little credit added under Billing), pastes it into the box and presses **Save key**. The site checks it with Anthropic (free), then the step says **Ready** and shows only the last four characters. Tell them to set a **monthly spend limit** in the Anthropic console. The key can be replaced or removed there at any time.
5. *(Optional)* **Gmail drafts and sending → Allow**, if they want Nila to write and send emails. Each email is shown in full and goes only after they press **Confirm and send** or say "send it".

6. *(Optional)* **Connect other AI apps → Create my connection key**, only if they want to use Claude Code or another MCP app. The key (starts with `dgmcp_`) is shown **once**, with a ready-made command containing this site's address. They copy it into a password manager and paste the command in a terminal. The site keeps only a fingerprint, so **nobody can look the key up later**: if it is lost, they press **Make a new key** (the old one stops working at once). **Remove key** switches it off.

- [ ] Signed in · [ ] Google connected · [ ] Tracker sheet created · [ ] Nila shows Ready

---

## F. Try it for real before you leave (about 20 minutes)

**Already checked for real (on the developer's own Google account, 2026-12-15):** "Create the tracker sheet" made and saved a sheet; one task added through the Confirm step landed in it exactly once, and pressing the same Confirm again was refused; the production build served every page and the MCP endpoint correctly.

**Still first contact on the client's accounts** (so far only tested against fake Google and a **scripted stand-in for the model**): the real Anthropic answers, the Approve page changing a real event or cell, Connect Google through the browser on the live domain, and Vercel + Upstash. Use harmless test data and delete it afterwards.

- [ ] **Nila → "What's on my calendar today?"** It answers with no confirmation card.
- [ ] **"Add a task: handover test, due Friday."** A **Confirm** card appears with the task shown in plain words. Press **Not now**; nothing is added. Ask again, press **Confirm**; the task appears in the Tasks tab of the sheet. Press Confirm on the same card again: refused.
- [ ] **"Move my <a test event> to 3pm."** The assistant shows a link to the review page. Open it, check the before/after, press **Approve**; the event moves in Google Calendar. Reopen the link: it says "This change was already handled".
- [ ] **Open an old link after waiting 30+ minutes** (or just trust the test): it says "This link isn't valid any more".
- [ ] **"Set up a video call with <someone> tomorrow at 3pm."** The card shows "Google Meet link: Yes". Press **Confirm**; the event appears in Google Calendar with a Meet link that opens a real call. The card shows the link: press **Send on WhatsApp** and send it to yourself.
- [ ] **"Add a Meet link to <a test event that has none>."** Confirm, and check the link appears on that event in Google Calendar.
- [ ] **"Remind me in 20 minutes to test the reminder."** Confirm. With notifications on (press **Turn on** on the phone first), close the app: the notice should arrive at about that time.
- [ ] **WhatsApp**, on the client's phone: press **Send on WhatsApp** under an answer, and again on a PDF (ask for one). Check that the words and the file arrive.
- [ ] **Reply language:** inside Nila's message box, "Nila replies in" starts on **Malayalam**. Ask a question in English: the answer comes in Malayalam. Switch to **English + Malayalam** and ask again: the answer comes in Malayalam written in English letters (**English + Hindi** does the same with Hindi). Then ask for an email to someone: Nila talks in the chosen language and the email itself is in English. Have the client try the two "+" choices, press **Read aloud** on an answer, and say whether the wording and the voice sound natural.
- [ ] **Voices and accent** *(with a Sarvam key)*: choose **Female** under the message box and press **Read aloud** on an English answer, then in Hindi and in Malayalam. Then have the client ask a question by microphone in their own way of speaking, mixing languages and naming a real client, and check the words and the name come out right. **Tried against the real service with test sentences only, not with a person speaking.**
- [ ] **Meeting notes** (only if the client has Google Workspace with transcription): in Setup press **Allow** next to "Meeting notes (Google Meet)", hold a short test call with transcription turned on, then ask "What were the action items in my last meeting?" It should quote the call, offer tasks one at a time, and add nothing until each Confirm. On a free Gmail account, the Recent meetings card lists calls but says "No transcript"; that is expected.
- [ ] **Look at the answer quality** on three questions the client really asks (e.g. "Who do I owe a reply?"). If the wording is off, tell me; the instructions are in `src/lib/chat/prompt.ts`.
- [ ] **Connection key** *(only if they want it)*: Setup → **Create my connection key**, paste the command in a terminal, then `claude mcp list` shows `desgro` as connected and "give me my daily summary" works. **Not yet tried by the developer against a real live site** (the key flow and the MCP tools were checked end to end on a local build with a real MCP client).
- [ ] **Use it inside Claude** *(optional)*: Setup → **Use it inside Claude**, follow the three steps, then ask Claude "What needs me today?". Ask it to add a task: it should say it can't. Then press **Disconnect Claude** in Setup and ask again: it should have to reconnect. **Not yet tried with the real claude.ai.**
- [ ] **Analyze button** (Today → *Daily briefing*), once the Anthropic key is in: press **Analyze now**. It takes about 20 seconds. Read the briefing against what you know is true (does it mention the right emails, the right overdue tasks, the right balances?) and check the line at the bottom: it lists what was read and what couldn't be, and how many tokens it used. Press it again straight away: it should show the same briefing without a new request. **Never tried with the real Anthropic API** (only a pretend one that records what it was sent), so the wording and cost per press are unmeasured; if the briefing is too long or too thin, the instructions are in `src/lib/analysis/briefing.ts`.
- [ ] **Tally (the accounts)**, *only if the client uses it. Nothing here has ever run against a real Tally; it was built and tested against a pretend one.* Ask whoever looks after the office computer for: TallyPrime open with both companies loaded, its HTTP server on, and the **https address and key of the tunnel/gateway** in front of it (Tally has no keys of its own). Then in Setup → **Connect your accounts (Tally)**: **Check connection**.
  - [ ] *If Tally is on a hosting company's computer and this site can't call it:* use the add-on instead of an address. Follow `tally-addon/README.md`, then compare the figures as below.
  - [ ] Both companies are listed with their exact names. If not, ask what TallyPrime shows under *Select Company*.
  - [ ] **The sample balances match TallyPrime, and Dr/Cr are the right way round.** If sales show as Dr and purchases as Cr, open *More options*, tick "Debit balances come as positive numbers", and check again.
  - [ ] **Check connection** also lists the real **stock groups and sales and purchase ledger names**. Read them: the vehicle / spare parts / service split works by finding words in those names (the boxes under the list are prefilled with common words). Adjust the words so each of the client's names lands in the right bucket.
  - [ ] Save, then open **Today**: **Your business** is at the top with each company's card (above **Your day**). Compare **Cash and bank**, **Customers owe you** (Sundry Debtors), **You owe suppliers** (Sundry Creditors) and **Sales this year** with TallyPrime's Balance Sheet / Trial Balance for the same date.
  - [ ] Compare the **profit or loss** with TallyPrime's own *Profit & Loss A/c* for the year so far. They should match to the rupee. If they don't, note both numbers and the card's warning line: the usual causes are stock valued differently, custom primary groups (only the standard six are counted), or a company whose year doesn't start on 1 April.
  - [ ] Ask Nila "How is <company> doing this year?" and "Which customers owe us the most?"
  - [ ] Open the **Accounts** page and go through the tabs for each company. Compare with TallyPrime: **Stock** total with *Stock Summary* (and the vehicle / spare split with the stock groups), **Sales & purchases** totals with the sales and purchase registers (they should equal the profit and loss's sales and purchases), **Fixed assets** with the Balance Sheet's fixed assets. A heading called **Other (not matched)** means some names matched no word: change the words in Setup (*How stock, sales and purchases are sorted*) until it empties.
  - [ ] **Quantities** show as "3 Nos" when Tally gives a closing balance in that form. If a quantity looks wrong or missing, note the item and what TallyPrime shows.
  - [ ] **Receipts and payments are not built** (they need a voucher export that couldn't be checked without a real Tally). Ask for them after the points above are confirmed.
- [ ] Delete the test task and put the test event back.

---

## G. Clean-up: remove everything of yours

- [ ] **Delete the two `client_secret_*.json` files** in the project folder (they contain a client secret).
- [ ] **Delete your own `.env.local`** from anything you hand over (zip/USB), or hand over only the repo.
- [ ] If your **development Google Cloud project** is no longer needed, delete it. Otherwise it keeps working with your old secret.
- [ ] Remove your sign-in address from `ALLOWED_EMAILS` and redeploy.
- [ ] If you connected **Claude Code** to your trial site, run `claude mcp remove desgro` (and use `--scope user` if you added it that way) so it doesn't keep pointing at the old address.
- [ ] On your own Google account: myaccount.google.com → **Security → Third-party apps and services** → remove the dev app, so your old refresh token stops working.
- [ ] Make sure the **client**, not you, is the owner of the Vercel project, the Upstash database, the Google Cloud project and the Anthropic key.

---

## H. What to tell the client (short version)

- **Open the site, sign in.** Today shows what needs them now. **Nila**, the AI assistant, answers questions in plain words. It replies in Malayalam to begin with; English, Hindi, or Malayalam or Hindi typed in English letters ("English + Malayalam", "English + Hindi") can be picked inside the message box.
- The assistant **never changes anything on its own**: anything that adds or edits shows a card with **Confirm / Not now**. Bigger changes (moving events, editing sheet cells, saving a draft) open a review page first.
- It **sends an email only after they agree** to the one on screen, by pressing **Confirm and send** or saying "send it". It says when new mail arrives **only while the site is open in a browser tab**.
- **Connecting other AI apps is optional** (Setup → Connect other AI apps). The key is theirs: shown once, kept only as a fingerprint. Treat it like a password, because it opens their calendar, sheet and inbox to whichever app holds it. If it leaks or is lost: **Make a new key**.
- Chat history stays **in that browser only**. "Start a new chat" wipes it.
- Costs: Vercel and Upstash on their plans, plus **Anthropic usage**, which grows with how much they chat. Check usage in console.anthropic.com.
- **Notifications:** press **Turn on** once on each phone. One comes 15 to 20 minutes before each meeting, one at the time of each reminder ("remind me at 4 to call Ravi"), at 8 AM one with what is due, and at 8 PM one with tomorrow's meetings and reminders, even when the app is closed. On an iPhone, add the site to the Home Screen first.
- **WhatsApp:** the **Send on WhatsApp** button opens WhatsApp with the words or the PDF ready. **They** choose who gets it and press send; the app never sends there by itself.
- **On a phone, put it on the home screen:** open the site, then iPhone: Share, Add to Home Screen. Android Chrome: menu, Install app. It then opens like an app. It does not work offline (on purpose: it shows private data).

---

## If something goes wrong

| What they see | What it means | Fix |
|---|---|---|
| "Google is not connected yet" | Nothing saved, or `SESSION_SECRET` was changed | Setup → **Connect Google** |
| Connect Google must be pressed **every week** | Consent screen is still in **Testing** | Section B step 2: publish it (or use Internal) |
| Setup shows "This site can't remember your settings yet" | No Upstash storage connected | Section D, then redeploy |
| Nila says "One more step to switch this on" | No key pasted yet (or it was removed) | Setup → step 4 → paste the key |
| "Anthropic didn't accept that key" when saving | Key copied incompletely, deleted, or switched off in the Anthropic console | Create a new key and paste it again |
| Nila worked, then says Anthropic refused the key | The key was deleted or the account is blocked; or `SESSION_SECRET` was changed (saved secrets become unreadable) | Paste a key again in Setup → step 4 |
| Nila says the key was refused | Wrong or revoked key | Make a new key in console.anthropic.com |
| Claude Code says "Not connected" (401) | No connection key has been made (or it was removed) | Setup → **Connect other AI apps** → **Create my connection key** |
| Claude Code gets "Unauthorized" (401) | Old or wrong key, or a new key was made since, or `SESSION_SECRET` was changed | Make a new key in Setup and run the new command (`claude mcp remove desgro` first if it already exists) |
| They lost the connection key | It can't be read back, by design | Setup → **Make a new key**. The old one stops at once |
| "Couldn't check this link just now. Nothing was changed." | Storage was unreachable for a moment | Try again in a minute |
| Sign-in says "not allowed" | Their address is not in `ALLOWED_EMAILS` | Add it and redeploy |
| Google error `redirect_uri_mismatch` | `GOOGLE_REDIRECT_URI` and the Google Cloud list differ | Make them identical, character for character |

---

## Known limits (be honest with the client)

- **One owner.** Everyone in `ALLOWED_EMAILS` shares the one Google connection and can see that inbox.
- **Not yet run with a real Anthropic key.** The live Vercel + Upstash site has been checked by signing in, connecting Google and reading real data; the assistant was tested with a scripted stand-in only. Real writes to Google have been tried once (adding a task, see section F); the Approve page's edits to a real event or cell have not. Section F is where they get checked.
- The assistant is a language model: it can misread an email or sound sure when it is wrong. That is why every change needs a Confirm or an Approve.
- **The reply language is an instruction to the AI, not a guarantee.** In tests with Gemini's small model and stand-in data, one of three PDFs asked for in English came out in Malayalam while Malayalam was selected. Saying "PDF in English" worked all three times. The same model's Malayalam in English letters was sometimes awkward, with an odd Tamil-sounding word.
- Notifications come at fixed times: 15 to 20 minutes before a meeting, within a few minutes of a reminder's time, 8 AM for tasks and follow-ups that are due, and 8 PM for tomorrow. A meeting added less than 15 minutes ahead is announced at the next 5-minute check. A reminder is a calendar event whose title starts with "Reminder:". Reminders by email or WhatsApp are not built.
- **WhatsApp is hand-sent.** The app can't send a message by itself. A very long answer goes through the phone's Share window or is copied; where that window can't take a PDF, it is downloaded to attach by hand.
- **Google Meet links, WhatsApp sharing and notifications have been tried only against stand-ins**, not on a real account and phone. The women's voices and the accent settings are accepted by the real Sarvam service but haven't been tried with a person speaking. Section F checks them.
- **Tally is read-only and mostly built, but never run on a real Tally.** It gives ledger balances, profit and loss, stock, sales and purchases (vehicle / spare / service) and fixed assets for each company, on Today and the Accounts page. **Receipts and payments are not built** (they need voucher-level exports). The vehicle / spare / service split is made by matching words against the names of the client's stock groups and sales and purchase ledgers, not by anything Tally labels, so it depends on how they named things (editable in Setup; unmatched shows as "Other"). The profit and loss is computed by this app from ledger balances, not copied from Tally's own report, and Tally's debit/credit sign convention is a setting to confirm on first connection. Reaching Tally from the internet needs a tunnel or gateway set up by whoever looks after the office computer; if that computer is off or TallyPrime is closed, the cards say so.
