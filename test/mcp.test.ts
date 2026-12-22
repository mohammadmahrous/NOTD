import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/worker/index";
import { PASSWORD, resetDb } from "./helpers";

const ORIGIN = "http://localhost";
const REDIRECT = "http://localhost:9999/callback";

beforeEach(resetDb);

const call = (path: string, init: RequestInit = {}) => worker.fetch(new Request(ORIGIN + path, init), env as never, { waitUntil() {}, passThroughOnException() {}, props: {} } as never);
const form = (data: Record<string, string>) => ({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(data).toString() });

const b64url = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Runs the whole OAuth flow (register, sign in, approve, exchange) and returns an access token. */
async function getAccessToken(password = PASSWORD) {
  const reg = await call("/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "Test Client", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }) });
  expect(reg.status).toBe(201);
  const client = (await reg.json()) as { client_id: string };

  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)).buffer);
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const authQuery = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "xyz", resource: ORIGIN + "/mcp" });
  const page = await call("/authorize?" + authQuery);
  expect(page.status).toBe(200);
  const body = await page.text();
  expect(body).toContain("Test Client");
  const handle = body.match(/name="handle" value="([^"]+)"/)![1];
  const cookie = page.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

  const post = await call("/authorize", { ...form({ handle, password, decision: "approve", return_to: "/authorize?" + authQuery }), headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie } });
  if (post.status === 303) return { wrongPassword: true as const };
  expect(post.status).toBe(302);
  const loc = new URL(post.headers.get("Location")!);
  expect(loc.origin + loc.pathname).toBe(REDIRECT);
  expect(loc.searchParams.get("state")).toBe("xyz");
  const code = loc.searchParams.get("code")!;

  const tok = await call("/token", form({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: client.client_id, code_verifier: verifier, resource: ORIGIN + "/mcp" }));
  expect(tok.status).toBe(200);
  return { wrongPassword: false as const, token: ((await tok.json()) as { access_token: string }).access_token };
}

