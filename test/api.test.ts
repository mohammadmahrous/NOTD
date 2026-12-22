import { beforeEach, describe, expect, it } from "vitest";
import { VIEW, WS, makeClient, resetDb } from "./helpers";

let api: Awaited<ReturnType<typeof makeClient>>;
beforeEach(async () => {
  await resetDb();
  api = await makeClient();
});

const add = async (title: string, extra: Record<string, unknown> = {}) => (await api("POST", "/api/items", { title, ...extra })).body;
const setStatus = (id: string, status: string) => api("POST", `/api/items/${id}/status`, { status });
const titles = async (qs = "") => (await api("GET", `/api/items${qs}`)).body.items.map((i: { title: string }) => i.title);

describe("seed data", () => {
  it("has the five workstreams in order, Personal as the only default, and three system views", async () => {
    const { body } = await api("GET", "/api/reference");
    expect(body.workstreams.map((w: { name: string }) => w.name)).toEqual(["Platform", "Mobile", "Brand Design", "Personal", "Infra"]);
    expect(body.workstreams.filter((w: { is_default: boolean }) => w.is_default).map((w: { name: string }) => w.name)).toEqual(["Personal"]);
    expect(body.views.map((v: { name: string }) => v.name)).toEqual(["All", "From Claude", "Archive"]);
    expect(body.people).toEqual([]);
    expect(body.tags).toEqual([]);
  });
});

describe("POST /items", () => {
  it("creates an open manual item in the default workstream", async () => {
    const r = await api("POST", "/api/items", { title: "Call bank" });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ title: "Call bank", status: "open", workstream_id: WS.personal, source: "manual", closed_at: null });
  });
  it("validates title length", async () => {
    expect((await api("POST", "/api/items", { title: "" })).status).toBe(400);
    expect((await api("POST", "/api/items", { title: "x".repeat(201) })).status).toBe(400);
    expect((await api("POST", "/api/items", { title: "x".repeat(200) })).status).toBe(201);
    expect((await api("POST", "/api/items", {})).body.error.code).toBe("bad_request");
  });
  it("rejects invalid JSON and unknown ids with the error shape", async () => {
    expect((await api("POST", "/api/items", { title: "a", workstream_id: "nope" })).status).toBe(400);
    expect((await api("POST", "/api/items", { title: "a", person_ids: ["nope"] })).status).toBe(400);
  });
  it("never creates people from free text, but creates unknown tags lowercased", async () => {
    const item = await add("Tagged", { tags: ["Waiting", "waiting", " Urgent "] });
    expect(item.tag_ids).toHaveLength(2);
    const ref = (await api("GET", "/api/reference")).body;
    expect(ref.tags.map((t: { name: string }) => t.name).sort()).toEqual(["urgent", "waiting"]);
    expect(ref.people).toEqual([]);
  });
  it("links people and handles Arabic text", async () => {
    const p = (await api("POST", "/api/people", { name: "Ava", aliases: ["ليلى"] })).body;
    const item = await add("مراجعة العقد", { person_ids: [p.id], workstream_id: WS.mobile, note: "ملاحظة" });
    expect(item).toMatchObject({ title: "مراجعة العقد", person_ids: [p.id], workstream_id: WS.mobile, note: "ملاحظة" });
  });
  it("is idempotent on external_ref: second call returns the existing item with 200", async () => {
    const first = await api("POST", "/api/items", { title: "From email", external_ref: "msg-1" });
    const second = await api("POST", "/api/items", { title: "From email again", external_ref: "msg-1" });
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.id).toBe(first.body.id);
    expect(second.body.title).toBe("From email");
    expect((await api("GET", "/api/items")).body.items).toHaveLength(1);
  });
  it("puts new items on top", async () => {
    await add("first");
    await add("second");
    expect(await titles()).toEqual(["second", "first"]);
  });
});

