import { Hono } from "hono";
import type { Env } from "../env";
import { badRequest, conflict, notFound, optString, optStringArray, readJson, reqString } from "./errors";
import { ensureTags, existingIds, getItem, getView, loadItems, patchItem, setSortKey } from "../db/queries";
import { changeStatus, createItem } from "../db/service";
import { isStatus, type Status } from "../domain/status";
import { reorderKey } from "../domain/ordering";
import { selectItems } from "../domain/views";

export const items = new Hono<{ Bindings: Env }>();

async function checkIds(db: D1Database, table: "workstreams" | "people", ids: string[], label: string) {
  const found = await existingIds(db, table, ids);
  const missing = ids.filter((i) => !found.has(i));
  if (missing.length) throw badRequest(`Unknown ${label}: ${missing.join(", ")}.`);
}

items.get("/", async (c) => {
  const db = c.env.DB;
  const p = c.req.query();
  const view = p.view_id ? await getView(db, p.view_id) : undefined;
  if (p.view_id && !view) throw notFound("View not found.");
  let statuses: Status[] | undefined;
  if (p.status) {
    statuses = p.status.split(",") as Status[];
    if (!statuses.every(isStatus)) throw badRequest("status must be open, closed, resolved or cancelled.");
  }
  const rows = selectItems(await loadItems(db), {
    view: view ?? undefined,
    statuses,
    workstream_id: p.workstream_id,
    person_id: p.person_id,
    tag_id: p.tag_id,
    q: p.q,
  });
  return c.json({ items: rows });
});

items.get("/:id", async (c) => {
  const item = await getItem(c.env.DB, c.req.param("id"));
  if (!item) throw notFound("Item not found.");
  return c.json(item);
});

items.post("/", async (c) => {
  const db = c.env.DB;
  const b = await readJson(c);
  const { item, created } = await createItem(
    db,
    {
      title: reqString(b, "title", 1, 200),
      note: optString(b, "note") ?? null,
      workstream_id: optString(b, "workstream_id") ?? undefined,
      person_ids: optStringArray(b, "person_ids"),
      tags: optStringArray(b, "tags"),
      source_link: optString(b, "source_link", 2000) ?? null,
      external_ref: optString(b, "external_ref", 500) ?? null,
    },
    "manual",
  );
  return c.json(item, created ? 201 : 200);
});

items.patch("/:id", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const b = await readJson(c);
  if ("status" in b) throw badRequest("Use POST /items/:id/status to change status.");
  if (!(await getItem(db, id))) throw notFound("Item not found.");
  const patch: Parameters<typeof patchItem>[2] = {};
  if (b.title !== undefined) patch.title = reqString(b, "title", 1, 200);
  patch.note = optString(b, "note");
  patch.source_link = optString(b, "source_link", 2000);
  const ws = optString(b, "workstream_id");
  if (ws === null) throw badRequest("workstream_id cannot be null.");
  if (ws !== undefined) {
    await checkIds(db, "workstreams", [ws], "workstream_id");
    patch.workstream_id = ws;
  }
  const people = optStringArray(b, "person_ids");
  if (people) {
    patch.person_ids = [...new Set(people)];
    await checkIds(db, "people", patch.person_ids, "person_ids");
  }
  const tags = optStringArray(b, "tags");
  if (tags) patch.tag_ids = await ensureTags(db, tags);
  await patchItem(db, id, patch);
  return c.json(await getItem(db, id));
});

items.post("/:id/status", async (c) => {
  const b = await readJson(c);
  if (!isStatus(b.status)) throw badRequest("status must be open, closed, resolved or cancelled.");
  return c.json(await changeStatus(c.env.DB, c.req.param("id"), b.status));
});

// before_id = the open item that ends up directly above (higher sort_key),
// after_id  = the open item that ends up directly below (lower sort_key).
items.post("/:id/reorder", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const b = await readJson(c);
  const beforeId = optString(b, "before_id") ?? null;
  const afterId = optString(b, "after_id") ?? null;
  if (!beforeId && !afterId) throw badRequest("Give before_id, after_id, or both.");
  const item = await getItem(db, id);
  if (!item) throw notFound("Item not found.");
  if (item.status !== "open") throw conflict("Only open items can be reordered.");
  const neighbor = async (nid: string | null) => {
    if (!nid) return null;
    if (nid === id) throw badRequest("An item cannot be its own neighbor.");
    const n = await getItem(db, nid);
    if (!n) throw notFound(`Item ${nid} not found.`);
    if (n.status !== "open") throw conflict("Neighbors must be open items.");
    return n.sort_key;
  };
  const key = reorderKey(await neighbor(beforeId), await neighbor(afterId));
  await setSortKey(db, id, key);
  return c.json(await getItem(db, id));
});
