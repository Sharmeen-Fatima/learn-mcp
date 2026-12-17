// The three pages a person sees while connecting Stockroom to Claude or ChatGPT:
//   /login           sign in, or create an account (first time)
//   /select-company  choose which company this connection works in
//   /consent         allow the AI app to read your sales data
// Better Auth sends the browser here with a signed query string (oauth_query). Each page sends that
// query back to Better Auth, which checks the signature and continues the OAuth flow.
// The pages hold no user data in their HTML; the script fills names in with textContent (never innerHTML).

const style = `
  body { font-family: system-ui, sans-serif; max-width: 26rem; margin: 3rem auto; padding: 0 1rem; color: #1f2328; }
  h1 { font-size: 1.4rem; } label { display: block; margin: .8rem 0 .2rem; }
  input { width: 100%; padding: .5rem; box-sizing: border-box; }
  button { margin-top: 1rem; padding: .6rem 1rem; cursor: pointer; }
  .error { color: #b42318; min-height: 1.2rem; } .muted { color: #57606a; font-size: .9rem; }
  li { margin: .4rem 0; list-style: none; } ul { padding: 0; }`;

const shared = `
  const oauthQuery = location.search.slice(1);
  const errorBox = document.getElementById("error");
  async function call(path, body) {
    const res = await fetch("/api/auth" + path, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ ...body, oauth_query: oauthQuery }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || data.error_description || "Something went wrong. Try again.");
    return data;
  }
  function follow(data) {
    if (data && data.url) location.assign(data.url);
    else errorBox.textContent = "Signed in, but the app did not send a next step. Close this window and connect again.";
  }`;

function page(title: string, body: string, script: string, nonce: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · Stockroom</title>
<style nonce="${nonce}">${style}</style></head><body>${body}
<p id="error" class="error" role="alert"></p>
<script nonce="${nonce}">${shared}${script}</script></body></html>`;
}

const loginBody = `<h1>Sign in to Stockroom</h1>
<p class="muted">An AI app wants to use your Stockroom sales data. Sign in, or create an account the first time.</p>
<form id="form">
  <div id="name-row" hidden><label for="name">Your name</label><input id="name" autocomplete="name"></div>
  <label for="email">Email</label><input id="email" type="email" autocomplete="email" required>
  <label for="password">Password (at least 10 characters)</label><input id="password" type="password" autocomplete="current-password" minlength="10" required>
  <button id="submit" type="submit">Sign in</button>
</form>
<p><a href="#" id="toggle">New here? Create an account</a></p>`;

const loginScript = `
  let signingUp = false;
  document.getElementById("toggle").addEventListener("click", (e) => {
    e.preventDefault(); signingUp = !signingUp;
    document.getElementById("name-row").hidden = !signingUp;
    document.getElementById("submit").textContent = signingUp ? "Create account" : "Sign in";
    document.getElementById("toggle").textContent = signingUp ? "Have an account? Sign in" : "New here? Create an account";
    document.getElementById("password").autocomplete = signingUp ? "new-password" : "current-password";
  });
  document.getElementById("form").addEventListener("submit", async (e) => {
    e.preventDefault(); errorBox.textContent = "";
    const email = document.getElementById("email").value.trim();
    const password = document.getElementById("password").value;
    try {
      const data = signingUp
        ? await call("/sign-up/email", { name: document.getElementById("name").value.trim() || email, email, password })
        : await call("/sign-in/email", { email, password });
      follow(data);
    } catch (err) { errorBox.textContent = err.message; }
  });`;

const companyBody = `<h1>Choose a company</h1>
<p class="muted">Sales data is kept per company. Choose the company this connection should use.</p>
<ul id="list"><li>Loading your companies…</li></ul>`;

const companyScript = `
  (async () => {
    const list = document.getElementById("list");
    try {
      const res = await fetch("/api/auth/organization/list", { credentials: "same-origin", headers: { accept: "application/json" } });
      const companies = await res.json();
      if (!res.ok || !Array.isArray(companies)) throw new Error("Could not load your companies. Sign in again.");
      list.textContent = "";
      if (companies.length === 0) { list.textContent = "You are not a member of any company yet."; return; }
      for (const company of companies) {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = company.name;
        button.addEventListener("click", async () => {
          errorBox.textContent = "";
          try {
            await call("/organization/set-active", { organizationId: company.id });
            follow(await call("/oauth2/continue", { postLogin: true }));
          } catch (err) { errorBox.textContent = err.message; }
        });
        item.append(button);
        list.append(item);
      }
    } catch (err) { list.textContent = ""; errorBox.textContent = err.message; }
  })();`;

const consentBody = `<h1>Allow access?</h1>
<p><strong id="client">An AI app</strong> wants to <strong>read your company's sales data</strong> (customers, products and orders) in the company you chose, and see your name and email. It cannot change anything.</p>
<p class="muted">You can disconnect it at any time from the app's connector settings.</p>
<button id="allow" type="button">Allow</button> <button id="deny" type="button">Deny</button>`;

const consentScript = `
  const clientId = new URLSearchParams(location.search).get("client_id") || "";
  try { if (clientId.startsWith("https://")) document.getElementById("client").textContent = new URL(clientId).hostname; } catch {}
  async function decide(accept) {
    errorBox.textContent = "";
    try { follow(await call("/oauth2/consent", { accept })); } catch (err) { errorBox.textContent = err.message; }
  }
  document.getElementById("allow").addEventListener("click", () => decide(true));
  document.getElementById("deny").addEventListener("click", () => decide(false));`;

const pages: Record<string, { title: string; body: string; script: string }> = {
  "/login": { title: "Sign in", body: loginBody, script: loginScript },
  "/select-company": { title: "Choose a company", body: companyBody, script: companyScript },
  "/consent": { title: "Allow access", body: consentBody, script: consentScript },
};

export function servePage(pathname: string): Response | null {
  const found = pages[pathname];
  if (!found) return null;
  const nonce = crypto.randomUUID().replaceAll("-", "");
  return new Response(page(found.title, found.body, found.script, nonce), {
    headers: {
      "content-type": "text/html; charset=utf-8",
      // Only our own inline script and style (by nonce) may run, and only our own origin may be called.
      "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
      // Nobody can show these pages inside a frame (stops clickjacking on the Allow button).
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      "cache-control": "no-store",
    },
  });
}
