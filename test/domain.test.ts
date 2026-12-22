import { describe, expect, it } from "vitest";
import { nextSortKey, reorderKey } from "../src/worker/domain/ordering";
import { selectItems, VIEW_ARCHIVE, VIEW_FROM_CLAUDE, type ItemRow, type ViewDef } from "../src/worker/domain/views";

const item = (o: Partial<ItemRow>): ItemRow => ({
  id: "x", title: "t", note: null, status: "open", workstream_id: "w1", source: "manual", source_link: null,
  external_ref: null, sort_key: 1, created_at: "", updated_at: "", status_changed_at: "2026-01-01T00:00:00Z",
  closed_at: null, person_ids: [], tag_ids: [], ...o,
});
const view = (o: Partial<ViewDef> = {}): ViewDef => ({
  id: "v", name: "v", workstream_ids: [], person_ids: [], tag_ids: [], tag_match: "any", show_closed: true, is_system: false, ...o,
});

describe("ordering", () => {
  it("new items go on top", () => {
    expect(nextSortKey(null)).toBe(1);
    expect(nextSortKey(7)).toBe(8);
  });
  it("reorder uses the midpoint of its neighbors", () => {
    expect(reorderKey(10, 4)).toBe(7);
    expect(reorderKey(10, null)).toBe(9);
    expect(reorderKey(null, 4)).toBe(5);
    expect(() => reorderKey(null, null)).toThrow();
  });
});

describe("list order", () => {
  it("open by sort_key desc, closed by closed_at asc after them", () => {
    const rows = [
      item({ id: "c-late", status: "closed", closed_at: "2026-03-01" }),
      item({ id: "o-low", sort_key: 1 }),
      item({ id: "c-early", status: "closed", closed_at: "2026-02-01" }),
      item({ id: "o-high", sort_key: 5 }),
    ];
    expect(selectItems(rows, { view: view() }).map((i) => i.id)).toEqual(["o-high", "o-low", "c-early", "c-late"]);
  });
  it("hides closed when show_closed is false", () => {
    const rows = [item({ id: "o" }), item({ id: "c", status: "closed" })];
    expect(selectItems(rows, { view: view({ show_closed: false }) }).map((i) => i.id)).toEqual(["o"]);
  });
});

describe("view filters", () => {
  const rows = [
    item({ id: "a", workstream_id: "w1", person_ids: ["p1"], tag_ids: ["t1"] }),
    item({ id: "b", workstream_id: "w2", person_ids: ["p1"], tag_ids: ["t1", "t2"] }),
    item({ id: "c", workstream_id: "w2", person_ids: [], tag_ids: ["t2"] }),
  ];
  const ids = (v: Partial<ViewDef>) => selectItems(rows, { view: view(v) }).map((i) => i.id).sort();
  it("empty fields filter nothing", () => expect(ids({})).toEqual(["a", "b", "c"]));
  it("OR within a field", () => expect(ids({ workstream_ids: ["w1", "w2"] })).toEqual(["a", "b", "c"]));
  it("AND across fields", () => expect(ids({ workstream_ids: ["w2"], person_ids: ["p1"] })).toEqual(["b"]));
  it("tag_match any vs all", () => {
    expect(ids({ tag_ids: ["t1", "t2"], tag_match: "any" })).toEqual(["a", "b", "c"]);
    expect(ids({ tag_ids: ["t1", "t2"], tag_match: "all" })).toEqual(["b"]);
  });
  it("From Claude shows only claude items", () => {
    const r = [item({ id: "m" }), item({ id: "k", source: "claude" })];
    expect(selectItems(r, { view: view({ id: VIEW_FROM_CLAUDE, is_system: true }) }).map((i) => i.id)).toEqual(["k"]);
  });
  it("Archive shows resolved and cancelled, newest first", () => {
    const r = [
      item({ id: "o" }),
      item({ id: "old", status: "resolved", status_changed_at: "2026-01-01" }),
      item({ id: "new", status: "cancelled", status_changed_at: "2026-02-01" }),
    ];
    expect(selectItems(r, { view: view({ id: VIEW_ARCHIVE, is_system: true }) }).map((i) => i.id)).toEqual(["new", "old"]);
  });
  it("text search matches title or note, case-insensitive", () => {
    const r = [item({ id: "a", title: "Send Ava notes" }), item({ id: "b", note: "ping AVA" }), item({ id: "c" })];
    expect(selectItems(r, { q: "ava" }).map((i) => i.id).sort()).toEqual(["a", "b"]);
  });
  it("matches Arabic text", () => {
    expect(selectItems([item({ title: "مراجعة العقد" })], { q: "العقد" })).toHaveLength(1);
  });
});

