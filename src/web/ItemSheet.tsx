import { useState } from "react";
import { api } from "./api";
import type { Item, Reference } from "./types";
import { Button, Chip, Field, Sheet, guard, inputClass } from "./ui";

export default function ItemSheet({ item, reference: ref, onClose, onSaved }: {
  item: Item; reference: Reference; onClose: () => void; onSaved: () => void;
}) {
  const tagName = (id: string) => ref.tags.find((t) => t.id === id)?.name ?? "";
  const [title, setTitle] = useState(item.title);
  const [note, setNote] = useState(item.note ?? "");
  const [workstream, setWorkstream] = useState(item.workstream_id);
  const [people, setPeople] = useState<string[]>(item.person_ids);
  const [tags, setTags] = useState(item.tag_ids.map(tagName).join(", "));
  const [busy, setBusy] = useState(false);

  const toggle = (id: string) => setPeople((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  async function save() {
    setBusy(true);
    try {
      await api("PATCH", `/api/items/${item.id}`, {
        title, note: note.trim() ? note : null, workstream_id: workstream, person_ids: people,
        tags: tags.split(/[,،]/).map((t) => t.trim().replace(/^#/, "")).filter(Boolean),
      });
      window.dispatchEvent(new Event("todo:ref-stale"));
      onSaved();
    } finally {
      setBusy(false);
    }
  }

  const link = item.source_link && /^https?:\/\//i.test(item.source_link) ? item.source_link : null;

  return (
    <Sheet title="Edit item" onClose={onClose}>
      <div className="space-y-3">
        <Field label="Title">
          <input dir="auto" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
        </Field>
        <Field label="Note">
          <textarea dir="auto" rows={3} value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </Field>
        <Field label="Workstream">
          <select value={workstream} onChange={(e) => setWorkstream(e.target.value)} className={inputClass}>
            {ref.workstreams.filter((w) => !w.archived || w.id === workstream).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </Field>
        {ref.people.length > 0 && (
          <Field label="People">
            <div className="flex flex-wrap gap-2">
              {ref.people.map((p) => <Chip key={p.id} on={people.includes(p.id)} onClick={() => toggle(p.id)}>{p.name}</Chip>)}
            </div>
          </Field>
        )}
        <Field label="Tags (comma separated)">
          <input dir="auto" list="tag-suggestions" value={tags} onChange={(e) => setTags(e.target.value)} className={inputClass} />
          <datalist id="tag-suggestions">{ref.tags.map((t) => <option key={t.id} value={t.name} />)}</datalist>
        </Field>
        <p className="text-xs text-slate-500">
          Status: {item.status} · Source: {item.source}
          {item.source_link && (<> · {link ? <a href={link} target="_blank" rel="noreferrer noopener" className="text-accent underline">source link</a> : <span dir="auto">{item.source_link}</span>}</>)}
        </p>
        <div className="flex justify-end gap-2 pt-1">
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" disabled={busy || !title.trim()} onClick={() => guard(save())}>Save</Button>
        </div>
      </div>
    </Sheet>
  );
}
