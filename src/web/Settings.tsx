import { useEffect, useState, type ReactNode } from "react";
import { api } from "./api";
import type { Reference, TokenInfo, View } from "./types";
import { Button, Chip, Field, guard, inputClass, notify } from "./ui";

type Props = { reference: Reference; reload: () => Promise<void>; onBack: () => void };

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="border-b border-slate-200 px-3 py-4">
    <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">{title}</h2>
    <div className="space-y-2">{children}</div>
  </section>
);

export default function Settings({ reference: ref, reload, onBack }: Props) {
  const run = (p: Promise<unknown>) => guard(p.then(reload));
  return (
    <div className="mx-auto min-h-dvh max-w-xl pb-16">
      <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-slate-200 bg-white/95 px-3 py-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <Button onClick={onBack}>Back</Button>
        <h1 className="text-lg font-semibold">Settings</h1>
      </header>
      <Workstreams ref_={ref} run={run} />
      <People ref_={ref} run={run} />
      <Tags ref_={ref} run={run} />
      <Views ref_={ref} run={run} />
      <Tokens />
    </div>
  );
}

type Sub = { ref_: Reference; run: (p: Promise<unknown>) => Promise<unknown> };

function Workstreams({ ref_, run }: Sub) {
  const [name, setName] = useState("");
  const [color, setColor] = useState("#0ea5e9");
  return (
    <Section title="Workstreams">
      {ref_.workstreams.map((w) => (
        <div key={w.id} className="flex items-center gap-2">
          <input type="color" aria-label={`${w.name} color`} defaultValue={w.color} onBlur={(e) => e.target.value !== w.color && run(api("PATCH", `/api/workstreams/${w.id}`, { color: e.target.value }))} className="size-9 shrink-0 rounded" />
          <input dir="auto" aria-label="Workstream name" defaultValue={w.name} onBlur={(e) => e.target.value.trim() && e.target.value !== w.name && run(api("PATCH", `/api/workstreams/${w.id}`, { name: e.target.value }))} className={inputClass} />
          <label className="flex shrink-0 items-center gap-1 text-sm">
            <input type="checkbox" checked={w.archived} disabled={w.is_default} onChange={(e) => run(api("PATCH", `/api/workstreams/${w.id}`, { archived: e.target.checked }))} /> Archived
          </label>
          <Button kind="danger" disabled={w.is_default} aria-label={`Delete ${w.name}`} onClick={() => run(api("DELETE", `/api/workstreams/${w.id}`))}>Delete</Button>
        </div>
      ))}
      <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) run(api("POST", "/api/workstreams", { name, color }).then(() => setName(""))); }}>
        <input type="color" aria-label="New workstream color" value={color} onChange={(e) => setColor(e.target.value)} className="size-9 shrink-0 rounded" />
        <input dir="auto" placeholder="New workstream" aria-label="New workstream name" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
        <Button type="submit" kind="primary">Add</Button>
      </form>
    </Section>
  );
}

function People({ ref_, run }: Sub) {
  const [name, setName] = useState("");
  const [aliases, setAliases] = useState("");
  const split = (s: string) => s.split(/[,،]/).map((x) => x.trim()).filter(Boolean);
  return (
    <Section title="People">
      {ref_.people.map((p) => (
        <div key={p.id} className="flex items-center gap-2">
          <input dir="auto" aria-label="Person name" defaultValue={p.name} onBlur={(e) => e.target.value.trim() && e.target.value !== p.name && run(api("PATCH", `/api/people/${p.id}`, { name: e.target.value }))} className={inputClass} />
          <input dir="auto" aria-label={`Aliases for ${p.name}`} placeholder="aliases, comma separated" defaultValue={p.aliases.join(", ")} onBlur={(e) => run(api("PATCH", `/api/people/${p.id}`, { aliases: split(e.target.value) }))} className={inputClass} />
          <Button kind="danger" aria-label={`Delete ${p.name}`} onClick={() => run(api("DELETE", `/api/people/${p.id}`))}>Delete</Button>
        </div>
      ))}
      <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) run(api("POST", "/api/people", { name, aliases: split(aliases) }).then(() => { setName(""); setAliases(""); })); }}>
        <input dir="auto" placeholder="New person" aria-label="New person name" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
        <input dir="auto" placeholder="aliases" aria-label="New person aliases" value={aliases} onChange={(e) => setAliases(e.target.value)} className={inputClass} />
        <Button type="submit" kind="primary">Add</Button>
      </form>
    </Section>
  );
}

function Tags({ ref_, run }: Sub) {
  return (
    <Section title="Tags">
      {ref_.tags.length === 0 && <p className="text-sm text-slate-500">Tags are created when you type them on an item.</p>}
      {ref_.tags.map((t) => (
        <div key={t.id} className="flex items-center gap-2">
          <input dir="auto" aria-label="Tag name" defaultValue={t.name} onBlur={(e) => e.target.value.trim() && e.target.value.trim().toLowerCase() !== t.name && run(api("PATCH", `/api/tags/${t.id}`, { name: e.target.value }))} className={inputClass} />
          <Button kind="danger" aria-label={`Delete ${t.name}`} onClick={() => run(api("DELETE", `/api/tags/${t.id}`))}>Delete</Button>
        </div>
      ))}
    </Section>
  );
}