import { groupItems } from "../src/worker/domain/group";
import { applyFilter, searchItems } from "../src/worker/domain/views";

describe("applyFilter (temporary filter chips)", () => {
  const rows = [
    item({ id: "a", workstream_id: "w1", person_ids: ["p1"], tag_ids: ["t1"] }),
    item({ id: "b", workstream_id: "w2", person_ids: ["p1", "p2"], tag_ids: ["t1", "t2"] }),
    item({ id: "c", workstream_id: "w2", tag_ids: [] }),
  ];
  const f = (o: object) => applyFilter(rows, { workstream_ids: [], person_ids: [], tag_ids: [], tag_match: "any", ...o }).map((i) => i.id);
  it("empty filter keeps everything, in order", () => expect(f({})).toEqual(["a", "b", "c"]));
  it("OR within a field, AND across fields", () => {
    expect(f({ workstream_ids: ["w1", "w2"] })).toEqual(["a", "b", "c"]);
    expect(f({ workstream_ids: ["w2"], person_ids: ["p1"] })).toEqual(["b"]);
  });
  it("tag any vs all", () => {
    expect(f({ tag_ids: ["t1", "t2"], tag_match: "any" })).toEqual(["a", "b"]);
    expect(f({ tag_ids: ["t1", "t2"], tag_match: "all" })).toEqual(["b"]);
  });
});

describe("searchItems", () => {
  const names = { person: (id: string) => ({ p1: "Ava" })[id], tag: (id: string) => ({ t1: "waiting" })[id] };
  const rows = [
    item({ id: "title", title: "Call the bank" }),
    item({ id: "note", note: "ask about FEES" }),
    item({ id: "person", person_ids: ["p1"] }),
    item({ id: "tag", tag_ids: ["t1"] }),
    item({ id: "none" }),
  ];
  const s = (q: string) => searchItems(rows, q, names).map((i) => i.id);
  it("matches title, note, person names and tag names, case-insensitively", () => {
    expect(s("BANK")).toEqual(["title"]);
    expect(s("fees")).toEqual(["note"]);
    expect(s("ava")).toEqual(["person"]);
    expect(s("wait")).toEqual(["tag"]);
  });
  it("blank query keeps everything", () => expect(s("  ")).toHaveLength(5));
  it("finds Arabic person names", () => {
    const r = searchItems([item({ person_ids: ["p9"] })], "ليلى", { person: () => "ليلى", tag: () => undefined });
    expect(r).toHaveLength(1);
  });
});

describe("groupItems", () => {
  const ref = {
    workstreams: [
      { id: "w2", name: "Mobile", color: "#111111", sort_order: 2 },
      { id: "w1", name: "Platform", color: "#222222", sort_order: 1 },
    ],
    people: [{ id: "p2", name: "Zed" }, { id: "p1", name: "Ava" }],
    tags: [{ id: "t1", name: "waiting", color: null }],
  };
  const rows = [
    item({ id: "open1", workstream_id: "w2", person_ids: ["p1", "p2"], tag_ids: ["t1"] }),
    item({ id: "open2", workstream_id: "w1", person_ids: [] }),
    item({ id: "closed1", status: "closed", workstream_id: "w2", person_ids: ["p1"] }),
  ];
  it("none returns one unlabelled section with the same order", () => {
    const g = groupItems(rows, "none", ref);
    expect(g).toHaveLength(1);
    expect(g[0].items.map((i) => i.id)).toEqual(["open1", "open2", "closed1"]);
  });
  it("workstream sections follow the workstream order and keep item order inside", () => {
    const g = groupItems(rows, "workstream", ref);
    expect(g.map((x) => x.label)).toEqual(["Platform", "Mobile"]);
    expect(g[1].items.map((i) => i.id)).toEqual(["open1", "closed1"]);
    expect(g[0].color).toBe("#222222");
  });
  it("person: sorted by name, multi-person items repeat, no-person section last", () => {
    const g = groupItems(rows, "person", ref);
    expect(g.map((x) => x.label)).toEqual(["Ava", "Zed", "No person"]);
    expect(g[0].items.map((i) => i.id)).toEqual(["open1", "closed1"]);
    expect(g[1].items.map((i) => i.id)).toEqual(["open1"]);
    expect(g[2].items.map((i) => i.id)).toEqual(["open2"]);
  });
  it("tag: labels carry a # and untagged items go last", () => {
    const g = groupItems(rows, "tag", ref);
    expect(g.map((x) => x.label)).toEqual(["#waiting", "No tag"]);
  });
  it("omits empty sections", () => {
    expect(groupItems([rows[1]], "workstream", ref).map((x) => x.label)).toEqual(["Platform"]);
  });
});