let rpcId = 0;
async function rpc(token: string | null, method: string, params: unknown = {}) {
  const res = await call("/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Host: "localhost", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
  const text = await res.text();
  const data = text.match(/data: (.*)/)?.[1];
  return { status: res.status, headers: res.headers, json: data ? JSON.parse(data) : text ? safeParse(text) : null };
}
const safeParse = (t: string) => { try { return JSON.parse(t); } catch { return t; } };
const tool = async (token: string, name: string, args: unknown = {}) => {
  const r = await rpc(token, "tools/call", { name, arguments: args });
  const result = r.json.result;
  const text = result.content[0].text as string;
  return { isError: result.isError === true, text, data: result.isError ? null : safeParse(text) };
};

describe("OAuth and /mcp access", () => {
  it("publishes discovery metadata", async () => {
    const as = await call("/.well-known/oauth-authorization-server");
    expect(as.status).toBe(200);
    expect(await as.json()).toMatchObject({ authorization_endpoint: ORIGIN + "/authorize", token_endpoint: ORIGIN + "/token", registration_endpoint: ORIGIN + "/register" });
    const pr = await call("/.well-known/oauth-protected-resource/mcp");
    expect(pr.status).toBe(200);
    expect(await pr.json()).toMatchObject({ resource: ORIGIN + "/mcp" });
  });

  it("rejects /mcp without a token and points at the resource metadata", async () => {
    const r = await rpc(null, "tools/list");
    expect(r.status).toBe(401);
    expect(r.headers.get("WWW-Authenticate")).toMatch(/resource_metadata/);
    expect((await rpc("bogus-token", "tools/list")).status).toBe(401);
  });

  it("rejects a wrong password on the authorize page and issues no code", async () => {
    const r = await getAccessToken("not the password");
    expect(r.wrongPassword).toBe(true);
  });

  it("a personal access token does not open /mcp", async () => {
    const { createToken } = await import("../src/worker/auth/tokens");
    const { token } = await createToken(env.DB, "pat");
    expect((await rpc(token, "tools/list")).status).toBe(401);
  });

  it("completes the OAuth flow and lists the seven tools", async () => {
    const r = await getAccessToken();
    if (r.wrongPassword) throw new Error("unexpected");
    const list = await rpc(r.token, "tools/list");
    expect(list.status).toBe(200);
    expect(list.json.result.tools.map((t: { name: string }) => t.name).sort()).toEqual(["add_item", "add_person", "get_reference", "list_items", "reorder_item", "resolve_closed", "set_priority", "set_status", "update_item"]);
  });

  it("marks the reading tools read-only and set_status non-destructive", async () => {
    const r = await getAccessToken();
    if (r.wrongPassword) throw new Error("unexpected");
    const tools = (await rpc(r.token, "tools/list")).json.result.tools as { name: string; annotations?: Record<string, boolean> }[];
    const a = (n: string) => tools.find((t) => t.name === n)!.annotations;
    expect(a("get_reference")).toEqual({ readOnlyHint: true });
    expect(a("list_items")).toEqual({ readOnlyHint: true });
    expect(a("set_status")).toEqual({ readOnlyHint: false, destructiveHint: false });
    for (const n of ["add_item", "update_item", "resolve_closed", "add_person"]) expect(a(n)?.readOnlyHint).not.toBe(true);
  });

  it("carries the spec's rules in the tool descriptions", async () => {
    const r = await getAccessToken();
    if (r.wrongPassword) throw new Error("unexpected");
    const tools = (await rpc(r.token, "tools/list")).json.result.tools as { name: string; description: string }[];
    const d = (n: string) => tools.find((t) => t.name === n)!.description;
    expect(d("add_item")).toContain("Always pass external_ref when the item comes from an email or event, so the same source never creates two items.");
    expect(d("add_item")).toContain("Pick the workstream from get_reference. If unsure, use Personal and say so.");
    for (const n of ["set_status", "resolve_closed"]) {
      expect(d(n)).toContain("Only resolve when the user explicitly asks to resolve. Closing is fine when the user says something is done; resolving is the user's own confirmation step.");
    }
  });
});

describe("MCP tools", () => {
  let token: string;
  beforeEach(async () => {
    const r = await getAccessToken();
    if (r.wrongPassword) throw new Error("unexpected");
    token = r.token;
  });

  it("get_reference returns the seeded workstreams and views", async () => {
    const r = await tool(token, "get_reference");
    expect(r.data.workstreams.map((w: { name: string }) => w.name)).toEqual(["Platform", "Mobile", "Brand Design", "Personal", "Infra"]);
    expect(r.data.views).toHaveLength(3);
  });

  it("add_item creates a claude-sourced item with person and workstream, matching person aliases", async () => {
    await tool(token, "add_person", { name: "Ava", aliases: ["Avaa"] });
    const r = await tool(token, "add_item", { title: "Send Ava the compliance notes", workstream: "mobile", people: ["avaa"], tags: ["Waiting"] });
    expect(r.isError).toBe(false);
    expect(r.data.created).toBe(true);
    expect(r.data.item).toMatchObject({ title: "Send Ava the compliance notes", workstream: "Mobile", people: ["Ava"], tags: ["waiting"], source: "claude", status: "open" });
    const fromClaude = await tool(token, "list_items", { view: "From Claude" });
    expect(fromClaude.data.items.map((i: { title: string }) => i.title)).toEqual(["Send Ava the compliance notes"]);
  });

  it("add_item with an unknown workstream lists the valid ones", async () => {
    const r = await tool(token, "add_item", { title: "x", workstream: "Nope" });
    expect(r.isError).toBe(true);
    expect(r.text).toBe('Unknown workstream "Nope". Valid workstreams: Platform, Mobile, Brand Design, Personal, Infra.');
  });

  it("add_item with an unknown person gives the exact message and does not create the person", async () => {
    const r = await tool(token, "add_item", { title: "x", workstream: "Personal", people: ["Nobody"] });
    expect(r.isError).toBe(true);
    expect(r.text).toBe('Unknown person "Nobody". Ask the user before calling add_person.');
    expect((await tool(token, "get_reference")).data.people).toEqual([]);
    expect((await tool(token, "list_items")).data.total).toBe(0);
  });

  it("adding the same external_ref twice creates one item", async () => {
    const args = { title: "From email", workstream: "Personal", external_ref: "msg-42" };
    const a = await tool(token, "add_item", args);
    const b = await tool(token, "add_item", { ...args, title: "From email again" });
    expect(a.data.created).toBe(true);
    expect(b.data.created).toBe(false);
    expect(b.data.item.id).toBe(a.data.item.id);
    expect((await tool(token, "list_items")).data.total).toBe(1);
  });

  it("resolving an open item returns the 409 message", async () => {
    const a = await tool(token, "add_item", { title: "x", workstream: "Personal" });
    const r = await tool(token, "set_status", { id: a.data.item.id, status: "resolved" });
    expect(r.isError).toBe(true);
    expect(r.text).toBe("Item must be closed before it can be resolved.");
  });

  it("closes, then resolves, an item; resolved items need status=resolved to list", async () => {
    const a = await tool(token, "add_item", { title: "x", workstream: "Personal" });
    expect((await tool(token, "set_status", { id: a.data.item.id, status: "closed" })).data.status).toBe("closed");
    expect((await tool(token, "set_status", { id: a.data.item.id, status: "resolved" })).data.status).toBe("resolved");
    expect((await tool(token, "list_items")).data.total).toBe(0);
    expect((await tool(token, "list_items", { status: "resolved" })).data.total).toBe(1);
    expect((await tool(token, "set_status", { id: "missing", status: "closed" })).text).toBe("Item not found.");
  });

  it("update_item edits fields and replaces tags", async () => {
    const a = await tool(token, "add_item", { title: "old", workstream: "Personal", tags: ["a"] });
    const r = await tool(token, "update_item", { id: a.data.item.id, title: "new", note: "n", workstream: "Platform", tags: ["b", "c"] });
    expect(r.data).toMatchObject({ title: "new", note: "n", workstream: "Platform", tags: expect.arrayContaining(["b", "c"]) });
    expect(r.data.tags).toHaveLength(2);
    expect((await tool(token, "update_item", { id: "missing", title: "x" })).isError).toBe(true);
  });

  it("set_priority adds and removes only the priority tag", async () => {
    const a = await tool(token, "add_item", { title: "x", workstream: "Personal", tags: ["waiting"] });
    const id = a.data.item.id;
    const on = await tool(token, "set_priority", { id, priority: true });
    expect(on.data.tags.sort()).toEqual(["priority", "waiting"]);
    expect((await tool(token, "set_priority", { id, priority: true })).data.tags).toHaveLength(2);
    expect((await tool(token, "list_items", { tag: "priority" })).data.total).toBe(1);
    expect((await tool(token, "set_priority", { id, priority: false })).data.tags).toEqual(["waiting"]);
    expect((await tool(token, "set_priority", { id: "missing", priority: true })).text).toBe("Item not found.");
  });

  it("reorder_item moves open items to the top, the bottom, and next to another", async () => {
    const add = async (title: string) => (await tool(token, "add_item", { title, workstream: "Personal" })).data.item.id;
    const a = await add("a");
    const b = await add("b");
    const c = await add("c"); // newest on top: c, b, a
    const order = async () => (await tool(token, "list_items")).data.items.map((i: { title: string }) => i.title);
    const move = (args: object) => tool(token, "reorder_item", args as Record<string, unknown>);

    await move({ id: a, to: "top" });
    expect(await order()).toEqual(["a", "c", "b"]);
    await move({ id: a, to: "bottom" });
    expect(await order()).toEqual(["c", "b", "a"]);
    await move({ id: a, above_id: b });
    expect(await order()).toEqual(["c", "a", "b"]);
    await move({ id: c, below_id: a });
    expect(await order()).toEqual(["a", "c", "b"]);

    expect((await move({ id: a })).isError).toBe(true);
    expect((await move({ id: a, to: "top", above_id: b })).isError).toBe(true);
    expect((await move({ id: a, above_id: a })).text).toBe("An item cannot be its own neighbor.");
    expect((await move({ id: a, above_id: "missing" })).text).toBe("Item missing not found.");
    await tool(token, "set_status", { id: b, status: "closed" });
    expect((await move({ id: b, to: "top" })).text).toBe("Only open items can be reordered.");
    expect((await move({ id: a, below_id: b })).text).toBe("Neighbors must be open items.");
  });

  it("resolve_closed resolves closed items in a view and reports the count", async () => {
    const a = await tool(token, "add_item", { title: "a", workstream: "Platform" });
    const b = await tool(token, "add_item", { title: "b", workstream: "Mobile" });
    await tool(token, "set_status", { id: a.data.item.id, status: "closed" });
    await tool(token, "set_status", { id: b.data.item.id, status: "closed" });
    expect((await tool(token, "resolve_closed", {})).data).toEqual({ resolved: 2 });
    expect((await tool(token, "resolve_closed", {})).data).toEqual({ resolved: 0 });
    expect((await tool(token, "resolve_closed", { view: "Nope" })).isError).toBe(true);
  });

  it("add_person rejects duplicates and list_items filters by person, tag and workstream", async () => {
    expect((await tool(token, "add_person", { name: "Sara" })).isError).toBe(false);
    expect((await tool(token, "add_person", { name: "Sara" })).text).toBe('Person "Sara" already exists.');
    await tool(token, "add_item", { title: "one", workstream: "Mobile", people: ["Sara"], tags: ["x"] });
    await tool(token, "add_item", { title: "two", workstream: "Personal" });
    expect((await tool(token, "list_items", { person: "sara" })).data.items.map((i: { title: string }) => i.title)).toEqual(["one"]);
    expect((await tool(token, "list_items", { tag: "x" })).data.total).toBe(1);
    expect((await tool(token, "list_items", { workstream: "Personal" })).data.items[0].title).toBe("two");
    expect((await tool(token, "list_items", { tag: "nope" })).isError).toBe(true);
    expect((await tool(token, "list_items", { limit: 1 })).data.items).toHaveLength(1);
  });
});

describe("REST API and login behind the OAuth provider", () => {
  it("still accepts personal access tokens and the session cookie, and still rejects strangers", async () => {
    const { createToken } = await import("../src/worker/auth/tokens");
    const { token } = await createToken(env.DB, "pat");
    expect((await call("/api/items", { headers: { Authorization: `Bearer ${token}` } })).status).toBe(200);
    expect((await call("/api/items")).status).toBe(401);
    expect((await call("/api/items", { headers: { Authorization: "Bearer todo_fake" } })).status).toBe(401);
    const login = await call("/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: PASSWORD }) });
    expect(login.status).toBe(200);
    const cookie = login.headers.get("Set-Cookie")!.split(";")[0];
    expect((await call("/api/items", { headers: { Cookie: cookie } })).status).toBe(200);
  });

  it("an OAuth access token does not open the REST API", async () => {
    const r = await getAccessToken();
    if (r.wrongPassword) throw new Error("unexpected");
    expect((await call("/api/items", { headers: { Authorization: `Bearer ${r.token}` } })).status).toBe(401);
  });
});
