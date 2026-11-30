# MOTF Mobile release workflow

> **Do not submit yet.** The app now uses the real on-device ONNX engine, but physical-device validation, listening-quality checks, and store distribution approval are still pending. No TestFlight or Play submission should be attempted.

Current account state:

- Apple Developer Program is **not paid**, so TestFlight is unavailable with the free account.
- Google Play Console is **not paid**, so Play internal testing is unavailable.
- EAS CLI is logged in as `danielmabadeje`; Expo project ID is `77914646-8257-47e0-9e28-c393763c2b90`.

## Node version

Use Node `v22.21.1` for Expo work on this machine:

```bash
export PATH="/Users/mac/Library/Application Support/Herd/config/nvm/versions/node/v22.21.1/bin:$PATH"
```

The default Node `v26.13.1` breaks Expo Go/Metro with `TypeError: fetch failed` caused by `UND_ERR_INVALID_ARG: invalid onError method`.

## Prerequisites

### Accounts

- Expo/EAS account — logged in.
- Apple Developer Program — required for TestFlight; not paid.
- App Store Connect app for bundle id `com.motf.mobile`.
- Google Play Console app for package `com.motf.mobile` — requires the one-time registration fee.
- Google Play service account JSON for automated EAS submission, or submit the AAB manually from the Play Console.

### Local tooling

- Xcode 26.2 is installed.
- iOS simulators used during development: `8B329DD4-0BA6-4161-AFDB-92A33583912A` (iPhone 17 Pro, iOS 26.2; intermittent launch-snapshot failure) and `36677FB9-4D55-4D94-9489-619D99F12C46` (iPad Air 11-inch (M3), iOS 26.2; used for validation).
- CMake must be on `PATH` for the Hermes podspec. On this machine it is available at `/private/var/folders/q8/nxg6glc50k3byw_h9d0lhqdh0000gn/T/opencode/cmake-venv/bin`; on another machine install CMake normally and ensure `cmake --version` works.
- Only an `Apple Development` certificate is present locally. EAS can create distribution credentials once the paid developer account is connected.
- Run `npm run typecheck` before every native build.

### Product readiness

- Real ONNX engine: `OnnxSeparationEngine` is the app default.
- Mock engine: explicit fallback only with `EXPO_PUBLIC_MOTF_ENGINE=mock`.
- Model: `UVR-MDX-NET-Inst_HQ_3.onnx` approved for local validation only; see [`MODEL_SELECTION.md`](./MODEL_SELECTION.md).
- Required before submission: physical iOS and Android inference, memory/thermal benchmark, listening-quality comparison, and distribution approval.

## Native setup

```bash
cd mobile/app
export PATH="/private/var/folders/q8/nxg6glc50k3byw_h9d0lhqdh0000gn/T/opencode/cmake-venv/bin:/Users/mac/Library/Application Support/Herd/config/nvm/versions/node/v22.21.1/bin:$PATH"
npm install
npm run typecheck
env -u EXPO_OFFLINE npx expo prebuild --platform ios --clean
env -u EXPO_OFFLINE npx pod-install ios
npx expo run:ios
```

`app.json` includes the `onnxruntime-react-native`, `react-native-audio-api`, and local `plugins/withOnnxRuntimeMirror.js` config plugins. Do not hand-patch the generated iOS/Android projects.

### Pinned native dependency workarounds

- `react-native-audio-api@1.0.1` ships a TurboModule spec with TypeScript indexed/union types containing `undefined`. React Native `0.79.6` codegen rejects those shapes with `UnsupportedGenericParserError: Module NativeAudioAPIModule: Unrecognized generic type 'undefined' in NativeModule spec.` The committed `app/patches/react-native-audio-api+1.0.1.patch` imports `UnsafeObject` directly from `react-native/Libraries/Types/CodegenTypes` and replaces the unsupported types; `postinstall` runs `patch-package` so clean installs reproduce the fix.
- The official `onnxruntime-c@1.30.0` pod archive host `download.onnxruntime.ai` is unreachable from this environment. `plugins/withOnnxRuntimeMirror.js` injects a local podspec that uses the verified GitHub mirror archive. Its SHA-256 is `2646b471b99948da6b7f81f81f2514b3bc4c5a56466931a2ac4b9ffef462e34d`; the unpacked binary contents match the upstream archive whose SHA-256 is `e6f1670c14406fd9f082bb400ab197a9b0a9646058ca6366e440642e2b54a2ea`.

## Simulator validation

Use a custom dev client, not Expo Go. Expo Go cannot load the native ONNX Runtime and audio modules.

```bash
cd mobile/app
npx expo run:ios --device '8B329DD4-0BA6-4161-AFDB-92A33583912A'
```

The `iPhone 17 Pro` simulator UDID above builds and installs successfully. One early launch attempt hung generating the app launch snapshot (`SplashBoard: Snapshot generation resulted in an error with code: 8`), but a later `simctl spawn ... log stream` session on 2026-11-30 captured the `MOTF` process running and handling UI events, so the failure appears intermittent and simulator-specific rather than permanent. The same `.app` launches on the booted `iPad Air 11-inch (M3)` simulator (`36677FB9-4D55-4D94-9489-619D99F12C46`), which remains the primary UI validation device.