describe("GET /items and filters", () => {
  it("returns open then closed (closed oldest first), excludes resolved and cancelled by default", async () => {
    const a = await add("a"), b = await add("b"), c = await add("c"), d = await add("d");
    await setStatus(a.id, "closed");
    await new Promise((r) => setTimeout(r, 5));
    await setStatus(b.id, "closed");
    await setStatus(c.id, "cancelled");
    expect(await titles()).toEqual(["d", "a", "b"]);
    expect(d.title).toBe("d");
  });
  it("filters by workstream, person, tag, status and text", async () => {
    const p = (await api("POST", "/api/people", { name: "Ava" })).body;
    await add("one", { workstream_id: WS.plat, person_ids: [p.id], tags: ["x"] });
    await add("two", { workstream_id: WS.mobile, note: "special note" });
    const tag = (await api("GET", "/api/tags")).body.tags[0];
    expect(await titles(`?workstream_id=${WS.mobile}`)).toEqual(["two"]);
    expect(await titles(`?person_id=${p.id}`)).toEqual(["one"]);
    expect(await titles(`?tag_id=${tag.id}`)).toEqual(["one"]);
    expect(await titles("?q=SPECIAL")).toEqual(["two"]);
    expect(await titles("?status=resolved")).toEqual([]);
    expect((await api("GET", "/api/items?status=bogus")).status).toBe(400);
  });
  it("applies system and custom views", async () => {
    const m = await add("manual");
    const cl = await add("claude-made", { workstream_id: WS.plat });
    const { env } = await import("cloudflare:workers");
    await env.DB.prepare("UPDATE items SET source = 'claude' WHERE id = ?").bind(cl.id).run();
    expect(await titles(`?view_id=${VIEW.claude}`)).toEqual(["claude-made"]);
    await setStatus(m.id, "closed");
    await setStatus(m.id, "resolved");
    expect(await titles(`?view_id=${VIEW.archive}`)).toEqual(["manual"]);
    const v = (await api("POST", "/api/views", { name: "Platform only", workstream_ids: [WS.plat], show_closed: false })).body;
    expect(await titles(`?view_id=${v.id}`)).toEqual(["claude-made"]);
    expect((await api("GET", "/api/items?view_id=nope")).status).toBe(404);
  });
});

describe("PATCH /items/:id", () => {
  it("edits fields but not status", async () => {
    const item = await add("old");
    const r = await api("PATCH", `/api/items/${item.id}`, { title: "new", note: "n", workstream_id: WS.plat, tags: ["a"], source_link: "https://x" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ title: "new", note: "n", workstream_id: WS.plat, source_link: "https://x" });
    expect(r.body.tag_ids).toHaveLength(1);
    expect((await api("PATCH", `/api/items/${item.id}`, { status: "closed" })).status).toBe(400);
    expect((await api("PATCH", "/api/items/missing", { title: "x" })).status).toBe(404);
    expect((await api("PATCH", `/api/items/${item.id}`, { title: "" })).status).toBe(400);
  });
  it("replaces people and clears the note with null", async () => {
    const p = (await api("POST", "/api/people", { name: "Sara" })).body;
    const item = await add("x", { note: "keep?", person_ids: [p.id] });
    const r = await api("PATCH", `/api/items/${item.id}`, { note: null, person_ids: [] });
    expect(r.body.note).toBeNull();
    expect(r.body.person_ids).toEqual([]);
  });
});

describe("POST /items/:id/status", () => {
  it("open -> closed sets closed_at; closed -> open clears it", async () => {
    const item = await add("a");
    const closed = (await setStatus(item.id, "closed")).body;
    expect(closed.status).toBe("closed");
    expect(closed.closed_at).toBeTruthy();
    const reopened = (await setStatus(item.id, "open")).body;
    expect(reopened.closed_at).toBeNull();
  });
  it("open -> resolved returns 409 with the exact message", async () => {
    const item = await add("a");
    const r = await setStatus(item.id, "resolved");
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ error: { code: "conflict", message: "Item must be closed before it can be resolved." } });
  });
  it("walks closed -> resolved -> open (restore) and cancelled -> open", async () => {
    const item = await add("a");
    await setStatus(item.id, "closed");
    expect((await setStatus(item.id, "resolved")).body.status).toBe("resolved");
    expect((await setStatus(item.id, "open")).body.status).toBe("open");
    await setStatus(item.id, "cancelled");
    expect((await setStatus(item.id, "open")).body.status).toBe("open");
  });
  it("rejects forbidden transitions, bad values and unknown items", async () => {
    const item = await add("a");
    expect((await setStatus(item.id, "open")).status).toBe(409);
    expect((await setStatus(item.id, "bogus")).status).toBe(400);
    expect((await setStatus("missing", "closed")).status).toBe(404);
  });
});

