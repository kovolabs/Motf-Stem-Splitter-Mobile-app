# MOTF Mobile — Onboarding

MOTF Mobile is the offline, on-device vocal/instrumental stem splitter for iOS and Android. It is a **separate repository** with its own engine: it does not reuse the desktop app's Python/Demucs runtime. Read [STATUS in RELEASE.md](RELEASE.md) before planning any submission — store release is currently blocked.

---

## 1. What exists today

- Expo 53 / React Native 0.79.6 app shell with Jobs, Progress, Player and Settings screens.
- A real `OnnxSeparationEngine` using ONNX Runtime Mobile through the local `motf-engine` module.
- A downloadable, SHA-256-verified model pack (`vocal_instrumental` only) with explicit user consent.
- A custom dev client for native work; **Expo Go cannot run the native modules**.
- Simulator validation on iPad Air (M3) completed. Physical-device validation and store distribution are pending.

Not shipped: App Store / Play Store builds, a validated production model manifest, 3-minute-track benchmarks, and airplane-mode evidence.

| Layer | Technology |
|---|---|
| App shell | Expo 53, React Native 0.79.6, React 19, TypeScript 5.8 |
| ML runtime | ONNX Runtime Mobile (`onnxruntime-react-native` 1.24.3) |
| Audio I/O | `react-native-audio-api` 1.0.1 |
| Native bridge | `app/modules/motf-engine` (Expo module) |
| Builds | EAS (`eas.json`: development / preview / production) |
| Model | `UVR-MDX-NET-Inst_HQ_3.onnx`, downloaded on demand, never committed |
| IDs | iOS bundle / Android package `com.motf.mobile`; EAS project `77914646-8257-47e0-9e28-c393763c2b90` |

Design docs: [ARCHITECTURE.md](ARCHITECTURE.md), [ENGINE.md](ENGINE.md), [MODELS.md](MODELS.md), [ADRs](adr/001-app-shell.md).

---

## 2. Requirements

| Tool | Version | Notes |
|---|---|---|
| Node.js | **v22.21.1** on this machine | Default `v26.13.1` breaks Metro: `TypeError: fetch failed` / `UND_ERR_INVALID_ARG`. Pin it. |
| npm | bundled with Node 22 | |
| Xcode | 26.2 used locally | for iOS builds; CocoaPods via `npx pod-install` |
| Android SDK | recent | only for Android builds |
| CMake | on `PATH` | required by the Hermes podspec. Install normally on other machines; the temp venv path in `RELEASE.md` is machine-specific. |
| EAS CLI | via `npx eas-cli` | logged in as `danielmabadeje` on this machine |
| Physical devices | iOS + Android | required for release gates; simulators are not enough |
| Paid accounts | Apple Developer Program + Google Play Console | required for TestFlight / Play internal testing; **not paid yet** |

---

## 3. Run locally

Pin Node first:

```bash
export PATH="/Users/mac/Library/Application Support/Herd/config/nvm/versions/node/v22.21.1/bin:$PATH"
cd mobile/app
npm install          # postinstall runs patch-package
npm run typecheck    # required before every native build
npm start            # Metro; use a custom dev client, not Expo Go
```

### Native builds

```bash
npm run ios          # or: npm run android
```

For a clean native iOS build (needed after native dependency/plugin changes):

```bash
env -u EXPO_OFFLINE npx expo prebuild --platform ios --clean
env -u EXPO_OFFLINE npx pod-install ios
npx expo run:ios
```

Do **not** hand-patch generated `ios/` or `android/` projects; change `app.json` plugins or the committed patch/plugin files instead.

### Useful dev switches

- `EXPO_PUBLIC_MOTF_ENGINE=mock` forces `MockSeparationEngine`; the app default is the real ONNX engine.
- Dev-client-only URL handlers (absent from production bundles) make simulator validation repeatable:
  - `com.motf.mobile://dev/download` — real `modelManager.downloadPack`
  - `com.motf.mobile://dev/verify` — real `modelManager.verifyPack`
  - `com.motf.mobile://dev/sample` — writes a 2-second WAV and uses the same callback as the document picker
  - iOS shows an `Open in "MOTF"?` confirmation via `simctl openurl`; accept once per URL.

### Simulator note

The `iPhone 17 Pro` simulator (`8B329DD4-0BA6-4161-AFDB-92A33583912A`) installs the dev client but hangs generating the launch snapshot on iOS 26.2. Use the booted `iPad Air 11-inch (M3)` simulator (`36677FB9-4D55-4D94-9489-619D99F12C46`) for UI validation until that simulator is recreated.

---

## 4. Repository layout

