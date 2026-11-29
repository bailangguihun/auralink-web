import assert from "node:assert/strict";
import test from "node:test";
import { selectableRows, reconcileSelection } from "../lib/admin-selection.ts";

test("only ready draft rows can be submitted after a refresh", () => {
  const rows = [{ row: 2, state: "READY" }, { row: 3, state: "NEEDS_REVIEW" },
    { row: 4, state: "PUBLISHED" }, { row: 7, state: "READY" }];
  assert.deepEqual(selectableRows(rows), [2, 7]);
  assert.deepEqual(reconcileSelection([2, 3, 4, 9], rows), [2]);
});
