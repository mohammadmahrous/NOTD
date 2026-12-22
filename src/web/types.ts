import type { ItemRow } from "../worker/domain/views";

export type Item = ItemRow;
export type Workstream = { id: string; name: string; color: string; sort_order: number; is_default: boolean; archived: boolean };
export type Person = { id: string; name: string; aliases: string[]; created_at: string };
export type Tag = { id: string; name: string; color: string | null };
export type View = {
  id: string; name: string; workstream_ids: string[]; person_ids: string[]; tag_ids: string[];
  tag_match: "any" | "all"; show_closed: boolean; is_system: boolean; sort_order: number;
};
export type Reference = { workstreams: Workstream[]; people: Person[]; tags: Tag[]; views: View[] };
export type TokenInfo = { id: string; name: string; created_at: string };

export const ARCHIVE_VIEW_ID = "01VW000000000000000000ARCH";
