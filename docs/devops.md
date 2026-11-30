# MOTF Mobile — DevOps & release gates

Audience: whoever builds, signs, distributes and validates MOTF Mobile. This repo is separate from the [desktop app](../../stem-splitter/docs/devops.md) and the [landing page](../../landing-page/docs/devops.md). **Current policy: no store submission until the gates in §5 are cleared.**

---

## 1. Build & distribution architecture

```
Developer / CI machine (Node 22.21.1)
  └─ Expo 53 app (app/), EAS project 77914646-...
       ├─ development profile → custom dev client (internal)
       ├─ preview profile     → internal APK / simulator build
       └─ production profile  → store binaries (blocked today)
            ├─ iOS: bundle com.motf.mobile → App Store Connect / TestFlight
            └─ Android: package com.motf.mobile → Play internal track

On-device at runtime (offline after install)
  └─ model pack downloaded from pinned URL → SHA-256 + size verified → ONNX Runtime Mobile
```

There is no backend. The only network operations are EAS build uploads, model download, and store submission. Model weights are never bundled in git.

---

## 2. Accounts, credentials and identifiers (names only)

| Item | State / location |
|---|---|
| Expo / EAS account | logged in as `danielmabadeje` on this machine |
| EAS project ID | `77914646-8257-47e0-9e28-c393763c2b90` (`app.json`) |
| iOS bundle ID | `com.motf.mobile` |
| Android package | `com.motf.mobile` |
| Apple Developer Program | **not paid** → TestFlight unavailable; only a local `Apple Development` cert exists |
| App Store Connect app | required for `com.motf.mobile`; not configured |
| Google Play Console | **not paid** → Play internal testing unavailable |
| Google service-account JSON | required for automated EAS submit; not available |
| Android signing keystore | EAS-managed or Play App Signing must be chosen before production |
| Cloudflare token / account ID | CI secrets only, if model/downloads move to R2 |

Never commit credentials, keystores, service-account JSON, or model weights. `eas.json` has no secret values; keep it that way.

---

## 3. Build commands

Pin Node before any EAS or Metro command:

```bash
export PATH="/Users/mac/Library/Application Support/Herd/config/nvm/versions/node/v22.21.1/bin:$PATH"
cd mobile/app
npm install
npm run typecheck
```

`v26.13.1` (the machine default) breaks Metro with `TypeError: fetch failed` / `UND_ERR_INVALID_ARG: invalid onError method`.

| Goal | Command |
|---|---|
| Custom dev client | `npx eas-cli build -p ios --profile development` (or `-p android`) |
| Internal APK fallback | `npx eas-cli build -p android --profile preview` |
| Store binary (gated) | `npx eas-cli build -p ios --profile production` / `-p android --profile production` |
| Submit (gated) | `npx eas-cli submit -p ios|android --profile production` |
| Clean native iOS prebuild | `env -u EXPO_OFFLINE npx expo prebuild --platform ios --clean && env -u EXPO_OFFLINE npx pod-install ios` |

Profiles in `eas.json`: `development` (dev client, internal, APK on Android, simulator on iOS), `preview` (internal APK), `production` (autoIncrement, Android submit track `internal`).

### Native dependency constraints

- `react-native-audio-api@1.0.1` needs `app/patches/react-native-audio-api+1.0.1.patch`; `postinstall` runs `patch-package`. Verify the patch is applied on a clean CI checkout.
- `plugins/withOnnxRuntimeMirror.js` injects a local podspec because `download.onnxruntime.ai` is unreachable here. Its archive SHA-256 is pinned in [RELEASE.md](RELEASE.md); do not replace it without re-verifying.
- CMake must be on `PATH` for the Hermes podspec. The exact temp path used locally is machine-specific; install CMake normally in CI.
- Do not hand-edit generated `ios/` / `android/` projects. Change config plugins/patches and rebuild.

---

## 4. Model distribution

- Current source: the exact GitHub release URL recorded in `app/src/engine/modelCatalog.ts` and [MODEL_SELECTION.md](MODEL_SELECTION.md).
- Artifact: `UVR-MDX-NET-Inst_HQ_3.onnx`, `66,759,214` bytes, SHA-256 `317554b07fe1ea5279a77f2b1520a41ea4b93432560c4ffd08792c30fddf9adc`.
- The app verifies size + checksum before marking a pack installed; Settings shows license, source, checksum, attribution and approval status.
- Keep weights out of git. If moving distribution off GitHub, use a versioned Cloudflare R2 object (e.g. `models/uvr-mdx-net-inst-hq-3/v1/UVR-MDX-NET-Inst_HQ_3.onnx`) with immutable caching, and update only `modelCatalog.ts` after re-verifying the exact bytes. Do not silently change the bytes behind a version.
- Show consent in the UI before download; the licensing requires MIT attribution.
- Approval string must remain `approved_for_local_validation; store distribution pending device validation` until §5 is complete.

