import { useState } from "react";
import { EMPTY_FILTER, isFilterEmpty, type Filter } from "../worker/domain/views";
import type { Reference } from "./types";
import { Button, Chip, Field, Sheet, guard, inputClass } from "./ui";

const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

export default function FilterSheet({ reference: ref, filter, onChange, onClose, onSaveView }: {
  reference: Reference;
  filter: Filter;
  onChange: (f: Filter) => void;
  onClose: () => void;
  onSaveView: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const empty = isFilterEmpty(filter);
  return (
    <Sheet title="Filter" onClose={onClose}>
      <div className="space-y-3">
        <Field label="Workstream">
          <div className="flex flex-wrap gap-2">
            {ref.workstreams.filter((w) => !w.archived).map((w) => (
              <Chip key={w.id} color={w.color} on={filter.workstream_ids.includes(w.id)} onClick={() => onChange({ ...filter, workstream_ids: toggle(filter.workstream_ids, w.id) })}>{w.name}</Chip>
            ))}
          </div>
        </Field>
        {ref.people.length > 0 && (
          <Field label="People">
            <div className="flex flex-wrap gap-2">
              {ref.people.map((p) => <Chip key={p.id} on={filter.person_ids.includes(p.id)} onClick={() => onChange({ ...filter, person_ids: toggle(filter.person_ids, p.id) })}>{p.name}</Chip>)}
            </div>
          </Field>
        )}
        {ref.tags.length > 0 && (
          <Field label="Tags">
            <div className="flex flex-wrap gap-2">
              {ref.tags.map((t) => <Chip key={t.id} on={filter.tag_ids.includes(t.id)} onClick={() => onChange({ ...filter, tag_ids: toggle(filter.tag_ids, t.id) })}>#{t.name}</Chip>)}
            </div>
            <div className="mt-2 flex gap-4 text-sm">
              {(["any", "all"] as const).map((m) => (
                <label key={m} className="flex items-center gap-1">
                  <input type="radio" name="filter_tag_match" checked={filter.tag_match === m} onChange={() => onChange({ ...filter, tag_match: m })} /> Match {m}
                </label>
              ))}
            </div>
          </Field>
        )}
        {!empty && (
          <div className="space-y-2 border-t border-slate-200 pt-3">
            <Field label="Save these filters as a view">
              <div className="flex gap-2">
                <input dir="auto" placeholder="View name" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
                <Button disabled={!name.trim()} onClick={() => guard(onSaveView(name.trim()).then(() => setName("")))}>Save</Button>
              </div>
            </Field>
            <p className="text-xs text-slate-500">The current view's own filters are not included.</p>
          </div>
        )}
        <div className="flex justify-between pt-1">
          <Button disabled={empty} onClick={() => onChange(EMPTY_FILTER)}>Clear</Button>
          <Button kind="primary" onClick={onClose}>Done</Button>
        </div>
      </div>
    </Sheet>
  );
}
