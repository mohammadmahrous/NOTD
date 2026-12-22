// View filtering and list ordering (SPEC section 5). Pure: no D1 calls.
import type { Status } from "./status";

export const VIEW_ALL = "01VW000000000000000000ALL0";
export const VIEW_FROM_CLAUDE = "01VW000000000000000000CLAU";
export const VIEW_ARCHIVE = "01VW000000000000000000ARCH";

export type ItemRow = {
  id: string;
  title: string;
  note: string | null;
  status: Status;
  workstream_id: string;
  source: "manual" | "claude";
  source_link: string | null;
  external_ref: string | null;
  sort_key: number;
  created_at: string;
  updated_at: string;
  status_changed_at: string;
  closed_at: string | null;
  person_ids: string[];
  tag_ids: string[];
};

export type ViewDef = {
  id: string;
  name: string;
  workstream_ids: string[];
  person_ids: string[];
  tag_ids: string[];
  tag_match: "any" | "all";
  show_closed: boolean;
  is_system: boolean;
};

export type Query = {
  view?: ViewDef;
  statuses?: Status[]; // overrides the view's status set
  workstream_id?: string;
  person_id?: string;
  tag_id?: string;
  q?: string;
};

function viewStatuses(view: ViewDef | undefined): Status[] {
  if (view?.id === VIEW_ARCHIVE) return ["resolved", "cancelled"];
  return view && !view.show_closed ? ["open"] : ["open", "closed"];
}

export type Filter = Pick<ViewDef, "workstream_ids" | "person_ids" | "tag_ids" | "tag_match">;

export const EMPTY_FILTER: Filter = { workstream_ids: [], person_ids: [], tag_ids: [], tag_match: "any" };

export const isFilterEmpty = (f: Filter) => !f.workstream_ids.length && !f.person_ids.length && !f.tag_ids.length;

// Within one field: OR. Across fields: AND. Empty field = no filter.
function matchesFilter(item: ItemRow, f: Filter): boolean {
  if (f.workstream_ids.length && !f.workstream_ids.includes(item.workstream_id)) return false;
  if (f.person_ids.length && !f.person_ids.some((p) => item.person_ids.includes(p))) return false;
  if (f.tag_ids.length) {
    const ok =
      f.tag_match === "all" ? f.tag_ids.every((t) => item.tag_ids.includes(t)) : f.tag_ids.some((t) => item.tag_ids.includes(t));
    if (!ok) return false;
  }
  return true;
}

function matchesView(item: ItemRow, view: ViewDef): boolean {
  if (view.id === VIEW_FROM_CLAUDE && item.source !== "claude") return false;
  return matchesFilter(item, view);
}

/** Narrow already-loaded items with a temporary filter. Keeps their order. */
export function applyFilter(items: ItemRow[], f: Filter): ItemRow[] {
  return isFilterEmpty(f) ? items : items.filter((i) => matchesFilter(i, f));
}

/** Search title, note, person names and tag names, case-insensitive. Keeps order. */
export function searchItems(
  items: ItemRow[],
  q: string,
  names: { person: (id: string) => string | undefined; tag: (id: string) => string | undefined },
): ItemRow[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return items;
  return items.filter((i) => {
    const hay = [i.title, i.note ?? "", ...i.person_ids.map((p) => names.person(p) ?? ""), ...i.tag_ids.map((t) => names.tag(t) ?? "")];
    return hay.some((h) => h.toLowerCase().includes(needle));
  });
}

const rank = (s: Status) => (s === "open" ? 0 : s === "closed" ? 1 : 2);

/** Open by sort_key DESC, then closed by closed_at ASC, then archived newest first. */
export function compareItems(a: ItemRow, b: ItemRow): number {
  const r = rank(a.status) - rank(b.status);
  if (r !== 0) return r;
  if (a.status === "open") return b.sort_key - a.sort_key;
  if (a.status === "closed") return (a.closed_at ?? "").localeCompare(b.closed_at ?? "");
  return b.status_changed_at.localeCompare(a.status_changed_at);
}

export function selectItems(items: ItemRow[], query: Query): ItemRow[] {
  const statuses = query.statuses ?? viewStatuses(query.view);
  const needle = query.q?.trim().toLowerCase();
  return items
    .filter((i) => statuses.includes(i.status))
    .filter((i) => !query.view || matchesView(i, query.view))
    .filter((i) => !query.workstream_id || i.workstream_id === query.workstream_id)
    .filter((i) => !query.person_id || i.person_ids.includes(query.person_id))
    .filter((i) => !query.tag_id || i.tag_ids.includes(query.tag_id))
    .filter(
      (i) =>
        !needle ||
        i.title.toLowerCase().includes(needle) ||
        (i.note ?? "").toLowerCase().includes(needle),
    )
    .sort(compareItems);
}
