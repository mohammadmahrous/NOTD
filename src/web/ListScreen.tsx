import { useCallback, useEffect, useRef, useState, type FormEvent, type PointerEvent } from "react";
import { api } from "./api";
import FilterSheet from "./FilterSheet";
import ItemSheet from "./ItemSheet";
import { resolveQuickAdd, type Resolved } from "./quickadd";
import { ARCHIVE_VIEW_ID, type Item, type Reference, type View } from "./types";
import { Button, CheckIcon, DotsIcon, FilterIcon, GearIcon, GripIcon, SearchIcon, guard, inputClass, notify } from "./ui";
import { reorderKey } from "../worker/domain/ordering";
import { groupItems, isGroupBy, type GroupBy } from "../worker/domain/group";
import { applyFilter, compareItems, EMPTY_FILTER, isFilterEmpty, searchItems, VIEW_ALL, VIEW_FROM_CLAUDE, type Filter } from "../worker/domain/views";

const readGroup = (viewId: string): GroupBy => {
  const v = localStorage.getItem(`group:${viewId}`);
  return isGroupBy(v) ? v : "none";
};
const WS_TAB = "ws:";
const initials = (name: string) => [...name.trim()].slice(0, 2).join("").toUpperCase();

type Drag = { id: string; group: string; startY: number; mids: number[]; openIds: string[]; idx: number; target: number };
const GROUP_LABELS: Record<GroupBy, string> = { none: "No grouping", workstream: "Workstream", person: "Person", tag: "Tag" };

