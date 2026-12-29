// A small in-memory imitation of the parts of the Gmail API this app uses.
// It records every call, tracks how many requests were in flight at once, and returns
// 404s for ids it doesn't know, like the real API does for a message deleted mid-request.

export const ME = "me@example.com";
export const NOW = Date.now();
export const DAY = 24 * 60 * 60 * 1000;

const hdrs = (o) => Object.entries(o).map(([name, value]) => ({ name, value }));

/** A Gmail message in "metadata" format. */
export function msg({
  id,
  threadId = "t-" + id,
  labels = ["INBOX"],
  from,
  to = ME,
  subject = "Hello",
  snippet = "",
  daysAgo = 1,
  extra = {},
}) {
  return {
    id,
    threadId,
    labelIds: labels,
    snippet,
    internalDate: String(NOW - daysAgo * DAY),
    payload: { headers: hdrs({ From: from, To: to, Subject: subject, ...extra }) },
  };
}

export const thread = (id, ...messages) => ({ id, messages });

const notFound = () => Object.assign(new Error("Requested entity was not found."), { code: 404, response: { status: 404 } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function makeFakeGmail({
  profile = ME,
  counts = { threadsUnread: 3, messagesUnread: 5, threadsTotal: 40 },
  messageIds = [],
  messages = {},
  threadIds = [],
  threads = {},
  fail = null, // (callName) => Error | undefined  — makes a specific call throw
} = {}) {
  const calls = [];
  let inFlight = 0;
  let maxInFlight = 0;

  const call = async (name, args, work) => {
    calls.push({ name, args });
    const err = fail?.(name);
    if (err) throw err;
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      await sleep(4);
      return await work();
    } finally {
      inFlight--;
    }
  };

  return {
    calls,
    callsTo: (name) => calls.filter((c) => c.name === name),
    get maxInFlight() {
      return maxInFlight;
    },
    users: {
      getProfile: (a) => call("getProfile", a, () => ({ data: { emailAddress: profile } })),
      labels: { get: (a) => call("labels.get", a, () => ({ data: counts })) },
      messages: {
        list: (a) => call("messages.list", a, () => ({ data: { messages: messageIds.map((id) => ({ id })) } })),
        get: (a) =>
          call("messages.get", a, () => {
            if (!messages[a.id]) throw notFound();
            return { data: messages[a.id] };
          }),
        send: (a) => call("messages.send", a, () => ({ data: { id: "sent-1", threadId: a.requestBody?.threadId } })),
      },
      // Only what the app is allowed to use. There is no `drafts.send`, so code that tried it would crash a test.
      drafts: {
        create: (a) => call("drafts.create", a, () => ({ data: { id: "draft-1", message: { id: "dm-1", threadId: a.requestBody?.message?.threadId } } })),
      },
      threads: {
        list: (a) => call("threads.list", a, () => ({ data: { threads: threadIds.map((id) => ({ id })) } })),
        get: (a) =>
          call("threads.get", a, () => {
            if (!threads[a.id]) throw notFound();
            return { data: threads[a.id] };
          }),
      },
    },
  };
}

/** Mimics a googleapis (gaxios) HTTP error. */
export const googleError = (status, data, message) =>
  Object.assign(new Error(message), { code: status, response: { status, data } });
