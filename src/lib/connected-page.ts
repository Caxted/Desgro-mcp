/**
 * The "Google connected" page, shown right after Google's screen ONLY on a server that has nowhere to save the
 * connection itself (no storage set up). Normally the callback saves it and goes straight back to Setup, and
 * this page is never seen. It is plain HTML (not a React page) because it is returned straight from the OAuth
 * callback, so it carries its own small stylesheet. It exists to hand over the one value that has to be saved by hand.
 */
import { escapeHtml } from "@/lib/session";
import { groupStatus, missingCore } from "@/lib/scopes";

const CSS = `
:root{color-scheme:light dark;--bg:#f6f5f2;--surface:#fff;--surface-2:#f1f0ec;--line:#e6e4de;--text:#16181c;--muted:#666b73;--brand:#e8001d;--ink:#0b0b0c;--ink-text:#fff;--ok:#16703f;--ok-bg:#e5f4ea;--warn:#8f5200;--warn-bg:#fdf0d5;--bad:#b3261e}
@media (prefers-color-scheme:dark){:root{--bg:#0b0b0c;--surface:#141416;--surface-2:#1c1c1f;--line:#26262a;--text:#f2f2f4;--muted:#9b9ba4;--brand:#ff4258;--ink:#f4f4f6;--ink-text:#0b0b0c;--ok:#62d08f;--ok-bg:#10281a;--warn:#f0bd5c;--warn-bg:#2a2010;--bad:#ff8f86}}
*{box-sizing:border-box;margin:0;padding:0}
body{background:var(--bg);color:var(--text);font:15px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;padding:28px 16px 56px;-webkit-font-smoothing:antialiased}
.wrap{max-width:640px;margin:0 auto}
.brand{display:flex;align-items:center;gap:10px;font-size:17px;font-weight:700;letter-spacing:-.02em;margin-bottom:18px}
.brand span.sub{font-weight:500;color:var(--muted)}
.dot{width:12px;height:12px;border-radius:50%;background:var(--brand);box-shadow:0 0 0 4px color-mix(in srgb,var(--brand) 18%,transparent)}
.card{background:var(--surface);border:1px solid var(--line);border-radius:18px;padding:26px}
h1{display:flex;align-items:center;gap:12px;font-size:26px;letter-spacing:-.02em;line-height:1.2}
.tick{flex:none;display:grid;place-items:center;width:32px;height:32px;border-radius:50%;background:var(--ok-bg);color:var(--ok);font-size:18px}
h2{margin-top:26px;font-size:13px;font-weight:650;letter-spacing:.04em;text-transform:uppercase;color:var(--muted)}
p{margin-top:10px;color:var(--muted)}
code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.92em;background:var(--surface-2);padding:1px 6px;border-radius:6px;color:var(--text)}
.perms{list-style:none;margin-top:18px}
.perms li{display:flex;gap:12px;padding:10px 0;border-top:1px solid var(--line)}
.perms .mark{flex:none;width:22px;height:22px;border-radius:50%;display:grid;place-items:center;font-size:13px;background:var(--ok-bg);color:var(--ok)}
.perms .mark.no{background:var(--warn-bg);color:var(--warn)}
.perms b{display:block;font-weight:600}
.perms span.what{color:var(--muted);font-size:13px}
.warn{margin-top:16px;padding:14px 16px;border-radius:12px;background:var(--warn-bg);color:var(--text)}
.warn a{color:inherit;text-decoration:underline;text-underline-offset:3px}
.token{margin-top:12px;padding:12px 14px;border:1px solid var(--line);border-radius:12px;background:var(--surface-2);font:13px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;word-break:break-all;color:var(--text);user-select:all}
.actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.btn{display:inline-flex;align-items:center;justify-content:center;height:40px;padding:0 16px;border:1px solid transparent;border-radius:11px;background:var(--ink);color:var(--ink-text);font-family:inherit;font-size:14px;font-weight:600;cursor:pointer;text-decoration:none}
.btn.two{background:transparent;color:var(--text);border-color:var(--line)}
ol{margin:12px 0 0 22px;color:var(--muted)}
ol li{margin-top:6px;padding-left:4px}
.note{font-size:13px}
@media (max-width:560px){.card{padding:20px}h1{font-size:23px}}
`;

const SCRIPT = `
(function(){
  var b=document.getElementById('copy'),t=document.getElementById('token');
  if(!b||!t)return;
  b.addEventListener('click',function(){
    var v=t.textContent.trim();
    function done(ok){b.textContent=ok?'Copied':'Select the code and press Ctrl+C';setTimeout(function(){b.textContent='Copy code'},2400)}
    function legacy(){
      var a=document.createElement('textarea');a.value=v;a.style.position='fixed';a.style.opacity='0';
      document.body.appendChild(a);a.select();var ok=false;try{ok=document.execCommand('copy')}catch(e){}
      document.body.removeChild(a);done(ok)
    }
    if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(v).then(function(){done(true)},legacy)}else{legacy()}
  });
})();
`;

export function connectedPageHtml(refreshToken: string | null, grantedScope: string): string {
  const groups = groupStatus(grantedScope.split(/\s+/).filter(Boolean));
  const missing = missingCore(groups);
  // Optional features only appear here when they were actually allowed. Not asking for them is not a problem.
  const shown = groups.filter((g) => g.granted || !g.optional);

  const perms = shown
    .map(
      (g) =>
        `<li><span class="mark${g.granted ? "" : " no"}">${g.granted ? "&#10003;" : "!"}</span>` +
        `<div><b>${escapeHtml(g.label)}</b><span class="what">${escapeHtml(g.usedFor)}${g.granted ? "" : " (not allowed)"}</span></div></li>`
    )
    .join("");

  const body = refreshToken
    ? `<h1><span class="tick" aria-hidden="true">&#10003;</span>Google connected</h1>
       <p>This site has nowhere to save settings yet, so there is one last step, for whoever set up the site: add the code below to its settings.</p>
       <ul class="perms">${perms}</ul>
       ${
         missing.length
           ? `<div class="warn">Some permissions weren't ticked on Google's screen, so those features stay switched off.
              <a href="/api/auth/google?mode=connect">Try again</a> and leave every box ticked.</div>`
           : ""
       }
       <h2>Your code</h2>
       <div class="token" id="token">${escapeHtml(refreshToken)}</div>
       <div class="actions"><button class="btn" id="copy" type="button">Copy code</button></div>
       <ol>
         <li>Open the <code>.env.local</code> file in the project folder (or the site&rsquo;s settings page on your host).</li>
         <li>Find the line that starts with <code>GOOGLE_REFRESH_TOKEN=</code> and paste the code right after the <code>=</code>.</li>
         <li>Save the file. On this computer the app picks it up by itself. If the app is online, add the same value in your host's settings instead.</li>
       </ol>
       <p class="note">Keep this code private, like a password. It lets this app read your calendar, inbox and sheets.</p>
       <div class="actions"><a class="btn two" href="/setup">Back to setup</a></div>`
    : `<h1>Google didn't give a code</h1>
       <p>This can happen when the app was already connected. Remove it at
          <a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">Google Account &rarr; Security &rarr; Third-party access</a>,
          then try again.</p>
       <div class="actions"><a class="btn" href="/setup">Back to setup</a></div>`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Google connected</title><style>${CSS}</style></head>
<body><div class="wrap"><div class="brand"><span class="dot"></span><span>DesGro <span class="sub">Daily</span></span></div>
<div class="card">${body}</div></div><script>${SCRIPT}</script></body></html>`;
}
