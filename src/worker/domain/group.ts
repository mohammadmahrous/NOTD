// Group By for the list (SPEC section 8). Pure.
import type { ItemRow } from "./views";

export type GroupBy = "none" | "workstream" | "person" | "tag";
export const GROUP_BYS: readonly GroupBy[] = ["none", "workstream", "person", "tag"];
export const isGroupBy = (v: unknown): v is GroupBy => GROUP_BYS.includes(v as GroupBy);

export type Group = { key: string; label: string; color?: string | null; items: ItemRow[] };

type Lookups = {
  workstreams: { id: string; name: string; color: string; sort_order: number }[];
  people: { id: string; name: string }[];
  tags: { id: string; name: string; color: string | null }[];
};

/**
 * Split already-ordered items into sections. Item order inside a section is preserved, so the
 * usual rule holds (open by sort_key, closed at the bottom). An item with several people or tags
 * appears in each of its sections; one with none lands in a final "No person" / "No tag" section.
 */
export function groupItems(items: ItemRow[], by: GroupBy, ref: Lookups): Group[] {
  if (by === "none") return [{ key: "all", label: "", items }];

  const defs: { key: string; label: string; color?: string | null }[] =
    by === "workstream"
      ? [...ref.workstreams].sort((a, b) => a.sort_order - b.sort_order).map((w) => ({ key: w.id, label: w.name, color: w.color }))
      : by === "person"
        ? [...ref.people].sort((a, b) => a.name.localeCompare(b.name)).map((p) => ({ key: p.id, label: p.name }))
        : [...ref.tags].sort((a, b) => a.name.localeCompare(b.name)).map((t) => ({ key: t.id, label: `#${t.name}`, color: t.color }));

  const idsOf = (i: ItemRow): string[] =>
    by === "workstream" ? [i.workstream_id] : by === "person" ? i.person_ids : i.tag_ids;

  const groups = new Map<string, Group>(defs.map((d) => [d.key, { ...d, items: [] }]));
  const none: Group = { key: "none", label: by === "person" ? "No person" : "No tag", items: [] };
  for (const item of items) {
    const ids = idsOf(item).filter((id) => groups.has(id));
    if (ids.length === 0) none.items.push(item);
    else for (const id of ids) groups.get(id)!.items.push(item);
  }
  const out = [...groups.values()].filter((g) => g.items.length > 0);
  if (none.items.length) out.push(none);
  return out;
}