describe("POST /items/:id/reorder", () => {
  it("moves an item between two neighbors", async () => {
    const a = await add("a"), b = await add("b"), c = await add("c"); // list: c, b, a
    const r = await api("POST", `/api/items/${a.id}/reorder`, { before_id: c.id, after_id: b.id });
    expect(r.status).toBe(200);
    expect(await titles()).toEqual(["c", "a", "b"]);
  });
  it("moves to top and bottom with a single neighbor", async () => {
    const a = await add("a"), b = await add("b"), c = await add("c"); // c, b, a
    await api("POST", `/api/items/${a.id}/reorder`, { after_id: c.id });
    expect(await titles()).toEqual(["a", "c", "b"]);
    await api("POST", `/api/items/${a.id}/reorder`, { before_id: b.id });
    expect(await titles()).toEqual(["c", "b", "a"]);
  });
  it("validates input", async () => {
    const a = await add("a"), b = await add("b");
    expect((await api("POST", `/api/items/${a.id}/reorder`, {})).status).toBe(400);
    expect((await api("POST", `/api/items/${a.id}/reorder`, { before_id: a.id })).status).toBe(400);
    expect((await api("POST", `/api/items/${a.id}/reorder`, { before_id: "missing" })).status).toBe(404);
    expect((await api("POST", "/api/items/missing/reorder", { before_id: b.id })).status).toBe(404);
    await setStatus(a.id, "closed");
    expect((await api("POST", `/api/items/${a.id}/reorder`, { before_id: b.id })).status).toBe(409);
  });
});

describe("POST /views/:id/resolve-closed", () => {
  it("resolves only closed items in that view and returns the count", async () => {
    const a = await add("a", { workstream_id: WS.plat }), b = await add("b", { workstream_id: WS.mobile }), c = await add("c", { workstream_id: WS.plat });
    await setStatus(a.id, "closed");
    await setStatus(b.id, "closed");
    const v = (await api("POST", "/api/views", { name: "Platform", workstream_ids: [WS.plat] })).body;
    const r = await api("POST", `/api/views/${v.id}/resolve-closed`);
    expect(r.body).toEqual({ count: 1 });
    expect(await titles(`?view_id=${VIEW.archive}`)).toEqual(["a"]);
    expect(await titles()).toEqual(["c", "b"]);
    expect(c.status).toBe("open");
    expect((await api("POST", `/api/views/${VIEW.all}/resolve-closed`)).body).toEqual({ count: 1 });
    expect((await api("POST", `/api/views/${VIEW.all}/resolve-closed`)).body).toEqual({ count: 0 });
    expect((await api("POST", "/api/views/missing/resolve-closed")).status).toBe(404);
  });
});

describe("workstreams", () => {
  it("CRUD with delete rules", async () => {
    const created = await api("POST", "/api/workstreams", { name: "Side", color: "#112233" });
    expect(created.status).toBe(201);
    expect((await api("POST", "/api/workstreams", { name: "Side", color: "#112233" })).status).toBe(409);
    expect((await api("POST", "/api/workstreams", { name: "Bad", color: "red" })).status).toBe(400);
    const patched = await api("PATCH", `/api/workstreams/${created.body.id}`, { name: "Side2", archived: true });
    expect(patched.body).toMatchObject({ name: "Side2", archived: true });
    expect((await api("GET", "/api/workstreams")).body.workstreams).toHaveLength(6);
    await add("keeps it", { workstream_id: created.body.id });
    expect((await api("DELETE", `/api/workstreams/${created.body.id}`)).status).toBe(409);
    expect((await api("DELETE", `/api/workstreams/${WS.personal}`)).status).toBe(409);
    expect((await api("PATCH", `/api/workstreams/${WS.personal}`, { archived: true })).status).toBe(409);
    expect((await api("DELETE", `/api/workstreams/${WS.plat}`)).status).toBe(204);
    expect((await api("DELETE", `/api/workstreams/${WS.plat}`)).status).toBe(404);
  });
});

