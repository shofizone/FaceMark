# FaceMark mobile

The teacher app. Photograph the room, get a draft roster, confirm it.

Detection, alignment and embedding all run **on the device**. No photograph is ever
uploaded — only the resulting vectors, and only for students who have consented.

## ⚠️ This app cannot run on an iOS Simulator

Google ML Kit ships **no arm64 simulator slice**. On an Apple Silicon Mac the iOS
Simulator is arm64, so the linker has nothing to link against:

```
Please contact plugin maintainers to request arm64 support to continue
to be able to use the plugin on a simulator.
```

Not a configuration mistake and not fixable from here — it is a limitation of the
ML Kit CocoaPods distribution. You need real hardware:

| Target | What it needs |
|---|---|
| **Physical iPhone** | Xcode → Settings → Components → install the iOS platform matching your phone |
| **Physical Android** | USB debugging on; nothing else |
| **Android emulator** | An x86_64 AVD — ML Kit does ship those slices |

Everything that does *not* need ML Kit is verified without hardware: `flutter test`
covers alignment, the warp, the assignment solver, and the threshold rules — 35 tests,
mirroring the browser suite.

## Running it

```bash
# 1. Assets (13 MB model + the shared preprocessing config). Not committed.
pnpm --filter @facemark/admin fetch:model    # once, from the repo root
dart run tool/fetch_assets.dart

# 2. Backend
docker compose up -d                          # from the repo root
pnpm --filter @facemark/api dev

# 3. The app, on a real device
flutter devices
flutter run -d <device-id> --dart-define=API_URL=http://<your-mac-ip>:3001/api/v1
```

**On a real phone, `localhost` is the phone.** Point it at your machine instead:

```bash
flutter run --dart-define=API_URL=http://192.168.1.42:3001/api/v1
```

The app says exactly this when the first call fails, because it is the mistake
everyone makes once.

## Why ONNX and not TFLite

TFLite would be the conventional choice. This uses ONNX Runtime with the **same
`w600k_mbf.onnx` file the browser and server use**.

Converting to TFLite would mean a second set of weights with its own numerical
behaviour, kept in step with the first forever, and verified by nobody. Sharing one file
makes the mobile↔web↔server parity in
[ADR-0007](../../docs/adr/0007-server-canonical-embedding.md) a property of the build
rather than a thing to hope for.

For a production Android fleet TFLite is still the right call — NNAPI/GPU delegation
matters at scale. That is a decision for a production build, with an eval report
attached — not a demo one.

## Parity is tested, not assumed

[`test/parity_test.dart`](test/parity_test.dart) mirrors
[`apps/admin/lib/face/match.spec.ts`](../admin/lib/face/match.spec.ts) case for case,
with the same fixtures and the same expected values.

```bash
flutter test
```

Both stacks feed the same model, so if they disagree about alignment or the threshold
rules, one of them is matching by rules it was never calibrated for — and the symptom
is a quiet accuracy loss, not a crash.

Three implementations of the assignment must also agree: this app, the browser, and
[`ml-eval`](../../ml-eval/), which is what calibrates the thresholds in the first place.

## Layout

| Path | What |
|---|---|
| [`lib/src/face/align.dart`](lib/src/face/align.dart) | 5-point similarity transform |
| [`lib/src/face/warp.dart`](lib/src/face/warp.dart) | Inverse-mapped bilinear crop to 112×112 |
| [`lib/src/face/detector.dart`](lib/src/face/detector.dart) | ML Kit — landmarks, pose, eye-open |
| [`lib/src/face/embedder.dart`](lib/src/face/embedder.dart) | ONNX Runtime → 512-d |
| [`lib/src/face/match.dart`](lib/src/face/match.dart) | Cosine, dual threshold, unknown sink |
| [`lib/src/face/hungarian.dart`](lib/src/face/hungarian.dart) | Rectangular assignment |
| [`lib/src/face/preprocessing.dart`](lib/src/face/preprocessing.dart) | Reads the shared config; refuses if not `VERIFIED` |

## Self-test

The **Pipeline self-test** screen needs no login and no server. It loads the model,
runs the bundled fixtures, and prints the pairwise cosines against the thresholds — so
when something looks wrong you can tell in seconds whether it is the pipeline or the
API.

## Known demo limitations

- **No isolates yet.** [CLAUDE.md](../../CLAUDE.md) rule 10 says all inference runs off
  the UI thread. Embedding a 40-face group photo on the main isolate will visibly jank.
  Fine for a handful of faces, not fine for a classroom — this is the first thing to fix
  if the demo grows up.
- **Photo capture, not live preview.** The camera path uses the system picker rather
  than a preview with continuous detection.
- **Credentials are `--dart-define` constants.** Real device binding and Keychain
  storage are not built yet.
- **Thresholds are provisional** and the app says so on screen.

## Licence

The bundled model is InsightFace `buffalo_s` (`w600k_mbf`), **non-commercial research
use only**. Fine for a demo, not for a product. See
[`docs/DEMO-SCOPE.md`](../../docs/DEMO-SCOPE.md).
