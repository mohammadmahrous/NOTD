// The consent + sign-in page shown at /authorize. Everything that came from the client is escaped.

export type ConsentView = {
  clientName: string;
  clientDomain?: string | null;
  redirectHost: string;
  redirectIsLoopback: boolean;
  scope: string[];
};

export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function consentPage(d: ConsentView, handle: string, returnTo: string, error?: string): string {
  const name = escapeHtml(d.clientName);
  const origin = d.clientDomain
    ? `Published by <strong>${escapeHtml(d.clientDomain)}</strong>.`
    : "This app registered itself; its name is not verified.";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>Authorize ${name}</title>
<style>
  body{font-family:system-ui,-apple-system,sans-serif;max-width:26rem;margin:3rem auto;padding:0 1rem;line-height:1.45;color:#0f172a}
  input[type=password]{width:100%;box-sizing:border-box;padding:.6rem;font-size:1rem;margin:.5rem 0;background:transparent;border:1px solid #94a3b8;border-radius:.5rem}
  button{padding:.6rem 1rem;font-size:1rem;border-radius:.5rem;border:1px solid #94a3b8;background:transparent;color:inherit}
  button.primary{background:#4f46e5;border-color:#4f46e5;color:#fff}
  .err{color:#dc2626}
</style></head><body>
<h1>Allow ${name} to use your to-do list?</h1>
<p>${origin} Access will be sent to <strong>${escapeHtml(d.redirectHost)}</strong>.</p>
${d.redirectIsLoopback ? "<p><strong>This sends access to an app on your computer.</strong> Continue only if you just started signing in from it.</p>" : ""}
<p>It will be able to read and change your items.</p>
${error ? `<p class="err" role="alert">${escapeHtml(error)}</p>` : ""}
<form method="post" action="/authorize">
  <input type="hidden" name="handle" value="${escapeHtml(handle)}">
  <input type="hidden" name="return_to" value="${escapeHtml(returnTo)}">
  <label>Password<input type="password" name="password" autocomplete="current-password" autofocus required></label>
  <p><button class="primary" name="decision" value="approve">Allow</button> <button name="decision" value="deny" formnovalidate>Deny</button></p>
</form>
</body></html>`;
}