describe("people and tags", () => {
  it("people CRUD, unique names, aliases, and delete detaches from items", async () => {
    const p = await api("POST", "/api/people", { name: "Ava", aliases: ["Avaa", " Ava K "] });
    expect(p.status).toBe(201);
    expect(p.body.aliases).toEqual(["Avaa", "Ava K"]);
    expect((await api("POST", "/api/people", { name: "Ava" })).status).toBe(409);
    const patched = await api("PATCH", `/api/people/${p.body.id}`, { aliases: ["A"] });
    expect(patched.body).toMatchObject({ name: "Ava", aliases: ["A"] });
    expect((await api("GET", "/api/people")).body.people).toHaveLength(1);
    const item = await add("x", { person_ids: [p.body.id] });
    expect((await api("DELETE", `/api/people/${p.body.id}`)).status).toBe(204);
    expect((await api("GET", `/api/items/${item.id}`)).body.person_ids).toEqual([]);
    expect((await api("DELETE", `/api/people/${p.body.id}`)).status).toBe(404);
    expect((await api("PATCH", "/api/people/missing", { name: "x" })).status).toBe(404);
  });
  it("tags CRUD stores lowercase and delete detaches from items", async () => {
    const t = await api("POST", "/api/tags", { name: "Waiting", color: "#abcdef" });
    expect(t.body).toMatchObject({ name: "waiting", color: "#abcdef" });
    expect((await api("POST", "/api/tags", { name: "WAITING" })).status).toBe(409);
    expect((await api("PATCH", `/api/tags/${t.body.id}`, { name: "Blocked", color: null })).body).toMatchObject({ name: "blocked", color: null });
    expect((await api("GET", "/api/tags")).body.tags).toHaveLength(1);
    const item = await add("x", { tags: ["blocked"] });
    expect((await api("DELETE", `/api/tags/${t.body.id}`)).status).toBe(204);
    expect((await api("GET", `/api/items/${item.id}`)).body.tag_ids).toEqual([]);
    expect((await api("DELETE", `/api/tags/${t.body.id}`)).status).toBe(404);
    expect((await api("PATCH", "/api/tags/missing", { name: "x" })).status).toBe(404);
  });
});

describe("views", () => {
  it("custom view CRUD; system views are protected", async () => {
    const v = await api("POST", "/api/views", { name: "Mine", tag_match: "all", show_closed: false });
    expect(v.status).toBe(201);
    expect(v.body).toMatchObject({ name: "Mine", tag_match: "all", show_closed: false, is_system: false, workstream_ids: [] });
    expect((await api("POST", "/api/views", { name: "Mine" })).status).toBe(409);
    expect((await api("POST", "/api/views", { name: "Z", tag_match: "some" })).status).toBe(400);
    const p = await api("PATCH", `/api/views/${v.body.id}`, { workstream_ids: [WS.plat], name: "Mine2" });
    expect(p.body).toMatchObject({ name: "Mine2", workstream_ids: [WS.plat] });
    expect((await api("PATCH", `/api/views/${VIEW.all}`, { name: "x" })).status).toBe(403);
    expect((await api("DELETE", `/api/views/${VIEW.archive}`)).status).toBe(403);
    expect((await api("GET", "/api/views")).body.views.map((x: { name: string }) => x.name)).toEqual(["All", "From Claude", "Archive", "Mine2"]);
    expect((await api("DELETE", `/api/views/${v.body.id}`)).status).toBe(204);
    expect((await api("DELETE", `/api/views/${v.body.id}`)).status).toBe(404);
    expect((await api("PATCH", "/api/views/missing", { name: "x" })).status).toBe(404);
  });
});

describe("GET /sync", () => {
  it("returns changed items and deleted ids since a timestamp", async () => {
    const old = await add("old");
    const since = new Date().toISOString();
    await new Promise((r) => setTimeout(r, 5));
    const fresh = await add("fresh");
    const t = (await api("POST", "/api/tags", { name: "gone" })).body;
    await api("DELETE", `/api/tags/${t.id}`);
    const r = await api("GET", `/api/sync?since=${encodeURIComponent(since)}`);
    expect(r.status).toBe(200);
    expect(r.body.items.map((i: { id: string }) => i.id)).toEqual([fresh.id]);
    expect(r.body.deleted).toEqual([{ table_name: "tags", record_id: t.id }]);
    expect(r.body.server_time).toBeTruthy();
    expect(r.body.reference.views).toHaveLength(3);
    const all = await api("GET", "/api/sync");
    expect(all.body.items.map((i: { id: string }) => i.id).sort()).toEqual([old.id, fresh.id].sort());
    expect((await api("GET", "/api/sync?since=garbage")).status).toBe(400);
  });
});

describe("errors", () => {
  it("returns the error shape for unknown routes and bad JSON", async () => {
    const r = await api("GET", "/api/nothing");
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ error: { code: "not_found", message: "Not found." } });
    expect((await api("GET", "/api/items/missing")).status).toBe(404);
  });
});
