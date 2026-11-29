type SelectableRow = { row: number; state: string };

export function selectableRows(rows: readonly SelectableRow[]): number[] {
  return rows.filter(row => row.state === "READY").map(row => row.row);
}

export function reconcileSelection(selection: readonly number[], rows: readonly SelectableRow[]): number[] {
  const allowed = new Set(selectableRows(rows));
  return selection.filter(row => allowed.has(row));
}
