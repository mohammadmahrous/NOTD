// Item operations shared by the REST API and the MCP tools, so both enforce the same rules.
import { ApiError, badRequest, conflict, isUniqueViolation, notFound } from "../api/errors";
import { transition, type Status } from "../domain/status";
import { reorderKey } from "../domain/ordering";
import { selectItems, type ItemRow } from "../domain/views";
import {
  defaultWorkstreamId, ensureTags, existingIds, getItem, getItemByExternalRef, getView, insertItem,
  loadItems, setSortKey, statusUpdateStmt,
} from "./queries";

export type CreateItemInput = {
  title: string;
  note?: string | null;
  workstream_id?: string;
  person_ids?: string[];
  tags?: string[];
  source_link?: string | null;
  external_ref?: string | null;
};

async function checkIds(db: D1Database, table: "workstreams" | "people", ids: string[], label: string) {
  const found = await existingIds(db, table, ids);
  const missing = ids.filter((i) => !found.has(i));
  if (missing.length) throw badRequest(`Unknown ${label}: ${missing.join(", ")}.`);
}

/** Create an item. With an existing external_ref this returns that item and `created: false`. */
export async function createItem(
  db: D1Database,
  input: CreateItemInput,
  source: "manual" | "claude",
): Promise<{ item: ItemRow; created: boolean }> {
  const external_ref = input.external_ref || null;
  if (external_ref) {
    const existing = await getItemByExternalRef(db, external_ref);
    if (existing) return { item: existing, created: false };
  }
  const workstream_id = input.workstream_id ?? (await defaultWorkstreamId(db));
  await checkIds(db, "workstreams", [workstream_id], "workstream_id");
  const person_ids = [...new Set(input.person_ids ?? [])];
  await checkIds(db, "people", person_ids, "person_ids");
  const tag_ids = await ensureTags(db, input.tags ?? []);
  try {
    const item = await insertItem(db, {
      title: input.title, note: input.note ?? null, workstream_id, person_ids, tag_ids, source,
      source_link: input.source_link ?? null, external_ref,
    });
    return { item, created: true };
  } catch (e) {
    // Lost a race on external_ref: return the winner, not a duplicate.
    if (external_ref && isUniqueViolation(e)) {
      const existing = await getItemByExternalRef(db, external_ref);
      if (existing) return { item: existing, created: false };
    }
    throw e;
  }
}

/** Change an item's status through the one status machine. Throws ApiError 404 or 409. */
export async function changeStatus(db: D1Database, id: string, to: Status): Promise<ItemRow> {
  const item = await getItem(db, id);
  if (!item) throw notFound("Item not found.");
  const result = transition(item.status, to, item, new Date().toISOString());
  if (!result.ok) throw conflict(result.message);
  await statusUpdateStmt(db, id, result.status, result.fields).run();
  return (await getItem(db, id))!;
}

export type MoveTarget = { to: "top" | "bottom" } | { above: string } | { below: string };

/** Move an open item among the open items, which are listed by sort_key DESC. */
export async function moveItem(db: D1Database, id: string, target: MoveTarget): Promise<ItemRow> {
  const all = await loadItems(db);
  const item = all.find((i) => i.id === id);
  if (!item) throw notFound("Item not found.");
  if (item.status !== "open") throw conflict("Only open items can be reordered.");
  const open = all.filter((i) => i.status === "open" && i.id !== id).sort((a, b) => b.sort_key - a.sort_key);

  // `at` is the place among the other open items where this one goes; 0 is the top.
  let at: number;
  if ("to" in target) at = target.to === "top" ? 0 : open.length;
  else {
    const otherId = "above" in target ? target.above : target.below;
    if (otherId === id) throw badRequest("An item cannot be its own neighbor.");
    const i = open.findIndex((o) => o.id === otherId);
    if (i < 0) {
      if (all.some((o) => o.id === otherId)) throw conflict("Neighbors must be open items.");
      throw notFound(`Item ${otherId} not found.`);
    }
    at = "above" in target ? i : i + 1;
  }
  if (open.length === 0) return item;
  await setSortKey(db, id, reorderKey(open[at - 1]?.sort_key ?? null, open[at]?.sort_key ?? null));
  return (await getItem(db, id))!;
}

/** Resolve every closed item matching a view. Returns how many were resolved. */
export async function resolveClosed(db: D1Database, viewId: string): Promise<number> {
  const view = await getView(db, viewId);
  if (!view) throw notFound("View not found.");
  const closed = selectItems(await loadItems(db), { view, statuses: ["closed"] });
  const now = new Date().toISOString();
  const stmts = closed.map((i) => {
    const r = transition(i.status, "resolved", i, now);
    if (!r.ok) throw new ApiError(409, "conflict", r.message);
    return statusUpdateStmt(db, i.id, r.status, r.fields);
  });
  if (stmts.length) await db.batch(stmts);
  return closed.length;
}
