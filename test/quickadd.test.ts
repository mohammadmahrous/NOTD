import { describe, expect, it } from "vitest";
import { matchPerson, matchWorkstream, parseQuickAdd, resolveQuickAdd } from "../src/web/quickadd";
import type { Reference, View } from "../src/web/types";

const ref: Reference = {
  workstreams: [
    { id: "w-plat", name: "Platform", color: "#000000", sort_order: 1, is_default: false, archived: false },
    { id: "w-mobile", name: "Mobile", color: "#000000", sort_order: 2, is_default: false, archived: false },
    { id: "w-dar", name: "Brand Design", color: "#000000", sort_order: 3, is_default: false, archived: false },
    { id: "w-pers", name: "Personal", color: "#000000", sort_order: 4, is_default: true, archived: false },
    { id: "w-old", name: "Old", color: "#000000", sort_order: 5, is_default: false, archived: true },
  ],
  people: [{ id: "p-ava", name: "Ava Hall", aliases: ["Ava", "ليلى"], created_at: "" }],
  tags: [],
  views: [],
};
const view = (o: Partial<View>): View => ({ id: "v", name: "v", workstream_ids: [], person_ids: [], tag_ids: [], tag_match: "any", show_closed: true, is_system: false, sort_order: 9, ...o });

describe("parseQuickAdd", () => {
  it("extracts tokens and leaves a clean title", () => {
    expect(parseQuickAdd("Send notes +Mobile @Ava #waiting")).toEqual({ title: "Send notes", workstream: ["Mobile"], people: ["Ava"], tags: ["waiting"] });
  });
  it("tokens can sit anywhere, but only at word starts", () => {
    expect(parseQuickAdd("@Ava call a+b c#d now").title).toBe("call a+b c#d now");
    expect(parseQuickAdd("@Ava call a+b c#d now").people).toEqual(["Ava"]);
  });
  it("works with Arabic text and tokens", () => {
    const p = parseQuickAdd("مراجعة العقد @ليلى #عاجل");
    expect(p).toEqual({ title: "مراجعة العقد", workstream: [], people: ["ليلى"], tags: ["عاجل"] });
  });
});

describe("matching", () => {
  it("matches workstreams case-insensitively, ignoring spaces, or by unique prefix; skips archived", () => {
    expect(matchWorkstream("mobile", ref.workstreams)?.id).toBe("w-mobile");
    expect(matchWorkstream("BrandDesign", ref.workstreams)?.id).toBe("w-dar");
    expect(matchWorkstream("Plat", ref.workstreams)?.id).toBe("w-plat");
    expect(matchWorkstream("P", ref.workstreams)).toBeNull(); // Platform and Personal
    expect(matchWorkstream("old", ref.workstreams)).toBeNull();
  });
  it("matches people by name or alias only", () => {
    expect(matchPerson("ava", ref.people)?.id).toBe("p-ava");
    expect(matchPerson("ليلى", ref.people)?.id).toBe("p-ava");
    expect(matchPerson("Aym", ref.people)).toBeNull();
  });
});

describe("resolveQuickAdd", () => {
  it("uses the +token workstream", () => {
    expect(resolveQuickAdd("x +Mobile", ref, undefined).workstream_id).toBe("w-mobile");
  });
  it("without +token: the view's single workstream, else Personal", () => {
    expect(resolveQuickAdd("x", ref, view({ workstream_ids: ["w-plat"] })).workstream_id).toBe("w-plat");
    expect(resolveQuickAdd("x", ref, view({ workstream_ids: ["w-plat", "w-mobile"] })).workstream_id).toBe("w-pers");
    expect(resolveQuickAdd("x", ref, view({})).workstream_id).toBe("w-pers");
    expect(resolveQuickAdd("x", ref, undefined).workstream_id).toBe("w-pers");
  });
  it("reports unknown people instead of creating them, and unknown workstreams as errors", () => {
    const r = resolveQuickAdd("x @Nobody @ava +Nope", ref, undefined);
    expect(r.unknownPeople).toEqual(["Nobody"]);
    expect(r.person_ids).toEqual(["p-ava"]);
    expect(r.errors).toEqual(['Unknown workstream "+Nope".']);
  });
  it("requires a title", () => {
    expect(resolveQuickAdd("#only @Ava", ref, undefined).errors).toContain("Type a title.");
  });
});
