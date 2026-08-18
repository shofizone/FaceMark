# @facemark/model-config

The single definition of how a face becomes an embedding. Consumed byte-for-byte by
**three** places:

1. the browser enrollment pipeline (ONNX Runtime Web, TypeScript)
2. the mobile matching pipeline (ONNX Runtime, Dart)
3. the capture harness that produces the validation dataset

See [ADR-0007](../../docs/adr/0007-server-canonical-embedding.md).

## Why this has to be verified before any measurement

It is tempting to treat preprocessing constants as a detail to tidy up later. They are
not: they decide what the numbers mean.

A validation study exists to produce accuracy numbers that predict how the product will
behave. If the dataset is embedded with different preprocessing than production later
uses — a different resize filter, BGR instead of RGB, a different landmark convention —
then the report describes a pipeline nobody will ship, and a go/no-go decision gets made
on a number that means nothing. Worse, it will look fine.

**No embedding may be produced for a validation dataset until `preprocessing.json` has
`status: VERIFIED`.**

## Verifying

**Current status: `VERIFIED` (2026-08-15)**, against the real `w600k_mbf.onnx` graph —
13,616,099 bytes — not against a blog post or a third-party port. The `_verification`
block in `preprocessing.json` records what was checked and when.

`status` starts as `UNVERIFIED` on any new model, because every value in the file is the
standard ArcFace/InsightFace convention — a starting point, not a fact about whichever
weights are actually bundled. To verify a new model:

1. Obtain the model and its **reference implementation** (the weights' own inference code).
2. Read the preprocessing off that implementation: input size, channel order,
   normalisation constants, reference landmarks, interpolation, output dim.
3. Correct `preprocessing.json` to match, and set `model_version`.
4. Regenerate the goldens — `node apps/admin/scripts/generate-goldens.mjs` — so every
   later parity claim is checkable against these weights rather than the old ones.
5. Set `status: VERIFIED`, fill in `_verification`, and say in the PR who verified it and
   against what.

Do not skip step 4. It is the step that turns "the stacks agree" from a belief into a test.

## Golden fixtures

`golden/` holds a fixed input and its expected outputs. **There are no faces in it** — the
fixture is a deterministic arithmetic pattern, `channel = (x·cx + y·cy) mod 256`, so no
biometric data enters the repository ([CLAUDE.md](../../CLAUDE.md) rule 1) and no consent
record has to travel with a test file forever.

| File | Pins |
|---|---|
| `synthetic-112.json` | the **input tensor**: 37,632 floats, NCHW, RGB, `fnv1a32 = 49a7e3d2`, plus spot values |
| `synthetic-112-embedding.json` | the expected 512-d output — pins the model *file*, not just the preprocessing |

The tensor hash is asserted on **both** stacks in CI — `apps/admin/lib/face/golden.spec.ts`
and `apps/mobile/test/golden_test.dart` — as exact equality. Not a tolerance: the two
stacks must produce the identical tensor, byte for byte, or one of them is wrong. It has
been verified to catch all three real bug classes: a wrong scale divisor (128 instead of
127.5), NHWC instead of NCHW, and RGB/BGR inversion. Two of those three had already
happened here.

**Known gap:** `synthetic-112-embedding.json` is generated but **not yet asserted by any
test**. Nothing currently catches a swapped or corrupted model file. Wiring that assertion
in requires the weights at test time, which CI deliberately does not download — a good
contribution, and it needs a decision about how CI gets the model.

What the goldens cannot cover is face **detection**: they pin crop → tensor, not photo →
crop. See [`golden/README.md`](golden/README.md), which explains why that gap matters more
than it sounds.

## Reading it

Load the JSON. Do not transcribe values into your own code — a copied constant is a
constant that will drift. In particular, read `output.dim`; never hardcode 512
([ADR-0005](../../docs/adr/0005-model-versioning.md)).
