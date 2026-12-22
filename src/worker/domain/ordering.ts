// Manual ordering of open items (SPEC section 5). Pure.

/** New items get max(sort_key) + 1, so the newest sits on top. */
export function nextSortKey(currentMax: number | null): number {
  return (currentMax ?? 0) + 1;
}

/**
 * Open items are listed by sort_key DESC. `above` is the sort_key of the item that will sit
 * directly above the moved item (higher key), `below` the one directly under it (lower key).
 * Between two neighbors the key is their midpoint.
 */
export function reorderKey(above: number | null, below: number | null): number {
  if (above !== null && below !== null) return (above + below) / 2;
  if (above !== null) return above - 1; // moved to the bottom of the open block
  if (below !== null) return below + 1; // moved to the top of the open block
  throw new Error("reorderKey needs at least one neighbor");
}