---

## 5. Release gates (do not skip)

Today's state (2026-11-30) is simulator-only validation; details in [RELEASE.md](RELEASE.md#final-simulator-results-2026-11-30) and [MODEL_SELECTION.md](MODEL_SELECTION.md#device-validation-matrix).

- [ ] Physical iOS inference on at least two devices (older + recent), 3-minute track.
- [ ] Physical Android inference on a mid-range device, 3-minute track.
- [ ] Peak memory, total time, real-time factor and thermal notes recorded in the device matrix.
- [ ] Listening-quality comparison against desktop separation with licensed test audio.
- [ ] Playback position and `onEnded` verified audibly on a physical device (simulator stayed at `00:00`).
- [ ] Airplane mode with an installed model: separation still completes and no audio upload occurs.
- [ ] Distribution approval recorded in `MODEL_SELECTION.md` (change status to `approved_for_distribution` and create a validated production manifest).
- [ ] Paid Apple Developer Program + App Store Connect app active.
- [ ] Paid Google Play Console app active; service-account JSON or manual upload path chosen.
- [ ] Android signing identity chosen (EAS-managed keystore or Play App Signing) and backed up.
- [ ] `npm run typecheck` green on the release commit; dev-client smoke passes.

Until all boxes are checked: internal/dev builds only. `EXPO_PUBLIC_MOTF_ENGINE=mock` is for UI work, not for validation evidence.

---

## 6. Interim distribution (no store)

If store accounts stay unavailable, use a direct APK:

```bash
cd mobile/app
npm run typecheck
npx eas-cli build -p android --profile preview
```

Then either:

- place the APK at `landing-page/public/downloads/Motf-mobile.apk` and link `/downloads/Motf-mobile.apk`, or
- upload to R2 (`mobile/v0.1.0-preview/...`) and point the landing link at that domain; see [landing page devops](../../landing-page/docs/devops.md).

Testers must allow installation from unknown sources. Record version, EAS build ID, SHA-256 and build commit. Keep the previous APK for rollback.

iOS simulator builds are not distributable to testers without TestFlight; keep the existing simulator `.app.zip` preview only as a developer artifact.

---

## 7. Store submission (gated)

Do not run until §5 is complete.

```bash
npx eas-cli build -p ios --profile production
npx eas-cli build -p android --profile production
npx eas-cli submit -p ios --profile production
npx eas-cli submit -p android --profile production
```

`eas.json` targets the Play `internal` track. Submission to production rollout is a separate Play Console step. For iOS, EAS can create distribution credentials once the paid account is connected; the local `Apple Development` certificate is not sufficient.

---

## 8. CI/CD outline

No mobile release workflow is committed yet. A minimal pipeline should:

1. Pin Node 22.21.1 and install CMake + iOS/Android toolchains on the runner.
2. `npm ci` (verify `patch-package` output), `npm run typecheck`.
3. Build with `npx eas-cli build ... --non-interactive` using an `EXPO_TOKEN` CI secret.
4. Upload the resulting APK/IPA + checksum to R2 or attach to a GitHub release; never re-upload model weights.
5. Keep signing credentials in EAS/Apple/Google systems or CI secrets; never in the repo.

If builds move to Cloudflare artifacts, the Worker/R2 step belongs here, not in the landing-page site deploy.

---

## 9. Observability & rollback

- EAS dashboard holds build logs and artifact history; keep the build ID in the release record.
- Once TestFlight/Play internal testing is live, use their crash reporting; there is no custom telemetry today.
- Rollback: keep the previous signed binary available and point the download link at it. Native code changes cannot be rolled back with an OTA update; a new build is required.
- Purge Cloudflare cache only for the changed download path after an emergency replacement.

---

## 10. Verification commands

```bash
npm run typecheck
node scripts/validate-manifest.mjs engine/models/uvr-mdx-net-inst-hq-3.manifest.pending.json
shasum -a 256 <downloaded-model>            # must equal the pinned SHA-256
curl -sIL -r 0-0 <apk-or-model-url>         # expect 206 from object storage/CDN
```

---

## 11. Related documents

- [Mobile onboarding](onboarding.md)
- [Release workflow & simulator evidence](RELEASE.md)
- [Model selection & device matrix](MODEL_SELECTION.md)
- [Development phases](DEVELOPMENT.md)
- [Landing page devops](../../landing-page/docs/devops.md)
- [Desktop devops](../../stem-splitter/docs/devops.md)