```
app/
  App.tsx                         tabbed shell
  app.json / eas.json             Expo config, EAS build + submit profiles
  package.json                    scripts, pinned deps, postinstall patch
  patches/                        react-native-audio-api codegen fix
  plugins/withOnnxRuntimeMirror.js  local ONNX podspec mirror config plugin
  modules/motf-engine/            native Expo module + bridge
  src/
    engine/
      modelCatalog.ts             model metadata, source URL, checksum, approval status
      modelManager.ts             download/verify/install state machine
      onnxSeparationEngine.ts     real pipeline: load → infer → export
      mockEngine.ts               explicit fallback for UI work
      audio.ts, fft.ts, binary.ts audio encoding, 6144-point FFT, base64 helpers
      engineBridge.ts             UI-facing engine boundary
    screens/                      Projects, Progress, Player, Settings
engine/
  contract.ts                     job/stem/progress contract shared conceptually with desktop
  manifest.schema.json            model manifest schema
  models/                         manifests (weights never committed)
  native/                         iOS/Android/shared pipeline docs and stubs
scripts/
  checksum-file.mjs, create-manifest.mjs, validate-manifest.mjs
docs/                             you are here
```

Keep UI code talking to the engine bridge only; ML/runtime details must not leak into screens.

---

## 5. The model (important)

- ID `uvr-mdx-net-inst-hq-3`, file `UVR-MDX-NET-Inst_HQ_3.onnx` from the exact URL recorded in `app/src/engine/modelCatalog.ts` / [MODEL_SELECTION.md](MODEL_SELECTION.md).
- Size `66,759,214` bytes; SHA-256 `317554b07fe1ea5279a77f2b1520a41ea4b93432560c4ffd08792c30fddf9adc`.
- License: MIT with attribution to Ultimate Vocal Remover and KUIELab-MDX-Net.
- Approval string: `approved_for_local_validation; store distribution pending device validation`.
- Weights are **not** in git. Settings shows source, checksum, license and approval state.
- If you change the model, update the manifest and SHA-256 via `scripts/checksum-file.mjs` / `scripts/create-manifest.mjs` and record evidence in `MODEL_SELECTION.md`.

---

## 6. Where validation stands

From [RELEASE.md](RELEASE.md) (2026-11-30), on `iPad Air 11-inch (M3)` simulator:

- Native iOS build passed; app launched with no Metro error.
- Real model downloaded, checksum matched, status `installed`.
- Real separation produced `vocals.wav` and `instrumental.wav` (16-bit stereo 44.1 kHz PCM); stages `model_load`, `inference`, `finalize` observed.
- Player/mixer controls changed state; persistence survived a Metro restart.
- **Pending:** audible playback position/`onEnded`, physical iOS and Android inference, memory/thermal benchmarks on a 3-minute track, listening-quality comparison, true airplane mode, and distribution approval.

Do not submit to TestFlight or Play while the model is marked local-validation only. See [devops.md](devops.md) for the release gates.

---

## 7. Everyday workflow

1. Branch from `main`; remotes are `origin` (`kovolabs/Motf-Stem-Splitter-Mobile-app`) and `motf` (`Cue-Sessions/MOTF-Stem-splitter-mobile-app`).
2. Pin Node 22.21.1, `npm install`, then `npm run typecheck` after every code change.
3. Use the dev client for native behaviour. For UI-only mock work, set `EXPO_PUBLIC_MOTF_ENGINE=mock` explicitly.
4. Never commit model weights, generated native projects, or the temp CMake venv path.
5. Push `main` to both remotes.

```bash
git push origin main && git push motf main
```

---

## 8. Known traps

- Node 26 is the default on this machine and breaks Metro; always export the Node 22 path first.
- Expo Go will not work — custom native modules require a dev client.
- `react-native-audio-api@1.0.1` needs the committed patch; clean installs rely on `postinstall: patch-package`.
- The official ONNX pod archive host is unreachable here; `withOnnxRuntimeMirror.js` injects a verified mirror. Keep it unless the upstream host is confirmed reachable and the checksum re-verified.
- Simulator playback position does not advance even though audio starts; do not treat that as a shipped audio bug without a physical-device check.
- Simulator networking could not be disabled (`ifconfig` permission denied); airplane mode is a physical-device gate.
- A 2-second smoke split took ~76 s end-to-end on a simulator. That is not a performance benchmark.

---

## 9. First-week checklist

- [ ] Node 22 pinned; `npm install` and `npm run typecheck` pass.
- [ ] Dev client builds and launches on the iPad simulator.
- [ ] You can use the three dev URLs to download, verify and split the sample.
- [ ] You can explain why the model is local-validation only and what gates remain.
- [ ] You know not to commit weights or generated native projects.

---

## 10. Where to read next

- [Devops & release gates](devops.md)
- [Release workflow and current constraints](RELEASE.md)
- [Development phases](DEVELOPMENT.md)
- [Model selection evidence](MODEL_SELECTION.md)
- [Desktop app onboarding](../../stem-splitter/docs/onboarding.md)
- [Landing page onboarding](../../landing-page/docs/onboarding.md)
