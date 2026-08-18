/// Rectangular assignment, minimising total cost.
///
/// Port of `apps/admin/lib/face/hungarian.ts`, which is itself the browser counterpart
/// of `ml-eval/src/facemark_eval/assignment.py`. All three must agree: the Python one
/// is what the eval harness uses to calibrate thresholds, and a client that assigns
/// differently is matching by different rules than the ones it was calibrated for.
library;

const int unassigned = -1;

/// Solve the rectangular linear assignment problem.
///
/// [cost] is `rows × cols` with `cols >= rows`. Returns, for each row, the column it
/// was assigned to. Every row is assigned exactly once; surplus columns are left free
/// at no penalty.
///
/// O(n³) shortest-augmenting-path formulation with potentials. A 40-face group photo
/// against a 40-student gallery becomes a 40×80 matrix once sink columns are added, and
/// the difference between this and a naive O(n⁴) Hungarian is milliseconds versus a
/// visible stall on the confirm screen.
List<int> solveAssignment(List<List<double>> cost, int rows, int cols) {
  if (rows == 0) return const [];
  if (cols < rows) {
    throw ArgumentError('assignment requires cols >= rows, got ${rows}x$cols');
  }

  const inf = double.infinity;
  // u/v are dual potentials; p[j] is the row currently assigned to column j.
  final u = List.filled(rows + 1, 0.0);
  final v = List.filled(cols + 1, 0.0);
  final p = List.filled(cols + 1, 0);
  final way = List.filled(cols + 1, 0);

  for (var i = 1; i <= rows; i++) {
    p[0] = i;
    var j0 = 0;
    final minv = List.filled(cols + 1, inf);
    final used = List.filled(cols + 1, false);

    do {
      used[j0] = true;
      final i0 = p[j0];
      var delta = inf;
      var j1 = 0;

      for (var j = 1; j <= cols; j++) {
        if (used[j]) continue;
        final cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }

      for (var j = 0; j <= cols; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] != 0);

    // Augment along the path found.
    do {
      final j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 != 0);
  }

  final assignment = List.filled(rows, unassigned);
  for (var j = 1; j <= cols; j++) {
    if (p[j] > 0) assignment[p[j] - 1] = j - 1;
  }
  return assignment;
}
