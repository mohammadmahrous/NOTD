// The single place status changes are decided (SPEC section 3). Pure: no D1 calls.

export type Status = "open" | "closed" | "resolved" | "cancelled";
export const STATUSES: readonly Status[] = ["open", "closed", "resolved", "cancelled"];

const ALLOWED: Record<Status, readonly Status[]> = {
  open: ["closed", "cancelled"],
  closed: ["open", "resolved", "cancelled"],
  resolved: ["open"],
  cancelled: ["open"],
};

export const OPEN_TO_RESOLVED_MESSAGE = "Item must be closed before it can be resolved.";

export type TimeFields = { status_changed_at: string; closed_at: string | null };

export type TransitionResult =
  | { ok: true; status: Status; fields: TimeFields }
  | { ok: false; httpStatus: 409; message: string };

export function isStatus(value: unknown): value is Status {
  return typeof value === "string" && (STATUSES as readonly string[]).includes(value);
}

export function transition(
  from: Status,
  to: Status,
  current: { closed_at: string | null },
  now: string,
): TransitionResult {
  if (from === "open" && to === "resolved") {
    return { ok: false, httpStatus: 409, message: OPEN_TO_RESOLVED_MESSAGE };
  }
  if (!ALLOWED[from].includes(to)) {
    return { ok: false, httpStatus: 409, message: `Cannot change status from ${from} to ${to}.` };
  }
  // Moving to closed sets closed_at. Leaving closed clears it, except closed -> resolved,
  // which keeps the time the item was closed.
  let closed_at = current.closed_at;
  if (to === "closed") closed_at = now;
  else if (from === "closed" && to !== "resolved") closed_at = null;
  return { ok: true, status: to, fields: { status_changed_at: now, closed_at } };
}
