# Golden fixtures

Cross-stack parity checks for [ADR-0007](../../../docs/adr/0007-server-canonical-embedding.md).

Three implementations turn a face into a vector — the browser (TypeScript), the phone
(Dart), and the eval harness (Python). They must agree. When they don't, cosine
similarity degrades **silently**: matching just gets worse, nothing throws, and the
obvious conclusion is "the model isn't accurate enough". Two real bugs already hit this
project that way — the layout was NHWC when the graph is NCHW, and the scale divisor
was 128 when InsightFace uses 127.5. Neither raised an error.

## No faces here, deliberately

[`CLAUDE.md`](../../../CLAUDE.md) rule 1 keeps biometric data out of this repository, and
a golden fixture that is a photograph of a person would need a consent record travelling
with it forever.

So the fixture is a **deterministic synthetic image** — an arithmetic pattern, not a
face. It exercises exactly the parts that break in practice: channel order, tensor
layout, and normalisation. Alignment is covered separately by unit tests with fixed
landmark coordinates, which need no image at all.

## What this does NOT cover — and it matters

Face **detection** is out of scope here, and that gap is larger than it sounds.

The browser uses MediaPipe FaceLandmarker; the phone uses ML Kit. They are different
models and they return slightly different landmark positions for the same face, which
produces a slightly different crop, which produces a slightly different embedding.

Measured on the same four images, impostor pairs:

| pair | browser | phone |
|---|---|---|
| men_32 vs men_45 | −0.0791 | −0.0512 |
| men_32 vs women_44 | −0.0319 | −0.0311 |

Both stacks reach the same decision, and both sit far below `T_reject`, so nothing is
wrong. But the numbers are not equal, and this golden cannot make them equal — it pins
*crop → tensor*, not *photo → crop*.

**Why this matters in production:** enrollment happens in the admin panel (MediaPipe)
and matching happens on the phone (ML Kit). Every real match is therefore a cross-stack
comparison. The genuine-pair penalty from that detector mismatch is **not yet measured**,
and it eats directly into the margin above `T_accept`.

Two ways out, and the choice needs an eval report behind it:

1. Use one detector everywhere — ML Kit has no browser build, MediaPipe has a Flutter
   plugin, so this means MediaPipe on both.
2. Keep both and calibrate `T_accept` on cross-stack pairs specifically, which is what
   `ml-eval` would need to be told to measure.

Tracked in [`docs/status.md`](../../../docs/status.md).

## The fixture

`synthetic-112.json` records the pattern's definition. Every stack must generate it
identically:

```
r = (x * 7  + y * 3 ) mod 256
g = (x * 5  + y * 11) mod 256
b = (x * 13 + y * 2 ) mod 256
```

Three different coefficient sets per channel, so a channel swap changes the result
rather than cancelling out — an RGB/BGR mistake against a grey or symmetric pattern is
invisible.

## The goldens

| File | What | Checked by |
|---|---|---|
| `synthetic-112.json` | Pattern definition, and the expected input tensor as a SHA-256 plus spot values | TypeScript + Dart, no model needed |
| `synthetic-112-embedding.json` | The expected 512-d output for that tensor | TypeScript + Python; Dart needs a device |

The tensor golden is the valuable one for CI: it needs no model weights and no GPU, runs
in milliseconds on both stacks, and catches every preprocessing divergence. The
embedding golden additionally pins the model file itself.

## Regenerating

Only when the model version changes — and then it is a deliberate act, reviewed
alongside the eval report that justified the new model:

```bash
node apps/admin/scripts/generate-goldens.mjs
```

A golden that gets regenerated because a test failed is not a golden. If one of these
fails, the pipeline changed; find out why before touching this directory.
