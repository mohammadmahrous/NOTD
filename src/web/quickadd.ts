// Quick-add parsing: "Send notes +Mobile @Ava #waiting" (SPEC section 8). Pure.
import type { Person, Reference, View, Workstream } from "./types";

export type Parsed = { title: string; workstream: string[]; people: string[]; tags: string[] };

export function parseQuickAdd(input: string): Parsed {
  const out: Parsed = { title: "", workstream: [], people: [], tags: [] };
  const rest = input.replace(/(^|\s)([+@#])(\S+)/g, (_m, lead: string, sigil: string, word: string) => {
    (sigil === "+" ? out.workstream : sigil === "@" ? out.people : out.tags).push(word);
    return lead;
  });
  out.title = rest.replace(/\s+/g, " ").trim();
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");

export function matchWorkstream(token: string, list: Workstream[]): Workstream | null {
  const t = norm(token);
  const live = list.filter((w) => !w.archived);
  const exact = live.find((w) => norm(w.name) === t);
  if (exact) return exact;
  const prefix = live.filter((w) => norm(w.name).startsWith(t));
  return prefix.length === 1 ? prefix[0] : null;
}

export function matchPerson(token: string, list: Person[]): Person | null {
  const t = norm(token);
  return list.find((p) => norm(p.name) === t || p.aliases.some((a) => norm(a) === t)) ?? null;
}

export type Resolved = {
  title: string;
  workstream_id: string;
  person_ids: string[];
  tags: string[];
  unknownPeople: string[];
  errors: string[];
};

export function resolveQuickAdd(input: string, ref: Reference, view: View | undefined): Resolved {
  const p = parseQuickAdd(input);
  const errors: string[] = [];
  const def = ref.workstreams.find((w) => w.is_default)!;
  let workstream_id: string;
  if (p.workstream.length) {
    const ws = matchWorkstream(p.workstream[0], ref.workstreams);
    if (!ws) errors.push(`Unknown workstream "+${p.workstream[0]}".`);
    workstream_id = ws?.id ?? def.id;
  } else if (view && view.workstream_ids.length === 1) {
    workstream_id = view.workstream_ids[0];
  } else {
    workstream_id = def.id;
  }
  const person_ids: string[] = [];
  const unknownPeople: string[] = [];
  for (const token of p.people) {
    const person = matchPerson(token, ref.people);
    if (!person) unknownPeople.push(token);
    else if (!person_ids.includes(person.id)) person_ids.push(person.id);
  }
  if (!p.title) errors.push("Type a title.");
  return { title: p.title, workstream_id, person_ids, tags: p.tags, unknownPeople, errors };
}