export default function ListScreen({ reference: ref, onSettings }: { reference: Reference; onSettings: () => void }) {
  // "From Claude" stays available to the API and MCP, but has no tab here.
  const views = ref.views.filter((v) => v.id !== VIEW_FROM_CLAUDE);
  // Tabs: All, one button per workstream, saved views, Archive. A workstream button is "All" narrowed to that workstream.
  const liveWs = ref.workstreams.filter((w) => !w.archived);
  const allView = views.find((v) => v.id === VIEW_ALL) ?? views[0];
  const tabs: { id: string; name: string }[] = [
    { id: allView.id, name: allView.name },
    ...views.filter((v) => v.id !== allView.id && v.id !== ARCHIVE_VIEW_ID).map((v) => ({ id: v.id, name: v.name })),
    ...views.filter((v) => v.id === ARCHIVE_VIEW_ID).map((v) => ({ id: v.id, name: v.name })),
  ];
  const [viewId, setViewId] = useState(() => {
    const saved = localStorage.getItem("view");
    return tabs.some((t) => t.id === saved) ? saved! : allView.id;
  });
  const wsId = viewId.startsWith(WS_TAB) ? viewId.slice(WS_TAB.length) : null;
  const baseView = wsId || !views.some((v) => v.id === viewId) ? allView : views.find((v) => v.id === viewId)!;
  const view = wsId ? { ...baseView, workstream_ids: [wsId] } : baseView;
  const isArchive = view.id === ARCHIVE_VIEW_ID;
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [filter, setFilter] = useState<Filter>(EMPTY_FILTER);
  const [filterOpen, setFilterOpen] = useState(false);
  const [groupBy, setGroupByState] = useState<GroupBy>(() => readGroup(viewId));
  const [items, setItems] = useState<Item[]>([]);
  const [openCounts, setOpenCounts] = useState<Record<string, number>>({});
  const [editing, setEditing] = useState<Item | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [dragView, setDragView] = useState<{ id: string; group: string; dy: number; target: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  const rowEls = useRef(new Map<string, HTMLLIElement>());

  const reload = useCallback(async () => {
    const r = await api<{ items: Item[] }>("GET", `/api/items?view_id=${encodeURIComponent(view.id)}`);
    setItems(r.items);
    // Open counts on the workstream buttons always come from "All", whichever tab is showing.
    const all = view.id === allView.id ? r : await api<{ items: Item[] }>("GET", `/api/items?view_id=${encodeURIComponent(allView.id)}`);
    const counts: Record<string, number> = {};
    for (const i of all.items) if (i.status === "open") counts[i.workstream_id] = (counts[i.workstream_id] ?? 0) + 1;
    setOpenCounts(counts);
  }, [view.id, allView.id]);

  useEffect(() => {
    guard(reload());
  }, [reload]);

  const pickView = (id: string) => {
    localStorage.setItem("view", id);
    setViewId(id);
    // Search and Filter are temporary; Group By is remembered per view.
    setSearch("");
    setSearchOpen(false);
    setFilter(EMPTY_FILTER);
    setGroupByState(readGroup(id));
    setMenuFor(null);
  };
  const setGroupBy = (g: GroupBy) => {
    localStorage.setItem(`group:${viewId}`, g);
    setGroupByState(g);
  };

  const ws = (id: string) => ref.workstreams.find((w) => w.id === id);
  const effectiveFilter: Filter = wsId ? { ...filter, workstream_ids: [wsId] } : filter;
  const shown = searchItems(applyFilter(items, effectiveFilter), search, {
    person: (id) => ref.people.find((p) => p.id === id)?.name,
    tag: (id) => ref.tags.find((t) => t.id === id)?.name,
  });
  const groups = groupItems(shown, groupBy, ref);
  const narrowed = !!search.trim() || !isFilterEmpty(filter);
  const closedItems = items.filter((i) => i.status === "closed" && (!wsId || i.workstream_id === wsId));
  const closedCount = closedItems.length;

  async function setStatus(item: Item, status: "open" | "closed" | "resolved" | "cancelled") {
    setMenuFor(null);
    // Optimistic: apply locally with the same ordering rules as the server, then reconcile.
    setItems((prev) =>
      prev
        .map((i) => (i.id === item.id ? { ...i, status, closed_at: status === "closed" ? new Date().toISOString() : status === "resolved" ? i.closed_at : null } : i))
        .filter((i) => isArchive || i.id !== item.id || status === "open" || status === "closed")
        .sort(compareItems),
    );
    try {
      await api("POST", `/api/items/${item.id}/status`, { status });
    } catch (e) {
      notify((e as Error).message);
    } finally {
      guard(reload());
    }
  }

  async function resolveClosed() {
    let count: number;
    if (wsId) {
      // A workstream button covers part of "All", so resolve only that workstream's closed items.
      for (const i of closedItems) await api("POST", `/api/items/${i.id}/status`, { status: "resolved" });
      count = closedItems.length;
    } else {
      count = (await api<{ count: number }>("POST", `/api/views/${view.id}/resolve-closed`)).count;
    }
    notify(`Resolved ${count} item${count === 1 ? "" : "s"}.`);
    await reload();
  }

  // ---- drag to reorder (pointer events, so it works with touch) ----
  function onHandleDown(e: PointerEvent<HTMLButtonElement>, id: string, group: string, openIds: string[]) {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const mids = openIds.map((oid) => {
      const r = rowEls.current.get(`${group}|${oid}`)!.getBoundingClientRect();
      return r.top + r.height / 2;
    });
    const idx = openIds.indexOf(id);
    drag.current = { id, group, startY: e.clientY, mids, openIds, idx, target: idx };
    setDragView({ id, group, dy: 0, target: idx });
  }
  function onHandleMove(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.startY;
    const center = d.mids[d.idx] + dy;
    d.target = d.mids.filter((m, i) => i !== d.idx && m < center).length;
    setDragView({ id: d.id, group: d.group, dy, target: d.target });
  }
  function onHandleUp() {
    const d = drag.current;
    drag.current = null;
    setDragView(null);
    if (!d || d.target === d.idx) return;
    const order = d.openIds.filter((x) => x !== d.id);
    order.splice(d.target, 0, d.id);
    const pos = order.indexOf(d.id);
    const above = order[pos - 1] ?? null;
    const below = order[pos + 1] ?? null;
    const key = (id: string | null) => (id ? items.find((i) => i.id === id)!.sort_key : null);
    const newKey = reorderKey(key(above), key(below));
    setItems((prev) => prev.map((i) => (i.id === d.id ? { ...i, sort_key: newKey } : i)).sort(compareItems));
    guard(
      api("POST", `/api/items/${d.id}/reorder`, { before_id: above ?? undefined, after_id: below ?? undefined }).finally(() => reload()),
    );
  }

  const dropLine = (group: string, openIds: string[], id: string) => {
    if (!dragView || dragView.group !== group) return "";
    const order = openIds.filter((x) => x !== dragView.id);
    const j = order.indexOf(id);
    if (j === -1) return "";
    if (dragView.target === j) return "shadow-[inset_0_2px_0_var(--color-accent)]";
    if (dragView.target === order.length && j === order.length - 1) return "shadow-[inset_0_-2px_0_var(--color-accent)]";
    return "";
  };

  return (
    <div className="mx-auto min-h-dvh max-w-xl pb-24" onClick={() => menuFor && setMenuFor(null)}>
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="flex items-center gap-2 px-3 pt-2">
          <nav className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto pb-2" aria-label="Views">
            {tabs.map((t) => (
              <button key={t.id} type="button" onClick={() => pickView(t.id)} aria-current={t.id === viewId} dir="auto"
                className={`flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-sm ${t.id === viewId ? "bg-accent text-white" : "text-slate-600"}`}>
                {t.name}
              </button>
            ))}
          </nav>
          <button type="button" onClick={onSettings} aria-label="Settings" className="mb-2 shrink-0 p-1 text-slate-500"><GearIcon /></button>
        </div>
        {/* One two-line button per workstream, always on screen: name, then (open count). */}
        <nav className="flex gap-1 px-2 pb-2" aria-label="Workstreams">
          {liveWs.map((w) => {
            const on = viewId === WS_TAB + w.id;
            return (
              <button key={w.id} type="button" onClick={() => pickView(WS_TAB + w.id)} aria-current={on} dir="auto"
                style={{ borderBottom: `3px solid ${w.color}` }}
                className={`flex min-w-0 flex-1 flex-col items-center justify-between rounded-t-lg px-0.5 py-1 leading-tight ${on ? "bg-accent text-white" : "bg-slate-100 text-slate-700"}`}>
                <span className="w-full break-words text-center text-sm font-medium">{w.name}</span>
                <span className="text-sm">({openCounts[w.id] ?? 0})</span>
              </button>
            );
          })}
        </nav>
        {!isArchive && <QuickAdd reference={ref} view={view} onAdded={reload} />}
        <div className="flex items-center gap-2 px-3 pb-2">
          <button type="button" onClick={() => { if (searchOpen) setSearch(""); setSearchOpen(!searchOpen); }} aria-label="Search" aria-pressed={searchOpen}
            className={`rounded-lg p-1.5 ${searchOpen || search ? "text-accent" : "text-slate-500"}`}><SearchIcon /></button>
          <button type="button" onClick={() => setFilterOpen(true)} aria-label="Filter"
            className={`flex items-center gap-1 rounded-lg p-1.5 text-sm ${isFilterEmpty(filter) ? "text-slate-500" : "text-accent"}`}>
            <FilterIcon />{!isFilterEmpty(filter) && <span>{filter.workstream_ids.length + filter.person_ids.length + filter.tag_ids.length}</span>}
          </button>
          <select aria-label="Group by" value={groupBy} onChange={(e) => isGroupBy(e.target.value) && setGroupBy(e.target.value)}
            className={`rounded-lg bg-transparent py-1 text-sm ${groupBy === "none" ? "text-slate-500" : "text-accent"}`}>
            {(Object.keys(GROUP_LABELS) as GroupBy[]).map((g) => <option key={g} value={g}>{g === "none" ? "Group by" : GROUP_LABELS[g]}</option>)}
          </select>
          <div className="flex-1" />
          {!isArchive && closedCount > 0 && <Button onClick={() => guard(resolveClosed())}>Resolve closed ({closedCount})</Button>}
        </div>
        {searchOpen && (
          <div className="px-3 pb-3">
            <input type="search" dir="auto" autoFocus placeholder="Search title, note, people, tags" aria-label="Search" value={search}
              onChange={(e) => setSearch(e.target.value)} className={inputClass} />
          </div>
        )}
      </header>

      {groups.map((group) => {
        const openIds = group.items.filter((i) => i.status === "open").map((i) => i.id);
        return (
      <section key={group.key}>
        {groupBy !== "none" && (
          <h2 dir="auto" className="flex items-center gap-2 bg-slate-50 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
            {group.color && <span className="inline-block size-2.5 rounded-full" style={{ background: group.color }} />}
            <span>{group.label}</span>
            <span className="font-normal">{group.items.length}</span>
          </h2>
        )}
      <ul>
        {group.items.map((item) => {
          const w = ws(item.workstream_id);
          const closed = item.status === "closed";
          const rowKey = `${group.key}|${item.id}`;
          const dragging = dragView?.id === item.id && dragView.group === group.key;
          return (
            <li key={item.id}
              ref={(el) => { if (el) rowEls.current.set(rowKey, el); else rowEls.current.delete(rowKey); }}
              style={{
                // The whole row is shaded with its workstream color; closed and archived rows are lighter.
                background: w ? `${w.color}${closed || isArchive ? "17" : "2b"}` : undefined,
                ...(dragging ? { transform: `translateY(${dragView!.dy}px)`, position: "relative", zIndex: 10 } : {}),
              }}
              className={`flex items-start gap-3 border-b-2 border-white px-3 py-3 ${dragging ? "shadow-lg" : ""} ${dropLine(group.key, openIds, item.id)}`}>
              {isArchive ? (
                <span className="mt-1 w-16 shrink-0 text-xs text-slate-500">{item.status}</span>
              ) : (
                <button type="button" onClick={() => guard(setStatus(item, closed ? "open" : "closed"))}
                  aria-label={closed ? "Reopen" : "Close"} aria-pressed={closed}
                  className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border-2 ${closed ? "border-slate-400 bg-slate-400 text-white" : "border-accent"}`}>
                  {closed && <CheckIcon />}
                </button>
              )}
              <div className="min-w-0 flex-1" onClick={() => setEditing(item)}>
                <div dir="auto" className={`break-words ${closed || isArchive ? "text-slate-500" : ""} ${closed ? "line-through" : ""}`}>
                  {item.title}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                  {groupBy !== "workstream" && <span dir="auto">{w?.name}</span>}
                  {item.person_ids.map((pid) => {
                    const p = ref.people.find((x) => x.id === pid);
                    return p && <span key={pid} dir="auto" title={p.name} className="rounded-full bg-white/70 px-1.5 py-0.5">{initials(p.name)}</span>;
                  })}
                  {item.tag_ids.map((tid) => {
                    const t = ref.tags.find((x) => x.id === tid);
                    return t && <span key={tid} dir="auto">#{t.name}</span>;
                  })}
                </div>
              </div>
              {isArchive ? (
                <Button onClick={() => guard(setStatus(item, "open"))}>Restore</Button>
              ) : (
                <>
                  <div className="relative">
                    <button type="button" aria-label="Item menu" onClick={(e) => { e.stopPropagation(); setMenuFor(menuFor === rowKey ? null : rowKey); }} className="p-1 text-slate-500"><DotsIcon /></button>
                    {menuFor === rowKey && (
                      <div role="menu" className="absolute right-0 z-30 mt-1 w-32 overflow-hidden rounded-lg border border-slate-200 bg-white text-sm shadow-lg">
                        <button role="menuitem" className="block w-full px-3 py-2 text-left" onClick={() => { setMenuFor(null); setEditing(item); }}>Edit</button>
                        {closed && <button role="menuitem" className="block w-full px-3 py-2 text-left" onClick={() => guard(setStatus(item, "resolved"))}>Resolve</button>}
                        <button role="menuitem" className="block w-full px-3 py-2 text-left text-red-600" onClick={() => guard(setStatus(item, "cancelled"))}>Cancel</button>
                      </div>
                    )}
                  </div>
                  {item.status === "open" && (
                    <button type="button" aria-label="Drag to reorder" onPointerDown={(e) => onHandleDown(e, item.id, group.key, openIds)} onPointerMove={onHandleMove}
                      onPointerUp={onHandleUp} onPointerCancel={onHandleUp} style={{ touchAction: "none" }} className="cursor-grab p-1 text-slate-400"><GripIcon /></button>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
      </section>
        );
      })}
      {narrowed && items.length > 0 && shown.length === 0 && <p className="px-3 py-6 text-center text-sm text-slate-500">No matches.</p>}

      {filterOpen && (
        <FilterSheet reference={ref} filter={filter} onChange={setFilter} onClose={() => setFilterOpen(false)}
          onSaveView={async (name) => {
            await api("POST", "/api/views", { ...filter, name, show_closed: true });
            window.dispatchEvent(new Event("todo:ref-stale"));
            notify(`Saved view "${name}".`);
          }} />
      )}
      {editing && <ItemSheet item={editing} reference={ref} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); guard(reload()); }} />}
    </div>
  );
}

function QuickAdd({ reference: ref, view, onAdded }: { reference: Reference; view: View; onAdded: () => Promise<void> }) {
  const [text, setText] = useState("");
  const [pending, setPending] = useState<Resolved | null>(null);
  const [error, setError] = useState("");

  async function create(r: Resolved, extraPeople: string[]) {
    await api("POST", "/api/items", { title: r.title, workstream_id: r.workstream_id, person_ids: [...r.person_ids, ...extraPeople], tags: r.tags });
    if (view && view.workstream_ids.length && !view.workstream_ids.includes(r.workstream_id)) {
      notify(`Added to ${ref.workstreams.find((w) => w.id === r.workstream_id)?.name}.`);
    }
    setText("");
    setPending(null);
    await onAdded();
    // Reference data may have gained tags.
    window.dispatchEvent(new Event("todo:ref-stale"));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const r = resolveQuickAdd(text, ref, view);
    if (r.errors.length) return setError(r.errors[0]);
    if (r.unknownPeople.length) return setPending(r);
    await guard(create(r, []));
  }

  async function addPeopleAndCreate() {
    if (!pending) return;
    const ids: string[] = [];
    for (const name of pending.unknownPeople) {
      const p = await api<{ id: string }>("POST", "/api/people", { name });
      ids.push(p.id);
    }
    await create(pending, ids);
    window.dispatchEvent(new Event("todo:ref-stale"));
  }

  return (
    <form onSubmit={submit} className="px-3 pb-3">
      <input dir="auto" value={text} onChange={(e) => { setText(e.target.value); setPending(null); setError(""); }}
        placeholder="Add a to-do   +workstream @person #tag" aria-label="Quick add" enterKeyHint="done" className={inputClass} />
      {error && <p role="alert" className="mt-1 text-sm text-red-600">{error}</p>}
      {pending && (
        <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <span dir="auto">Unknown person{pending.unknownPeople.length > 1 ? "s" : ""}: {pending.unknownPeople.map((n) => `@${n}`).join(", ")}. Add?</span>
          <Button kind="primary" onClick={() => guard(addPeopleAndCreate())}>Add and continue</Button>
          <Button onClick={() => setPending(null)}>Cancel</Button>
        </div>
      )}
    </form>
  );
}