For automated simulator validation without macOS GUI scripting, the dev client supports `__DEV__`-only URLs on the registered `com.motf.mobile` scheme. They are absent from production bundles:

- `com.motf.mobile://dev/download` — calls the real `modelManager.downloadPack`.
- `com.motf.mobile://dev/verify` — calls the real `modelManager.verifyPack`.
- `com.motf.mobile://dev/sample` — writes a 2-second WAV and calls the same `onCreateProject` callback as the document picker.

`simctl openurl` displays an iOS `Open in "MOTF"?` confirmation; confirm it once per URL.

### Final simulator results (2026-11-30)

Validated on `iPad Air 11-inch (M3)`, iOS `26.2`, UDID `36677FB9-4D55-4D94-9489-619D99F12C46`, bundle `com.motf.mobile`:

- Native iOS build: **passed** with `0 error(s), and 3 warning(s)`. Metro bundled `818 modules`; the app launched with no redbox or JS error.
- Model install: the exact `66,759,214`-byte artifact was downloaded and `installed.json` reached `status: "installed"` with a local file URI. Host `shasum -a 256` of the simulator file matched `317554b07fe1ea5279a77f2b1520a41ea4b93432560c4ffd08792c30fddf9adc`.
- Settings: showed the pack as installed/verified/offline ready, with license, source, checksum, attribution, and the `approved_for_local_validation; store distribution pending device validation` approval string.
- Real separation: the dev `/sample` job produced `model_load`, `inference`, and `finalize` stages and finished with `status: "completed"`. Outputs `vocals.wav` and `instrumental.wav` are `RIFF ... WAVE audio, Microsoft PCM, 16 bit, stereo 44100 Hz`. Job creation-to-final-state was about `76 s` for a 2-second sample; this is a smoke result, not a performance benchmark.
- Player/mixer: both stems were listed with mute/solo/volume controls. Transport changed `Play` to `Pause` and the native audio engine logged `AudioDeviceStart (err 0)`; mute/solo toggles changed the `AUDIBLE`/`OFF` states and volume changed `80` to `90`. The simulator playback position and `onEnded` callback did not advance past `00:00`, so audible transport timing still requires a physical-device listening check.
- Persistence race: `ensureLoaded()` in both `ModelManager` and `OnnxSeparationEngine` was changed from a one-shot boolean guard to a shared in-flight `Promise<void>`. After a fresh Metro restart and app relaunch, the completed `Dev sample` project and the installed model state both restored correctly.
- Binary helpers: `base64ToBytes` padding and `bytesToBase64` 3-byte chunk alignment were fixed; roundtrips pass for sizes `0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 31, 32, 33, 32765, 32766, 32767, 65536, 100000`.
- Offline/network evidence: separation used the installed local model with no new model download and no audio upload. True simulator airplane mode could not be forced: `ifconfig en0 down` returned `permission denied`, a Control Center swipe did not open the panel, and `simctl status_bar` is cosmetic only. Airplane-mode validation remains pending on a physical device.

Validation checklist:

1. **Passed:** App launches with no Metro error or redbox on the iPad simulator.
2. **Wired; final smoke used dev sample:** Projects tab imports audio through the document picker; `ProjectsScreen.tsx` uses `DocumentPicker.getDocumentAsync` and the dev sample uses the same `onCreateProject` callback.
3. **Passed:** Settings downloads and verifies the model pack; status becomes `INSTALLED`.
4. **Passed:** Progress tab shows real model load, inference, and finalize stages from the ONNX engine.
5. **Partial:** Player tab lists both exported stems and mixer controls work; audible playback position/end-of-track behavior needs physical-device verification.
6. **Pending:** Airplane mode with an already-installed model still completing separation; simulator networking could not be disabled.

## iOS TestFlight (blocked until paid account)

```bash
cd mobile/app
npm run typecheck
npx eas-cli build -p ios --profile production
```

Do not run `eas-cli submit -p ios` until release gates above are complete and the Apple Developer Program is active.

## Android Play internal testing (blocked until paid account)

```bash
cd mobile/app
npm run typecheck
npx eas-cli build -p android --profile production
```

`eas.json` sets the Android submission track to `internal`. Do not submit until release gates above are complete and the Play Console is active.

## Android direct APK fallback

If the Play Console fee remains unpaid, build a signed preview APK and host it on the landing page:

```bash
cd mobile/app
npx eas-cli build -p android --profile preview
```

Download the resulting APK from EAS, place it at `landing-page/public/downloads/Motf-mobile.apk`, and link to `/downloads/Motf-mobile.apk`. Testers must allow installation from unknown sources.

## Important

No store submission is allowed while the model is marked `approved_for_local_validation; store distribution pending device validation`. Keep generated native projects and model weights out of git unless explicitly approved.
