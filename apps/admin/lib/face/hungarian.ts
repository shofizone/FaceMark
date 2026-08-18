/**
 * Rectangular assignment (Hungarian / Jonker-Volgenant style), minimising total cost.
 *
 * This is the browser counterpart to `ml-eval/src/facemark_eval/assignment.py`. The two
 * must agree on the same inputs — the Python one is the reference the eval harness uses
 * to calibrate thresholds, and a client that assigns differently would be matching by
 * different rules than the ones it was calibrated for.
 */

export const UNASSIGNED = -1;

/**
 * Solve the rectangular linear assignment problem.
 *
 * `cost` is `rows × cols` with `cols >= rows`. Returns, for each row, the column it was
 * assigned to. Every row is assigned exactly once; surplus columns are left free at no
 * penalty.
 *
 * Implementation is the O(n³) shortest-augmenting-path formulation with potentials.
 * Chosen over a naive O(n⁴) Hungarian because a 40-face group photo against a
 * 40-student gallery is an 40×80 matrix once the sink columns are added, and the
 * difference is milliseconds versus a visible stall on the confirm screen.
 */
export function solveAssignment(cost: number[][], rows: number, cols: number): number[] {
  if (rows === 0) return [];
  if (cols < rows) {
    throw new Error(`assignment requires cols >= rows, got ${rows}x${cols}`);
  }

  const INF = Number.POSITIVE_INFINITY;
  // u/v are dual potentials; p[j] is the row currently assigned to column j.
  const u = new Float64Array(rows + 1);
  const v = new Float64Array(cols + 1);
  const p = new Int32Array(cols + 1).fill(0);
  const way = new Int32Array(cols + 1).fill(0);

  for (let i = 1; i <= rows; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Float64Array(cols + 1).fill(INF);
    const used = new Uint8Array(cols + 1);

    do {
      used[j0] = 1;
      const i0 = p[j0] as number;
      let delta = INF;
      let j1 = 0;

      for (let j = 1; j <= cols; j++) {
        if (used[j]) continue;
        const row = cost[i0 - 1];
        const cur = (row?.[j - 1] ?? INF) - (u[i0] as number) - (v[j] as number);
        if (cur < (minv[j] as number)) {
          minv[j] = cur;
          way[j] = j0;
        }
        if ((minv[j] as number) < delta) {
          delta = minv[j] as number;
          j1 = j;
        }
      }

      for (let j = 0; j <= cols; j++) {
        if (used[j]) {
          u[p[j] as number] = (u[p[j] as number] as number) + delta;
          v[j] = (v[j] as number) - delta;
        } else {
          minv[j] = (minv[j] as number) - delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    // Augment along the path found.
    do {
      const j1 = way[j0] as number;
      p[j0] = p[j1] as number;
      j0 = j1;
    } while (j0 !== 0);
  }

  const assignment = new Array<number>(rows).fill(UNASSIGNED);
  for (let j = 1; j <= cols; j++) {
    const row = p[j] as number;
    if (row > 0) assignment[row - 1] = j - 1;
  }
  return assignment;
}
