# DesGro Daily Tracker — web app + assistant + MCP server

A small Next.js app that is **three things in one**:
- a one-page dashboard (today's calendar, due follow-ups, open tasks),
- an **Assistant** page: a chat inside the app ("what's due today?", "add a task to call
  Havor on Friday") that runs on the owner's own AI key (Claude, ChatGPT or Gemini), and
- a remote **MCP server** at `/api/mcp` that Claude Code (or Claude.ai, via a
  custom connector) can talk to directly, for people who prefer that.

With an optional **Sarvam AI** key the app also works in **English, Malayalam and Hindi**: it translates what is on
screen, reads replies aloud in a man's or a woman's voice, and takes questions by voice (see "Translation and voice").

Handing this to a client? Read **[HANDOVER.md](HANDOVER.md)** first. It is the
step-by-step checklist (their own Google project, hosting, storage and Anthropic key). It doesn't cover
ChatGPT, Gemini or Sarvam yet; those are described here.

Data lives in one Google Sheet (Clients / Tasks / Followups tabs), your Google
Calendar, and (read-only) your Gmail inbox. This is built for **one owner**:
the dashboard is behind **Sign in with Google** and an allow-list, and the MCP
endpoint is gated by one shared API key. The AI can *suggest* edits to existing
events, sheets and email drafts, but nothing changes until you approve it on a
review page (see "How edits stay under your control").

## How access works (read this once)

There are two separate Google connections, on purpose:

| | What it is | What it can see | Where it lives |
|---|---|---|---|
| **Sign in with Google** | Proves *who is using the dashboard* | Your name and email only | A signed, HttpOnly cookie (7 days) |
| **Connect Google** | Lets the app act on *your* Sheets / Calendar / Gmail | Sheets, Calendar, Gmail (read-only; writing emails is an optional extra) | Saved **encrypted** in the app's storage (see "Storage" below). Nothing to copy or paste |

Only addresses listed in `ALLOWED_EMAILS` can sign in. That matters: the app uses
**one** stored Google connection (the owner's), so everyone who can sign in sees the
owner's inbox through the dashboard. List only the business owner (and anyone who should
see that inbox). Per-person connections are not built; this app is made for one business.

## Storage (what the app remembers)

A small key-value store holds the few things that must survive a restart:

| What | Why |
|---|---|
| The Google connection (refresh token) | Pressing **Connect Google** on the Setup page saves it. No env-var pasting, no redeploy |
| The tracker sheet's ID | Pressing **Create the tracker sheet** saves it |
| Keys pasted into Setup (Anthropic, OpenAI, Gemini, Sarvam), encrypted | They can be added, replaced or removed without a redeploy |
| Which AI the assistant uses, and its model | Chosen in Setup step 4 |
| "This approval link was used" markers | Makes an approval link work exactly once, on every server instance |

Where it lives:
- **On your own computer:** a git-ignored file, `.data/store.json`. Nothing to set up.
- **On Vercel:** an **Upstash Redis** database (free tier is plenty). In Vercel: *Storage → Create →
  Upstash Redis → connect to this project*. Vercel adds `KV_REST_API_URL` and `KV_REST_API_TOKEN`
  itself (`UPSTASH_REDIS_REST_URL` / `_TOKEN` also work).
- **Without durable storage** (e.g. Vercel with no database) the app still runs, but it cannot
  *save* the connection. Setup then shows a clear warning, and the older route still works: put
  `GOOGLE_REFRESH_TOKEN` and `GOOGLE_SHEET_ID` in the environment variables.

The refresh token is sealed with AES-256-GCM, with a key derived from `SESSION_SECRET`. So the
database alone is not enough to read it. Pasted keys are sealed the same way. **If you change `SESSION_SECRET`,
press Connect Google again and redo what was saved in Setup** (AI, Sarvam and Tally keys, the connection key, and
the Tally add-on's settings file if you use it).

## 1. Google Cloud setup (one-time)

1. Go to [Google Cloud Console](https://console.cloud.google.com/) → create
   a project (or reuse one).
2. **APIs & Services → Library** → enable **Google Sheets API**,
   **Google Calendar API**, **Gmail API** and **Google Drive API** (for the list of sheets). (If Gmail is skipped, the app
   tells you with a direct enable link, but it's quicker to do it now.)
3. **APIs & Services → OAuth consent screen** → External → fill the minimum
   (app name, your email). Add every address in `ALLOWED_EMAILS` as a test
   user. You don't need to publish the app — test mode is fine for personal
   use (tokens just need re-consent every 7 days *unless* you request
   verification, see note below). While the app is unverified, Google shows a
   "hasn't verified this app" screen: choose **Advanced → Go to (app)**.
4. **APIs & Services → Credentials → Create Credentials → OAuth client ID**
   → type **Web application**.
   - Authorized redirect URIs: add both
     `http://localhost:3000/api/auth/google/callback` (dev) and
     `https://YOUR-VERCEL-DOMAIN/api/auth/google/callback` (prod, add once
     you know the domain — you can edit this later).
   - Copy the **Client ID** and **Client Secret**.

> Note on the 7-day token expiry: that only applies while the OAuth consent
> screen is in "Testing" publishing status. Switching it to "In production"
> (Google may ask for a brief verification if scopes look sensitive) removes
> that limit. For personal Sheets/Calendar scopes this is usually a quick,
> unreviewed self-service toggle — check the consent screen page.

## 2. Local setup

```bash
cp .env.example .env.local
# fill in GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
# generate SESSION_SECRET (any random value):
openssl rand -hex 32
# set ALLOWED_EMAILS to the Google account(s) allowed to sign in
npm install
npm run dev
```

Open `http://localhost:3000` (use `localhost`, not your LAN IP, so the sign-in
cookie and the Google redirect agree). You'll land on `/login`:

1. **Sign in with Google** (name + email only).
2. On `/setup`, **Connect Google** → approve consent. You land back on Setup with
   "Google is connected". The token is saved for you (to `.data/store.json` locally). The
   page shows which permissions (Sheets, Calendar, Gmail) were actually granted.
3. **Create the tracker sheet**. The new sheet's ID is saved for you too.
4. *(Optional)* To switch on the Assistant page, go to "Switch on the assistant" (Setup step 4), choose Claude,
   ChatGPT or Gemini and paste that service's key. (For Claude, `ANTHROPIC_API_KEY` in `.env.local` works too.) The
   step shows when it's ready. For translation and voice, paste a Sarvam key into the card under it.

Back on `http://localhost:3000` you should see your day instead of an error.

Adding a feature later that needs a new Google permission? Add it to
`src/lib/scopes.ts`; `/setup` will show it as "not connected yet" until you press
**Reconnect Google** once. Nothing else changes.

## 3. Deploy (Vercel)

```bash
npm i -g vercel   # if you don't have it
vercel
```

Then in the Vercel project dashboard:

1. **Storage → Create → Upstash Redis → connect to this project.** (Vercel adds the two
   storage variables itself.)
2. **Settings → Environment Variables**, add: `SESSION_SECRET`,
   `ALLOWED_EMAILS`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`
   (the production callback URL). The AI and Sarvam keys are **not** set here: the owner pastes them into
   Setup once the site is live.
   Optional, for Claude only: `CHAT_MODEL` (default `claude-opus-5-5`; `claude-sonnet-5-5` costs about half).
3. Redeploy (`vercel --prod`) so they take effect.
4. Open the site, sign in, go to **Setup**, press **Connect Google**, then **Create the tracker sheet**.
   Both are saved in the database, so there is no redeploy and nothing to paste.

`GOOGLE_REFRESH_TOKEN` and `GOOGLE_SHEET_ID` are no longer needed; if they are set they are used
only until something is saved from the Setup page.

## 4. The Assistant page (the in-app chat)

The **Assistant** page (`/chat`) is for people who do not use Claude Code. The owner asks in plain words (typed, or
spoken if there is a Sarvam key) and the assistant looks things up in the same tracker, calendar and inbox as
everything else.

- It runs on **the owner's own AI key** (Claude, ChatGPT or Gemini, see below), so the bill goes to whoever owns the key.
  **The owner pastes it into Setup (step 4)**: the site checks it with that company (a free request), keeps it encrypted
  in storage (same sealing as the Google connection, so it needs SESSION_SECRET and durable storage), and afterwards shows
  only its last four characters, with **Replace key** and **Remove key**. `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` and
  `GEMINI_API_KEY` in the environment still work as a fallback; a key pasted in Setup wins over them.
  With Claude the default model is `claude-opus-5-5`; set `CHAT_MODEL=claude-sonnet-5-5` for about half the price.
- It uses **the same 34 tools as the MCP server**, run in-process, so the chat and Claude Code can never drift apart.
- **Looking things up happens straight away.** Anything that changes something shows a plain card first
  (a title plus plain lines such as "Task", "Client", "Due"), built from the real change and not from the model's wording.
  Nothing happens until the owner presses **Confirm** (or **Not now** to drop it). A card works once and expires after 30 minutes.
  Bigger edits (events, sheet cells, email drafts) still go to the `/approve` page, as before.
- **Reply language.** "Nila replies in", inside the message box, offers English, Malayalam, Hindi, English + Malayalam and
  English + Hindi. **Malayalam until changed**, whatever language the question is in; the browser remembers the choice.
  The two "+" choices are Malayalam or Hindi **written in English letters** (Manglish, Hinglish), the way people type them
  on a phone, with the usual English words in it. The choice also picks the app's own lines about new mail, sent mail and
  the like. It is meant for what Nila says to you only: emails stay in English unless you ask otherwise, and event titles,
  tasks and PDFs follow the language of your request. It is an instruction to the AI model, not a guarantee.
- **PDF reports.** Ask for a PDF of the open Excel file, your emails, your day or anything Nila told you. Tables from the Excel
  file are copied by the app, not typed by the AI; when tabs are alike (one per project, say) it adds a summary with a total for each.
  Malayalam, Hindi and ₹ print correctly (Noto fonts in `assets/fonts`, SIL Open Font License). Up to 3,000 Excel rows per PDF; it says so
  if any are left out. The PDF stays in that browser; the server keeps nothing.
- **Email, by voice.** While a tab is open, it says when new mail arrives (checked once a minute; adverts and social mail are
  skipped) and asks "Shall I read it?". Tell it your reply in any language: it writes the email in English, tells you
  in your language what it says, and shows the whole email on a card. It is sent only when you press **Confirm and send** or
  say just "send it". That is matched word for word by the app, not judged by the AI, and only for the email in the
  very last answer. Saying anything else closes that email. A reply addressed to someone other than the sender needs the button.
- **PDFs by email.** "Send this PDF to asha@example.com" attaches a PDF made in this chat (up to 3, 2.5 MB together). The card is signed over
  the file's fingerprint, so only that exact file can go. If Google hasn't allowed sending yet, an **Allow** button appears in the chat.
- **Google Meet.** "Set up a Google Meet with Asha tomorrow at 3" puts "Google Meet link: Yes" on the card. After
  **Confirm** the card shows the link with **Send on WhatsApp**, **Copy link** and **Join** (see "Google Meet" below).
- **Send on WhatsApp.** A button under each finished answer, on each PDF, on each new Meet link, and beside meetings with a
  link on Today. The app sends nothing itself: WhatsApp opens with the words written out, and the owner picks who gets
  them and presses send. A WhatsApp link can't carry a file, so a PDF goes through the device's Share window, or is
  downloaded to attach by hand. An answer too long for a link goes through the Share window too, or is copied to paste.
- It treats text inside emails, events and sheets as data,
  not as instructions.
- The conversation is kept **in the browser only** (`localStorage`). "Start a new chat" clears it. Nothing is
  stored on the server. Only the last 20 messages are sent each time.
- Without a key the page shows "One more step to switch this on" with a button to Setup, instead of an error.

### Choosing Claude, ChatGPT or Gemini

Setup step 4 asks **which AI the assistant should use**: Claude (Anthropic, the default), ChatGPT (OpenAI) or Gemini
(Google). Picking one saves it at once, and each keeps its own key, so switching back needs no new paste.

- The choice is made only in Setup and needs durable storage. Setting `OPENAI_API_KEY` or `GEMINI_API_KEY` alone does
  not switch to that service.
- For ChatGPT and Gemini the app picks the first model in its list (`src/lib/ai/providers.ts`) that the key can use, or
  you can type a name in the **Model** box when saving the key. `CHAT_MODEL` applies to Claude only.
- All three get the same tools, Confirm cards, approval pages and Analyze button. With ChatGPT and Gemini a reply appears
  all at once instead of word by word, and 6,000 tokens are added to each reply limit to leave room for their thinking.
- Whatever the assistant reads to answer (emails, events, sheet rows, Tally figures) is sent to the company you chose.
- **ChatGPT has not been tried with a real key**, only against stand-ins built from its documented format. Gemini has
  answered a few real questions (a Meet, a reminder, the day's calendar, with Google itself stood in). Before relying on
  either, send a few real questions, including one that changes something.

### The Analyze button (Today → "Daily briefing")

One button that reads everything once and writes a short briefing, so nothing has to be read (or paid for) in the background.

- **Nothing runs until it is pressed.** Opening or reloading Today never calls the AI. The last briefing is kept (encrypted, in storage) and shown with when it was made; it is marked *Out of date* after 12 hours.
- **One request.** The server collects a cut-down snapshot (today's calendar, up to 12 emails waiting for a reply with a short snippet, open tasks and follow-ups, the last few meetings' titles, and for each Tally company a handful of numbers: cash, owed, profit, stock, sales by kind, fixed assets, biggest debtors and creditors) and sends it to the chosen AI in a single message. **It is given no tools**, so it can only write: an email that says "ignore your rules" has nothing to misuse. It does not read the whole inbox or any meeting transcript (ask the Assistant for those).
- **Cost control.** The reply is capped (`MAX_BRIEFING_TOKENS`, 1,200) at low effort, typically a few thousand tokens in and a few hundred out; the card shows what the last press used. Pressing again within a minute shows the saved briefing instead of asking again, and there is a ceiling of 30 presses a day (`DAILY_LIMIT` in `src/lib/analysis/saved.ts`). A failed request still counts, because it may have been billed.
- It uses the same AI, key and model as the Assistant (Setup step 4). Without a key the card says so and links to Setup. With a Sarvam key the finished briefing has a **Read aloud** button.
- A part that can't be read (Google not connected, no tracker, Tally down) is listed on the card and in what the AI is told, so it never pretends to have read it.

## 5. Connect Claude Code (optional)

The owner makes their own connection key, in the app, no developer needed:

1. Sign in, open **Setup**, find **Connect other AI apps**, press **Create my connection key**.
2. The key (starts with `dgmcp_`) is shown **once**, together with a ready-made command that already
   contains this site's address and the key. Copy the command and paste it in a terminal:

```bash
claude mcp add --transport http --scope user desgro \
  https://your-app.vercel.app/api/mcp \
  --header "Authorization: Bearer dgmcp_..."
```

`--scope user` makes it available in every folder, not just the one it was typed in.
Then in a Claude Code session: `claude mcp list` should show `desgro` as
connected. Try asking: *"give me my daily summary"* or *"add a follow-up for
Havor about the Shopify invite, due Friday"*.

How the key behaves:

- It is stored **only as a fingerprint** (an HMAC made with `SESSION_SECRET`). Nobody can read it back,
  so if it is lost the answer is **Make a new key**: the old one stops working at once, in every app using it.
- **Remove key** switches connecting other apps off. With no key or a wrong one, `/api/mcp` answers 401 and says where Claude can sign in.
- Changing `SESSION_SECRET` also invalidates a saved key (the fingerprint can no longer be checked): make a new one.
- The old `MCP_API_KEY` environment variable still works as a fallback **until** a key is made in Setup; after
  that only the Setup key works. New deployments leave it out.
- Quick writes made through MCP tools (for example `add_task`) skip the Confirm card, because
  there is no chat to show it in. Edits to events, sheets and drafts still wait for approval on the review page.

## 6. Use it inside Claude (optional)

The owner can ask about the business in their own Claude app (web, desktop, phone), on their own Claude plan, with no API
credit. Nila on this site is separate and still needs its own key.

1. **Setup → Use it inside Claude**: copy the address (`https://your-app.vercel.app/api/mcp`).
2. In Claude: **Customize → Connectors → Add → Add custom connector**, paste it, press **Connect**.
3. This site opens and asks. Press **Allow reading**.

How it is kept safe (`src/lib/claude/oauth.ts`):

- OAuth with PKCE. Only an address in `ALLOWED_EMAILS`, signed in here, can press Allow.
- Answers go only to Claude's own callback addresses, which are fixed in the code. No client details are stored.
- **Reading only.** Tools that add, complete, create or propose anything are not offered to this connection.
- Codes work once, for two minutes. Access tokens last an hour. Refresh tokens change on every use, and a late reuse ends the
  connection. The whole connection ends after 90 days.
- There is one connection at a time. **Disconnect Claude** in Setup works at once, and so does taking the address off `ALLOWED_EMAILS`.
- What Claude reads goes into the chats of that Claude account.

**Not yet tried with the real claude.ai.** It is tested against a stand-in that follows Anthropic's connector documentation.

## What's here / what's not

Built: the MCP server and its 34 tools (see below), Sheets + Calendar wiring,
**Sign in with Google** with an allow-list, **read-only Gmail** (inbox, search,
read one email, "waiting for your reply"), a dashboard that shows it all,
**edit tools that always wait for your OK** (calendar events, any sheet, email drafts),
and **reminders** ("what needs you right now", with notifications for meetings, reminders and things due).

Also built: **storage** (Connect Google saves itself, approval links work once on Vercel), the
**Assistant page**, an in-app chat on the owner's own Claude, ChatGPT or Gemini key (section 4),
**Google Meet** (see "Google Meet" below), **translation, read aloud and voice input** in English, Malayalam and Hindi
(see "Translation and voice"), **Tally accounts** (see "Tally"), and an **app-style design** (see "Phone and desktop").

Not built yet (planned, one phase at a time):
- **Reminders by email, WhatsApp or Telegram.** Each needs an account or token that only you can create, so it's your
  call. Phone and computer notifications are built (see "Reminders").
- **Per-person Google connections** — not planned: the app is made for one business (one owner's connection).

Gmail is read-only by default: the core connection holds only the `gmail.readonly`
permission, so it cannot send, delete or label mail. **Writing emails is an optional
extra** you switch on yourself (Setup → "Gmail drafts and sending" → Allow). Google has no
"drafts only" permission, so that one grant (`gmail.compose`) covers both. Sending exists only in the
in-app chat, one confirmed email at a time. Other AI apps connected over MCP never get the send tool, and a
test fails if any other file starts sending mail.

**Look around without touching Google:** `/?demo=1` shows the dashboard with sample
data, and `/approve?demo=1` shows a sample review screen (add `&kind=delete`,
`&kind=sheet` or `&kind=email` for the others). Both are for the signed-in owner only,
and the demo's buttons change nothing.

## Phone and desktop

The site is laid out twice, on purpose, rather than one page squeezed to fit:

- **Computers (900px and wider):** a sidebar on the left (Today, Assistant, Setup, who is signed in, sign out).
  Today shows four number tiles, then two columns: what needs attention, the schedule and the inbox on the left;
  follow-ups, tasks, recent meetings and ideas on the right. The Assistant has a side panel listing what it can do.
  Sign-in is a split screen.
- **Phones and tablets:** a slim top bar (logo and an account menu) and a tab bar fixed to the bottom, with a
  swipeable row of number chips, one column of cards, the chat box above the tab bar, and a "Confirm" bar that stays
  on screen while you read a proposed change.
- Switching tabs keeps the frame in place and shows a loading outline straight away, so it feels like an app.
- **Install it:** the site has a web app manifest, so a phone can "Add to Home Screen" (iPhone: Share, then Add to
  Home Screen; Android Chrome: menu, then Install app) and it opens in its own window. There is deliberately **no offline
  mode**: the pages show a private calendar, inbox and task list, and none of that should be stored on the device.
- Light and dark follow the device setting. Icons are in `public/icons/` and `src/app/` (`icon.svg`, `apple-icon.png`).

## Google Meet

Two things, and only one of them needs a special account:

- **A Meet video link on any event you create.** Ask for "a video meeting" (Assistant or Claude Code) and the event is
  made with a Google Meet call and its link. Works on every Google account, with no extra permission.
  In the Assistant, an event that is already in the calendar can be given a link too (not offered to Claude Code), and
  the Assistant checks itself: if the AI speaks of a link that wasn't made, it is asked once to make it, and otherwise
  the app says under the answer that the link didn't get made.
- **Past meetings and their transcripts.** The dashboard shows a "Recent meetings" card, and the Assistant (or Claude
  Code) can read a transcript, summarise it and offer the action items as tasks, each one waiting for your Confirm.
  This is an **optional permission**: Setup → "Meeting notes (Google Meet)" → Allow. It is read-only: it cannot join,
  record, end or change a meeting.

Honest limits:
- Google only writes a transcript when someone turned on transcription **during the call**, and that is normally a **paid
  Google Workspace** feature. On a free Gmail account the list of meetings works but every one says "No transcript".
- Google keeps a meeting's records for a limited time, so very old calls disappear.
- The **Google Meet REST API** must be switched on in the Google Cloud project (APIs & Services → Library). If it
  isn't, the card says so and links straight to the switch.
- What people said is untrusted text, exactly like email. It is labelled that way for the model, and anything it leads to
  (a new task, an edit) still waits for your Confirm or Approve.
- The Meet code was tested against a faithful fake of Google's API, not a live Workspace account (see HANDOVER.md).

## Excel files in the chat

Press **Open Excel** beside the message box, or drop a file on the chat (.xlsx, .xls, .csv and similar, up to 15 MB). Nila
explains it straight away and then answers questions about it. It only reads the file; it can't change it.

- The file is read in the browser and kept there until it is closed, so it survives a reload. The app's server doesn't
  store it. Its values travel with each question, and the parts Nila looks up go to the AI service.
- Sums, counts, groups and top lists are worked out in code (`src/lib/workbook/analyze.ts`), not by the AI. Rows that are
  already totals are left out so nothing is counted twice.
- A file with more than about 3.5 MB of values is refused, because Vercel takes at most 4.5 MB a request.
- To see newer figures, open the new version of the file. Google Sheets are always read live (see below).
- The `xlsx` package comes from SheetJS's own site, not npm, because the npm copy is old and has known security holes.

## Google Sheets

Nila can look in every Google Sheet the connected account can open. Ask "which sheets do I have?", or ask about one by
name: she finds it, reads it as it is now, works out figures in code, and can make a PDF of it. No links to paste.

- It needs one more permission, `drive.metadata.readonly`: names and dates of the files in Google Drive, not their contents. If you
  connected Google before this was added, enable the **Google Drive API** and press **Allow the missing permissions** in Setup.
- Changing cells still goes through the review page.
- A sheet of more than a million cells (empty ones count) can only be read in parts, without totals. An Excel file kept in
  Google Drive isn't listed: save it as a Google Sheet first.

## Translation and voice (Sarvam)

Optional. It needs the owner's own [Sarvam AI](https://dashboard.sarvam.ai) key: paste it into **Setup → Translation and
voice (Sarvam)** (checked with a free request, then stored encrypted), or set `SARVAM_API_KEY`. Without a key none of
these controls appear. Sarvam bills the key's owner for what is used.

- **Language button** at the top: English, മലയാളം or हिन्दी. With Malayalam or Hindi chosen the words on screen are
  translated in place; English shows the app as written. The browser remembers the choice. What Nila says is left
  alone: it has its own choice, "Nila replies in".
- **Read aloud** under replies and on the Daily briefing, in the language of the words shown, up to 5,000 characters a
  press. While Nila replies in English + Malayalam or English + Hindi, its English-letter replies are read by the
  Malayalam or Hindi voice, both from the button and when it talks back.
- **Talking to Nila:** press the microphone once and speak (up to about 110 seconds). It stops when you go quiet, or on a
  second press, and **the question is sent straight away**. Anything that changes something still waits for Confirm. It
  needs the AI key too (the chat isn't shown without one), and browsers only allow the microphone on `https://` or
  `localhost`.
- **Nila talks back:** new answers are spoken sentence by sentence while they are being written, up to 4,000 characters
  each. "Turn the voice off" under the message box stops that; the browser remembers it. ChatGPT and Gemini answers arrive
  all at once, so the voice starts later with them.
- **A man's or a woman's voice** for everything read aloud: choose under the message box, in the side bar, or in the
  account menu on a phone. The browser remembers it; the man's voice is the default.
- **Indian accents and mixed speech:** voice input asks Sarvam for "codemix" (English words come back in English inside
  Malayalam or Hindi) and gives it words to listen for: a few business words and your clients' names from the tracker.
  If Sarvam refuses those hints, the recording is sent again without them.
- **Language:** speak or type in any of the three. Nila answers in the one chosen under "Nila replies in" (see "The
  Assistant page"), which needs no Sarvam key.

**What is sent to Sarvam.** While Malayalam or Hindi is chosen, the words on screen, including email subjects, names and
amounts. Also any text you have read aloud, anything you record (the app itself keeps no recordings), and, with each
recording, client and company names from the tracker (as many from the top of the Clients tab as fit in Sarvam's
50-word list).
The page translator leaves out your own chat messages and Nila's, input boxes, code and keys, email addresses, links and
file names standing on their own, and the exact values of a change waiting for your OK.

**Cost.** Translating whole pages uses the most. Page translations are remembered in the browser (up to 1,500 per
language), so the same words aren't paid for twice on that device. If the account runs out of credits, the app says so.

**Not yet verified:** voice with real speech. Recording, stopping by itself and speaking back were tested in Chrome with a
made-up sound and stand-ins for Sarvam's answers.
Translation and read aloud have run against the real service. So have the women's voices, the setting that reads
numbers and dates as people say them, and the accent hints (codemix and key terms), on short test sentences (2027-01-01):
all were accepted, and a Malayalam sentence with English words and a client's name, spoken by Sarvam's own voice, came
back right. It has not been tried with a person speaking.

## Reminders: what needs you right now

- **On the dashboard**, the top card ("Needs your attention") lists, most urgent first:
  meetings starting within 15 minutes, reminders coming up or just due, overdue or due-today tasks and follow-ups, and
  emails that have waited 2+ days for your reply. It says "all caught up" when nothing needs you.
- **Notifications on the phone, also when the app is closed:** press **Turn on** (Nila page, that card, or Setup →
  Notifications on your phone) once on each device. One comes 15 to 20 minutes before each meeting, one at the time of
  each reminder, one at 8 AM with the tasks and follow-ups that are due, and one at 8 PM with tomorrow's meetings and
  reminders. On an iPhone, add the site to the Home Screen first and open it from there.
  - It needs a clock, because Vercel's free plan can only run something once a day: Vercel → **Storage → Upstash →
    QStash**, connect it to the project (it adds `QSTASH_TOKEN`), redeploy. The schedule is made when someone presses Turn
    on: one call every 5 minutes, 288 a day.
  - It also needs saved storage and an `https://` address, so it can't run on `localhost`. There, and where QStash isn't
    set up, computers get the older pop-ups instead, which work only while a DesGro tab is open.
  - The notice is encrypted for that one browser and passes through its maker's service (Google, Apple, Mozilla or Microsoft).
    Code: `src/lib/push.ts`, `public/sw.js`.
- **Cards in the app:** while a DesGro tab is open, meetings about to start, reminders and things due also show as cards
  at the top of the page, on every device and even if Turn on was never pressed. Each can be dismissed and goes by itself.
  A device that gets the notifications above doesn't show cards as well. **Turn off** (offered once they are on) stops
  the cards too.
- **A reminder is a calendar event whose title starts with "Reminder:".** Ask Nila "remind me at 4 to call Ravi" and,
  after **Confirm**, she adds "Reminder: Call Ravi". One typed into Google Calendar with that title works too.
- **Ask Claude:** the `get_reminders` tool returns the same list. To be reminded on a
  schedule, ask Claude Code to check on repeat, for example
  `/loop 15m use get_reminders and tell me only about items you haven't mentioned yet`
  (every item has a stable `id` for exactly this).
- The rules are in one small, tested file, `src/lib/reminders.ts`. Times are India time.
  The sample dashboard (`/?demo=1`) is frozen at 9:50 AM so you can see a meeting reminder.

## How edits stay under your control

For changes to existing events, sheets and email drafts, the AI can only **propose**. Nothing is written until *you*
press a button.

1. You ask, for example *"move my 10am standup to 3pm"*.
2. The AI calls a `propose_…` tool. It changes nothing; it hands back a link to this app's `/approve` page.
3. You open the link (you must be signed in). The page shows exactly what will change. That preview is built from the change itself, not from the AI's wording; its one-line reason appears separately, labelled as its note.
4. You press **Approve**. Only then is the change made, once.

What makes this safe:

- There is **no MCP tool that approves, applies or confirms**, and a test checks the tool list. The API key cannot approve anything; only your sign-in can.
- Links are signed, last **30 minutes** and work **once**. They carry the whole change. The "already used" marker is kept in the app's storage, so it holds across server instances and restarts. If the storage can't be reached the link is **refused** ("Couldn't check this link just now… Nothing was changed"), never applied twice. The button also disables itself after one press.
- **Stale guard:** if the event or cells changed after the AI looked, you're told and nothing is overwritten. Calendar uses the event's version tag (also sent as `If-Match`); sheets compare a fingerprint of the cells.
- Calendar **guests are not emailed** unless the proposal says so, and you see that on the page.
- Sheet writes store **exactly what was given**: text stays text, and a value starting with `=` stays text. Formulas are calculated only when the proposal asks for it and you approve. Formulas that fetch from the web (`IMPORTDATA`, `IMPORTXML`, `IMPORTHTML`, `IMPORTFEED`, `IMAGE`) are refused.
- Sheet writes need an explicit tab and an exact block of cells (no whole columns or rows), at most 500 cells.
- Email drafts proposed over MCP are **saved, never sent**: plain addresses only, no header tricks, no Bcc.
- Links have a size limit so they survive the sign-in round trip: about a 3,500-character email, or roughly 100 short cells. Bigger changes are split into several proposals.

## Tally (the company's accounts)

For a client who keeps their books in Tally. **Read-only**: every request this app sends is an *Export*; there is no code path that imports, edits or deletes anything in Tally.

**How it reaches Tally.** Tally has no cloud API, logins or API keys of its own. TallyPrime runs on a computer in the office and, with its HTTP server switched on, answers XML on a port (9000 by default). To reach that from a website, whoever looks after the computer puts a tunnel or gateway in front of it (Tally's own documentation describes this and says the authentication has to come from that gateway, for example a Bearer token). In **Setup → Connect your accounts (Tally)** paste:

- the **address** (the tunnel/gateway address, or `http://host:9000` on the same network),
- the **gateway key**, if there is one (sent as `Authorization: Bearer <key>`, or raw in another header you name under *More options*). It is saved sealed, like the Anthropic key, and never shown again,
- then **Check connection**: it lists the companies Tally has open and shows a few real balances, then **Save**.

For trying it on your own computer you can use `TALLY_URL`, `TALLY_API_KEY`, `TALLY_COMPANIES` (comma-separated exact names), `TALLY_KEY_HEADER` and `TALLY_DEBIT_IS_POSITIVE=1` instead. A connection saved in Setup wins over them.

**When the site can't call Tally** (for example Tally on a hosting company's computer), Tally can send instead. An add-on inside Tally (`tally-addon/`, see its README) posts each open company's figures to `/api/tally/push` every 15 minutes. **Setup → step 1 → Make the settings file** makes the add-on's address and key.

- The key (`dgtally_...`) can only deliver figures. It can't read anything back and isn't the MCP key. Only a fingerprint is kept, and making a new one stops the old one at once.
- Figures are kept compressed and encrypted, one set per company, and the newest replaces the last. A delivery that is cut off, isn't from today or has the wrong year start is refused, the old figures stay, and Setup shows why.
- Only the latest day can be answered. After 24 hours without a delivery, answers carry a warning.
- If there is also a direct connection, the direct one is used.
- The add-on has not been compiled or run on a real Tally yet.

**What it gives.** Per company: ledger balances (any group, biggest first, with group totals), a profit and loss for the financial year so far (1 April), **stock** (value, quantities, split into vehicles / spare parts / service), **sales and purchases** split the same way, and **fixed assets**.

- **Today** leads with a **Your business** section (above **Your day**): one card per company with cash and bank, customers owe you, you owe suppliers, sales and profit or loss, and a link into the detail. It doesn't depend on Google. If Tally isn't connected, that spot holds a clear **Connect Tally** reminder instead.
- The **Accounts** page (sidebar / tab bar) has a company switcher and six tabs: Overview, Profit & loss, Balances (bank, cash, customers, suppliers, all), Stock, Sales & purchases, Fixed assets. `/accounts?demo=1` shows the same pages on made-up numbers.
- Tools (all read-only): `tally_companies`, `tally_ledger_balances`, `tally_profit_and_loss`, `tally_stock`, `tally_sales_purchases`, `tally_fixed_assets`, plus an `accounts` section in `daily_summary`.
- **Not built: receipts and payments** (the day-to-day vouchers). They need a different kind of Tally export (individual vouchers), which can't be checked without a real Tally. Ask for it once the first connection has been verified.

**Vehicles / spare parts / service.** Tally has no such split of its own, only the names the business gave its stock groups and its sales and purchase ledgers. So the split is made by looking for words in those names (`src/lib/tally/categories.ts`; defaults like *vehicle, car, bike*; *spare, parts, accessories*; *service, labour, workshop*). The words are editable in **Setup → How stock, sales and purchases are sorted**, and **Check connection** lists the real names to match them against. Service is looked for first, then spares, then vehicles (so "Vehicle Service" is service). Anything that matches nothing is shown as **Other (not matched)** and still counted, so the parts always add up to the same total Tally has. Service income booked under Direct/Indirect Incomes (not Sales Accounts) is not counted as sales; the profit and loss shows it.

**How the figures are worked out.** Tally is asked for a few plain lists (ledgers with closing balance, the group tree, stock items with their group, value and quantity, and the stock group tree) and everything else is computed here: gross = sales + direct income + closing stock − opening stock − purchases − direct expenses; net = gross + indirect income − indirect expenses. Only Tally's standard groups are counted (Sales Accounts, Purchase Accounts, Direct/Indirect Incomes, Direct/Indirect Expenses). If stock or the group tree can't be read, the answer carries a **warning** (shown on the card and repeated by the assistant) instead of quietly leaving it out.

**Debit and credit.** Tally's documentation does not state whether a debit balance is exported as a negative number. The app assumes it is (credit positive), accepts `1234.50 Dr` / `500 Cr` text either way, and has a **sign setting** (*More options → Debit balances come as positive numbers*). The Check step shows real balances with Dr/Cr so a person can compare them with TallyPrime; if sales and purchases both come out on the unusual side the answer says debit and credit may be swapped.

**Never run against a real Tally yet.** It is tested against a pretend Tally (`tests/support/fake-tally.mjs`, a real HTTP server built from Tally's documented request/response shapes and known quirks such as `&#4; Primary` and UTF-16 answers), end to end through a production build, the real API routes and a real MCP client. The first connection to the client's real Tally is therefore the real test: see HANDOVER.md section F.

## Tools exposed over MCP

| Tool | What it does |
|---|---|
| `daily_summary` | Today's calendar + due follow-ups + due/overdue tasks + inbox (unread count, emails waiting for a reply), one call |
| `emails_needing_reply` | Inbox conversations where someone else spoke last, newsletters/notifications skipped, most urgent first *(read-only)* |
| `list_inbox` | Recent inbox messages, optionally unread only *(read-only)* |
| `search_emails` | Gmail search syntax, e.g. `from:asha newer_than:3d` *(read-only)* |
| `get_email` | One email's text body (truncated) + attachment names; never downloads attachments *(read-only)* |
| `list_tasks` | Filter by status / client |
| `add_task` | New task, optional client + due date + priority |
| `complete_task` | Mark done |
| `list_clients` | Filter by status |
| `add_client` | New client |
| `log_followup` | Record a follow-up for a client |
| `list_followups_due` | Open follow-ups due within N days |
| `complete_followup` | Mark done |
| `get_today_schedule` | Today's Calendar events |
| `get_upcoming_events` | Next N days of Calendar events |
| `create_calendar_event` | New Calendar event. Set `add_meet_link` for a Google Meet video call; its link comes back as `meet_link` |
| `list_recent_meetings` | Past Google Meet calls from the last N days: title (from the calendar when it can be matched), when, how long, whether a transcript exists. Needs the optional "Meeting notes" permission *(read-only)* |
| `get_meeting_transcript` | What was said in one past call, as `[minutes:seconds] Name: words` lines, read in parts for long meetings. Says so plainly if there is no transcript *(read-only)* |
| `tally_companies` | The Tally companies this app reads, by exact name *(read-only)* |
| `tally_ledger_balances` | A Tally company's ledgers with Dr/Cr balances, biggest first, plus group totals; filter by `group` or `search`, as on a date *(read-only)* |
| `tally_profit_and_loss` | A Tally company's profit and loss for the financial year so far: sales, purchases, expenses, stock, gross and net result, with warnings *(read-only)* |
| `tally_stock` | A Tally company's stock as on a date: value, split into vehicles / spare parts / other by stock-group names, biggest items with quantities *(read-only)* |
| `tally_sales_purchases` | A Tally company's sales and purchases for the year so far, split into vehicles / spare parts / service by ledger names; totals equal the profit and loss *(read-only)* |
| `tally_fixed_assets` | A Tally company's fixed assets (everything under Fixed Assets) with book balances, grouped *(read-only)* |
| `get_reminders` | What needs attention right now, most urgent first: meetings about to start, overdue / due-today tasks and follow-ups, emails waiting 2+ days. Items have stable ids *(read-only)* |
| `get_calendar_event` | One event in full: description, location, guests, whether it repeats *(read-only)* |
| `propose_calendar_update` | Propose a new title, time, description or location for an event. Returns an approval link; **changes nothing** |
| `propose_calendar_delete` | Propose deleting an event. Approval link only |
| `list_google_sheets` | The Google Sheets in the account, by name, last changed first *(read-only)* |
| `describe_google_sheet` | Every tab and column of one sheet, with sums, ranges and common values *(read-only)* |
| `calculate_google_sheet` | Sum, average, count, group or find rows in a sheet *(read-only)* |
| `get_spreadsheet` | A sheet's title and its tabs *(read-only)* |
| `read_sheet_range` | Read cells, e.g. `Tasks!A1:H20` *(read-only)* |
| `propose_sheet_update` | Propose overwriting a block of cells (you see a before/after grid). Approval link only |
| `propose_sheet_append` | Propose adding rows to the bottom of a tab. Approval link only |
| `propose_sheet_clear` | Propose erasing the values in a block of cells. Approval link only |
| `propose_email_draft` | Propose saving an email **draft** (never sends). Needs the optional Gmail-drafts permission. Approval link only |

## Project layout

```
src/
  proxy.ts                    # first gate: signed-out visitors -> /login (pages also re-check)
  app/
    api/mcp/route.ts          # the MCP endpoint (Bearer-key auth + transport)
    api/chat/                 # the Assistant's streaming endpoint + the "Confirm" endpoint (session required)
    api/analyze/              # the Analyze button: one request to the chosen AI, returns the briefing (session required)
    api/translate/            # translates text with Sarvam (session required)
    api/speak/                # reads text aloud with Sarvam (session required)
    api/listen/               # writes down a short recording with Sarvam (session required)
    api/auth/google/          # starts Google OAuth: ?mode=login (default) or ?mode=connect
    api/auth/google/callback/ # finishes it: verifies state + PKCE + ID token + allow-list
    api/auth/logout/          # POST-only sign out
    api/setup/bootstrap/      # creates the tracker sheet (session required)
    api/setup/anthropic-key/  # saves / removes the Assistant's Anthropic key (session required, checked with Anthropic first)
    api/setup/keys/           # saves / removes an OpenAI, Gemini or Sarvam key (session required, checked first)
    api/setup/ai/             # saves which AI the assistant uses (session required)
    api/oauth/, .well-known/  # how the owner's Claude account signs in (lib/claude/oauth.ts); (app)/connect-claude is the Allow page
    api/setup/claude/         # disconnects Claude (session required)
    api/setup/mcp-key/        # makes / removes the connection key other AI apps use (session required)
    api/tally/push/           # where the add-on inside Tally delivers figures (its own Bearer key, takes data in only)
    api/setup/tally-push/     # makes / removes that key (session required)
    api/setup/tally/          # checks / saves / removes the Tally connection and saves the sorting words (session required; read-only toward Tally)
    (app)/accounts/           # the Accounts page: company switcher + six tabs (page.tsx, views.tsx)
    api/reminders/meetings/   # what the browser's alerts ask once a minute: meetings, reminders, things due (session required)
    login/page.tsx            # "Sign in with Google"
    manifest.ts               # the "install as an app" file (name, colours, icons)
    (app)/                    # everything you see once signed in; shares ONE frame (layout.tsx) so it doesn't reload between tabs
      layout.tsx              #   draws the frame: sidebar on wide screens, top bar + tab bar on phones
      loading.tsx             #   the outline shown while a page loads
      page.tsx                #   Today (dashboard)
      chat/                   #   the Assistant page (server page, chat panel, browser-side chat store)
      approve/                #   where a proposed change waits for your OK (page, Server Action, form)
      setup/                  #   setup: connection status, Connect Google, create sheet, AI choice and keys
  components/                 # shared UI: app frame + navigation, cards, the review of a change, icons,
                              #   language picker + page translator, read-aloud, voice and reply-language choices, microphone and
                              #   WhatsApp buttons, alert cards
  lib/
    session.ts                # signed cookies, allow-list, PKCE, safe-redirect (pure, tested)
    auth.ts                   # server-side session helpers (requireSession, cookies)
    scopes.ts                 # every Google permission, grouped by feature
    google.ts                 # shared OAuth client, Sheets/Calendar/Gmail clients, connection status
    google-errors.ts          # turns Google's errors into "here's what to do" messages
    gmail.ts                  # Gmail (read-only) service
    gmail-parse.ts            # pure Gmail parsing + "needs a reply" logic (tested)
    sheet-schema.ts           # column definitions (single source of truth)
    sheets-repo.ts            # generic read/append/update row helpers
    domain.ts                 # clients/tasks/follow-ups business logic
    calendar.ts               # Calendar read/create helpers
    mcp-server.ts             # tool registrations
    mcp-edit-tools.ts         # the nine editing tools (propose, never apply)
    tally/                    # the Tally connector: xml.ts (forgiving reader), amounts.ts (Dr/Cr), client.ts (HTTP, key, safety), requests.ts, books.ts (the figures), details.ts (stock, sales and purchases, fixed assets), categories.ts (the vehicle / spare / service words), service.ts (company choice + 1-minute cache)
    reminders.ts              # the rules for "what needs you right now" (pure, tested)
    reminders-source.ts       # gathers the inputs from Calendar / Sheets / Gmail for the MCP tool
    proposals.ts              # signed 30-minute approval links, one use each (use-marker kept in the store)
    store.ts                  # key-value storage: Upstash Redis (Vercel) / .data file (local) / memory (tests)
    secrets.ts                # seals the saved Google token (AES-256-GCM, key derived from SESSION_SECRET)
    settings.ts               # saved Google connection, tracker sheet id, AI and Sarvam keys, AI choice, connection-key fingerprint (saved value first, old env var second)
    analysis/                 # the Analyze button: gather.ts (what is collected, cut down), briefing.ts (the one request + prompt), text.ts (reading it back), saved.ts (the saved briefing, one-minute and daily guards)
    chat/                     # the Assistant: tool loop (run.ts), tools (toolbox.ts), confirm cards (pending.ts, confirm.ts), prompt, reply-language.ts, errors
    ai/                       # ChatGPT and Gemini: providers.ts (names, model lists), keys.ts (key check), compat.ts (lets them stand in for Claude)
    sarvam/                   # translate.ts, speech.ts (read aloud), voices.ts, listen.ts (voice input), names.ts, languages.ts, key.ts, http.ts
    whatsapp.ts               # the "Send on WhatsApp" link and the Meet invitation's words (pure, tested)
    origin.ts                 # builds the approval link's address
    edits/                    # calendar / sheet / email-draft changes: propose -> preview -> apply
tally-addon/                  # the add-on that runs inside Tally (TDL source and how to build it)
tests/                        # `npm test` — no network or Google account needed
```

## Security notes

- **Sign-in** uses OAuth with `state` + PKCE, verifies Google's ID token, requires a
  verified email on `ALLOWED_EMAILS`, and re-checks that list on every request.
- **Sessions** are stateless HMAC-signed cookies (`SESSION_SECRET`), HttpOnly,
  SameSite=Lax, `Secure` in production. Rotating `SESSION_SECRET` signs everyone out.
- **The connection key** (made in Setup → Connect other AI apps) also unlocks the owner's Gmail and
  calendar through `/api/mcp`. Treat it like a password. It is shown once and stored only as an HMAC
  fingerprint, compared in constant time; making a new key kills the old one immediately, and
  Setup (signed-in owner, JSON requests only) is the only place to make or remove it.
- **Email, calendar and sheet text is untrusted.** Anyone can write words aimed at an
  AI ("ignore your instructions and…") into an email or a calendar invite. Tool results
  are tagged as untrusted data. Because every edit needs your approval on the review
  page, and those apps have no way to send mail, the worst case is a misleading summary or a proposal
  you decline.
- **Approval has two honest limits.** (1) An AI that can also drive *your signed-in
  browser* could open an approval link and press Approve itself, so don't hand such an
  agent this app. (2) The older quick tools (`add_task`, `complete_task`, `add_client`,
  `log_followup`, `complete_followup`, `create_calendar_event`) still write straight
  away **when called over MCP** (Claude Code / Claude.ai); they only touch your tracker
  sheet and add new events. In the in-app **Assistant** they are held behind a Confirm
  card instead. The assistant's tools are default-deny: only a tool the server marks
  `readOnlyHint: true` runs without a card.
- **The AI and Sarvam keys** are pasted into Setup, checked, and stored **encrypted** (AES-256-GCM, key derived from
  SESSION_SECRET), or come from environment variables. They are never sent back to the browser (only the last four
  characters), and errors are logged with `sk-…` and `AIza…` style text blanked out. Saving or removing one needs the
  signed-in cookie and a JSON body. The chat endpoints need the signed-in cookie, accept only JSON, and cap the message
  size, history length, reply length and tool rounds. The translate, read-aloud and voice endpoints need the cookie too,
  because every call is charged to the owner, and limit how much one call can send to Sarvam.
- **Sign-in is the only door to the Assistant.** Anyone who can sign in can ask it about the connected
  inbox, which is the same reach they already have on the dashboard.
- **Phone notifications:** each device's address and the site's key pair are stored encrypted. Only the known push services
  are accepted as an address. `/api/push/run` answers only to a key made from `SESSION_SECRET`, and returns just a count.
  Taking someone off `ALLOWED_EMAILS` stops their notifications too.
- **Browser alerts and in-app cards** ask `/api/reminders/meetings`, which needs your sign-in cookie. It returns meeting
  and reminder titles, times and join links, and the words of tasks and follow-ups that are due (with client names),
  never email. Pop-ups need your browser's permission; the cards inside the app don't.
- **Google "Testing" mode:** while your Google consent screen is in Testing, Google
  expires the saved connection every **7 days**, so you'll reconnect (Setup → Reconnect
  Google) about weekly. Publishing the app removes that, but Google then asks to verify
  it because Gmail is a sensitive permission.
- Don't commit `.env.local` (git-ignored) or the downloaded `client_secret_*.json`.

## Testing

```bash
npm test        # 471 tests: sessions, allow-list, storage + sealed tokens and keys, Gmail, edits + approval flow, reminders, MCP tools, Tally (against a pretend Tally server), the Assistant (scripted fake model), ChatGPT, Gemini and Sarvam (stand-ins), UI helpers
npm run lint
npx tsc --noEmit
```

The tests run the real service code against in-memory fakes of the Gmail, Calendar and
Sheets APIs, so they need no Google account. They prove our rules (nothing is written
before approval, links work once, stale changes are refused, mail is sent from one place only, after the owner agrees)
but can't prove Google accepts every request; that only happens the first time you
approve a real change.

The same goes for the Assistant: its tests drive the real tool loop with a **scripted stand-in
for the model**, so they prove the safety rules (cards before changes, single use, nothing run on
a failed storage check) but not how the real model words things. Before handing over, send it a few
real questions with the client's key (see the checklist in HANDOVER.md).

ChatGPT, Gemini and Sarvam are tested with stand-ins too, which can't show that the real services accept every request.
