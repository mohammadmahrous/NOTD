import { describe, expect, it } from "vitest";
import { OPEN_TO_RESOLVED_MESSAGE, STATUSES, transition, type Status } from "../src/worker/domain/status";

const NOW = "2026-12-21T10:00:00.000Z";
const EARLIER = "2026-12-20T09:00:00.000Z";

const allowed: Array<[Status, Status]> = [
  ["open", "closed"], ["open", "cancelled"],
  ["closed", "open"], ["closed", "resolved"], ["closed", "cancelled"],
  ["resolved", "open"], ["cancelled", "open"],
];

describe("status machine", () => {
  for (const from of STATUSES) {
    for (const to of STATUSES) {
      const isAllowed = allowed.some(([f, t]) => f === from && t === to);
      it(`${from} -> ${to} is ${isAllowed ? "allowed" : "forbidden"}`, () => {
        const r = transition(from, to, { closed_at: from === "closed" ? EARLIER : null }, NOW);
        expect(r.ok).toBe(isAllowed);
        if (r.ok) expect(r.fields.status_changed_at).toBe(NOW);
        else expect(r.httpStatus).toBe(409);
      });
    }
  }

  it("open -> resolved returns the exact spec message", () => {
    const r = transition("open", "resolved", { closed_at: null }, NOW);
    expect(r).toEqual({ ok: false, httpStatus: 409, message: OPEN_TO_RESOLVED_MESSAGE });
    expect(OPEN_TO_RESOLVED_MESSAGE).toBe("Item must be closed before it can be resolved.");
  });

  it("moving to closed sets closed_at", () => {
    const r = transition("open", "closed", { closed_at: null }, NOW);
    expect(r.ok && r.fields.closed_at).toBe(NOW);
  });

  it("leaving closed for open or cancelled clears closed_at", () => {
    for (const to of ["open", "cancelled"] as const) {
      const r = transition("closed", to, { closed_at: EARLIER }, NOW);
      expect(r.ok && r.fields.closed_at).toBe(null);
    }
  });

  it("closed -> resolved keeps closed_at", () => {
    const r = transition("closed", "resolved", { closed_at: EARLIER }, NOW);
    expect(r.ok && r.fields.closed_at).toBe(EARLIER);
  });
});