const toggleIn = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

function Views({ ref_, run }: Sub) {
  const blank = { name: "", workstream_ids: [] as string[], person_ids: [] as string[], tag_ids: [] as string[], tag_match: "any" as "any" | "all", show_closed: true };
  const [form, setForm] = useState(blank);
  const [editId, setEditId] = useState<string | null>(null);
  const custom = ref_.views.filter((v) => !v.is_system);

  const edit = (v: View) => {
    setEditId(v.id);
    setForm({ name: v.name, workstream_ids: v.workstream_ids, person_ids: v.person_ids, tag_ids: v.tag_ids, tag_match: v.tag_match, show_closed: v.show_closed });
  };
  const save = () =>
    run((editId ? api("PATCH", `/api/views/${editId}`, form) : api("POST", "/api/views", form)).then(() => { setForm(blank); setEditId(null); }));

  return (
    <Section title="Views">
      {custom.map((v) => (
        <div key={v.id} className="flex items-center gap-2">
          <span dir="auto" className="flex-1">{v.name}</span>
          <Button onClick={() => edit(v)}>Edit</Button>
          <Button kind="danger" aria-label={`Delete view ${v.name}`} onClick={() => run(api("DELETE", `/api/views/${v.id}`))}>Delete</Button>
        </div>
      ))}
      <div className="space-y-3 rounded-lg border border-slate-200 p-3">
        <p className="text-sm font-medium">{editId ? "Edit view" : "New view"}</p>
        <Field label="Name"><input dir="auto" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} /></Field>
        <Field label="Workstreams (none = all)">
          <div className="flex flex-wrap gap-2">
            {ref_.workstreams.filter((w) => !w.archived).map((w) => <Chip key={w.id} color={w.color} on={form.workstream_ids.includes(w.id)} onClick={() => setForm({ ...form, workstream_ids: toggleIn(form.workstream_ids, w.id) })}>{w.name}</Chip>)}
          </div>
        </Field>
        {ref_.people.length > 0 && (
          <Field label="People (none = all)">
            <div className="flex flex-wrap gap-2">
              {ref_.people.map((p) => <Chip key={p.id} on={form.person_ids.includes(p.id)} onClick={() => setForm({ ...form, person_ids: toggleIn(form.person_ids, p.id) })}>{p.name}</Chip>)}
            </div>
          </Field>
        )}
        {ref_.tags.length > 0 && (
          <Field label="Tags (none = all)">
            <div className="flex flex-wrap gap-2">
              {ref_.tags.map((t) => <Chip key={t.id} on={form.tag_ids.includes(t.id)} onClick={() => setForm({ ...form, tag_ids: toggleIn(form.tag_ids, t.id) })}>#{t.name}</Chip>)}
            </div>
            <div className="mt-2 flex gap-4 text-sm">
              {(["any", "all"] as const).map((m) => (
                <label key={m} className="flex items-center gap-1"><input type="radio" name="tag_match" checked={form.tag_match === m} onChange={() => setForm({ ...form, tag_match: m })} /> Match {m}</label>
              ))}
            </div>
          </Field>
        )}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.show_closed} onChange={(e) => setForm({ ...form, show_closed: e.target.checked })} /> Show closed items</label>
        <div className="flex justify-end gap-2">
          {editId && <Button onClick={() => { setEditId(null); setForm(blank); }}>Cancel</Button>}
          <Button kind="primary" disabled={!form.name.trim()} onClick={save}>{editId ? "Save view" : "Add view"}</Button>
        </div>
      </div>
    </Section>
  );
}

function Tokens() {
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const load = () => guard(api<{ tokens: TokenInfo[] }>("GET", "/api/tokens").then((r) => setTokens(r.tokens)));
  useEffect(() => { load(); }, []);
  return (
    <Section title="Access tokens">
      {tokens.map((t) => (
        <div key={t.id} className="flex items-center gap-2">
          <span dir="auto" className="flex-1">{t.name} <span className="text-xs text-slate-500">· {t.created_at.slice(0, 10)}</span></span>
          <Button kind="danger" aria-label={`Revoke ${t.name}`} onClick={() => guard(api("DELETE", `/api/tokens/${t.id}`).then(load))}>Revoke</Button>
        </div>
      ))}
      <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) guard(api<{ token: string }>("POST", "/api/tokens", { name }).then((r) => { setFresh(r.token); setName(""); return load(); })); }}>
        <input dir="auto" placeholder="Token name, for example iPhone" aria-label="New token name" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
        <Button type="submit" kind="primary">Create</Button>
      </form>
      {fresh && (
        <div className="rounded-lg border border-amber-300 p-3 text-sm">
          <p className="mb-1 font-medium">Copy this token now. It is shown only once.</p>
          <code className="block break-all select-all">{fresh}</code>
          <div className="mt-2 flex gap-2">
            <Button onClick={() => navigator.clipboard.writeText(fresh).then(() => notify("Copied."))}>Copy</Button>
            <Button onClick={() => setFresh(null)}>Done</Button>
          </div>
        </div>
      )}
    </Section>
  );
}
