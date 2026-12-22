import { AuthorizationError, CimdFetchError } from "@cloudflare/workers-oauth-provider";
import { Hono } from "hono";
import type { Env } from "./env";
import { ApiError, errorBody, readJson } from "./api/errors";
import { items } from "./api/items";
import { lookups, people, tags, views, workstreams } from "./api/lookups";
import { tokens } from "./api/tokens";
import { consentPage, escapeHtml } from "./auth/consent";
import { verifyPassword } from "./auth/password";
import { createSessionCookie, hasValidSession } from "./auth/session";
import { isValidToken } from "./auth/tokens";

const app = new Hono<{ Bindings: Env }>();

app.onError((e, c) => {
  if (e instanceof ApiError) return c.json(errorBody(e.code, e.message), e.status);
  console.error(e);
  return c.json(errorBody("internal_error", "Something went wrong."), 500);
});
app.notFound((c) => c.json(errorBody("not_found", "Not found."), 404));

// The only unauthenticated endpoint here (OAuth discovery and static assets come in later phases).
app.post("/login", async (c) => {
  const b = await readJson(c);
  if (typeof b.password !== "string" || !(await verifyPassword(b.password, c.env.OWNER_PASSWORD_HASH))) {
    return c.json(errorBody("unauthorized", "Wrong password."), 401);
  }
  c.header("Set-Cookie", await createSessionCookie(c.env.OWNER_PASSWORD_HASH));
  return c.json({ ok: true });
});

// ---- OAuth authorize page for the MCP connector: sign in with the same password, then Allow or Deny ----
const html = (body: string, status: 200 | 400 = 200) =>
  new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", "X-Frame-Options": "DENY" } });

function authError(e: unknown): Response {
  if (e instanceof AuthorizationError && e.redirectTo) return Response.redirect(e.redirectTo, 302);
  if (e instanceof AuthorizationError) return html(`<p>${escapeHtml(e.description)}</p>`, 400);
  if (e instanceof CimdFetchError) return html("<p>This app could not be verified.</p>", 400);
  throw e;
}

app.get("/authorize", async (c) => {
  const oauth = c.env.OAUTH_PROVIDER;
  try {
    const request = await oauth.parseAuthRequest(c.req.raw);
    const details = await oauth.describeConsent(request);
    const consent = await oauth.beginConsent(request);
    const url = new URL(c.req.url);
    const error = c.req.query("bad_password") ? "Wrong password." : undefined;
    consent.headers.set("Content-Type", "text/html; charset=utf-8");
    return new Response(consentPage(details, consent.handle, url.pathname + url.search, error), { headers: consent.headers });
  } catch (e) {
    return authError(e);
  }
});

app.post("/authorize", async (c) => {
  const oauth = c.env.OAUTH_PROVIDER;
  const form = await c.req.raw.formData();
  const handle = String(form.get("handle") ?? "");
  try {
    if (form.get("decision") !== "approve") {
      const denied = await oauth.denyConsent(c.req.raw, handle);
      denied.headers.set("Location", denied.redirectTo);
      return new Response(null, { status: 302, headers: denied.headers });
    }
    if (!(await verifyPassword(String(form.get("password") ?? ""), c.env.OWNER_PASSWORD_HASH))) {
      // Back to a fresh page; the handle is still unused, so nothing is lost.
      const back = String(form.get("return_to") ?? "");
      const target = back.startsWith("/authorize?") ? new URL(back, c.req.url) : new URL("/authorize", c.req.url);
      target.searchParams.set("bad_password", "1");
      return c.redirect(target.pathname + target.search, 303);
    }
    const approved = await oauth.approveConsent(c.req.raw, handle);
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId: "owner",
      metadata: {},
      scope: approved.request.scope,
      props: { userId: "owner" },
    });
    approved.headers.set("Location", redirectTo);
    return new Response(null, { status: 302, headers: approved.headers });
  } catch (e) {
    return authError(e);
  }
});

const api = new Hono<{ Bindings: Env }>();
api.use("*", async (c, next) => {
  const bearer = c.req.header("Authorization")?.match(/^Bearer (.+)$/)?.[1];
  const ok = bearer
    ? await isValidToken(c.env.DB, bearer)
    : await hasValidSession(c.req.header("Cookie") ?? null, c.env.OWNER_PASSWORD_HASH);
  if (!ok) return c.json(errorBody("unauthorized", "Authentication required."), 401);
  await next();
});
api.route("/items", items);
api.route("/workstreams", workstreams);
api.route("/people", people);
api.route("/tags", tags);
api.route("/views", views);
api.route("/tokens", tokens);
api.route("/", lookups); // /reference and /sync

app.route("/api", api);
export default app;
