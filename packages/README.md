# Shared packages

| Package | Status | Responsibility |
|---|---|---|
| `model-config/` | ✅ built | Model preprocessing constants, decision thresholds, and golden parity vectors |
| `shared/` | planned | Types + Zod schemas shared between `api` and `admin`. Not created yet — the two apps currently duplicate the handful of types they share, which is cheap at this size and stops being cheap the moment there are more. |

## `model-config/` is load-bearing

It holds the single definition of crop size, reference landmarks, mean/std, channel order,
and interpolation — read by **all three** stacks and versioned alongside the model:

| Reader | How |
|---|---|
| `apps/admin` (TypeScript) | imports the JSON directly through the workspace |
| `apps/api` (TypeScript) | same — it also serves `thresholds.json` over `/config/thresholds/:modelVersion` |
| `apps/mobile` (Dart) | `dart run tool/fetch_assets.dart` **copies** the JSON into the Flutter bundle rather than re-typing the values |

If those stacks drift by so much as a resize filter, cosine similarity degrades silently,
and it degrades in a way that looks exactly like "the model isn't accurate enough" —
sending the team hunting in entirely the wrong place for weeks. The golden vectors in this
package are what turn that failure into a CI error in minutes.

The parity fixture is enforced on both the TypeScript and Dart stacks in CI, and it has
been verified to catch all three of the real bug classes: wrong scale divisor, NHWC vs
NCHW, and RGB vs BGR.

**Both clients run the same `w600k_mbf.onnx` file through ONNX Runtime.** Converting to
TFLite for mobile was considered and rejected: it would introduce a second set of weights
and a second set of numerical behaviour to keep in step forever, which is exactly the
failure this package exists to prevent.

See [ADR-0007](../docs/adr/0007-server-canonical-embedding.md) and
[`model-config/README.md`](model-config/README.md).
