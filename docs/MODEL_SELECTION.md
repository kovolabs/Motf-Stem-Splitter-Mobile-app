# Model Selection - Vocal/Instrumental (MVP)

## Status

**UVR-MDX-NET-Inst_HQ_3 is approved for local validation only. It is not approved for store distribution.**

The real on-device pipeline is wired for `vocal_instrumental`: the app downloads the exact ONNX artifact on demand, verifies size and SHA-256, loads it with ONNX Runtime Mobile, and exports `instrumental` plus derived `vocals`. Physical-device benchmarks and listening checks are still pending, so no store submission should be attempted.

Manifest: [`../engine/models/uvr-mdx-net-inst-hq-3.manifest.pending.json`](../engine/models/uvr-mdx-net-inst-hq-3.manifest.pending.json). Weights are not committed to git.

## Selection scope

| Field | Value |
|---|---|
| MVP mode | `vocal_instrumental` |
| Output stems | `vocals`, `instrumental` |
| Runtime target | ONNX Runtime Mobile |
| Distribution | Explicit download from verified source, SHA-256 gated, offline after install |
| Selected model | `uvr-mdx-net-inst-hq-3` / `UVR-MDX-NET-Inst_HQ_3.onnx` |
| Approval | `approved_for_local_validation; store distribution pending device validation` |
| Selection owner | MOTF mobile engineering |
| Last updated | 2026-11-30 |

## Evidence record

| Check | Status | Evidence |
|---|---|---|
| Exact source URL | Verified | `https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Inst_HQ_3.onnx` |
| License file | Verified | `https://huggingface.co/notabilia/uvr5-models/raw/main/UVR-MDX-NET-Inst_HQ_3.LICENSE` |
| License terms | Verified | MIT with attribution to Ultimate Vocal Remover and KUIELab-MDX-Net |
| File size | Verified | `66,759,214` bytes |
| SHA-256 | Verified locally | `317554b07fe1ea5279a77f2b1520a41ea4b93432560c4ffd08792c30fddf9adc` |
| MD5 | Verified locally | `81452e3891782d67b1ce7fd05d6ac757` |
| ONNX graph | Verified locally | Opset 13; input/output `input`/`output`; float32 `[batch_size,4,3072,256]` |
| Operators | Verified locally | `Conv`, `BatchNormalization`, `Relu`, `MatMul`, `Add`, `ConvTranspose`, `Mul`, `Transpose` |
| Runtime config | Association recorded | `model_data_new.json` key `55657dd70583b0fedfba5f67df11d711` maps to `compensate: 1.022`, `dim_f: 3072`, `dim_t: 8`, `n_fft_scale: 6144`, `primary_stem: "Instrumental"` |
| Chunking contract | Verified from UVR source | `n_fft=6144`, `hop_length=1024`, `chunkSize=261120`, `trim=3072`, generation size/step `254976`, periodic Hann, reflect center padding, zero first 3 frequency bins, `vocals = original - instrumental` |
| Mobile runtime build | Verified on simulator | Native iOS build passed with `0 error(s), and 3 warning(s)`; dev client launched and Metro bundled `818 modules`; see [`RELEASE.md`](./RELEASE.md) |
| Mobile operator compatibility | Verified on simulator | Real ONNX inference completed on iPad Air 11-inch (M3); physical-device inference is still pending |
| Memory / thermal / latency | Pending | Simulator smoke ran a 2-second sample in about 76 s end-to-end; physical iOS and Android benchmarks with a 3:00 track are still required |
| Listening quality | Pending | Compare against desktop vocal separation with licensed test audio on physical devices |
| Store redistribution sign-off | Pending | Local validation only; do not submit to stores |

> The config key `55657dd70583b0fedfba5f67df11d711` is the UVR configuration association identifier, **not** the model file MD5. The artifact MD5 is recorded separately above.

### Simulator validation evidence (2026-11-30)

- Device: `iPad Air 11-inch (M3)` simulator, iOS `26.2`, UDID `36677FB9-4D55-4D94-9489-619D99F12C46`, bundle `com.motf.mobile`.
- Model download/install: exact `66,759,214` bytes; `installed.json` status `installed`; host `shasum -a 256` matched `317554b07fe1ea5279a77f2b1520a41ea4b93432560c4ffd08792c30fddf9adc`.
- Real engine run: observed `model_load`, `inference`, and `finalize`; final job status `completed`; exported `vocals.wav` and `instrumental.wav` as 16-bit stereo 44.1 kHz PCM WAV.
- UI checks: Settings showed installed/verified/offline ready; Player showed both stems and mute/solo/volume state changes; after a fresh Metro restart and app relaunch, both the model state and completed project persisted.
- Known simulator limitations: playback position/`onEnded` stayed at `00:00` even though the native audio engine started; true airplane mode could not be toggled. Physical-device listening, benchmark, and offline checks are still required before distribution approval.

This is local-validation evidence only. It does not clear the physical-device gate or change the model's distribution status.

## Runtime configuration

| Parameter | Value |
|---|---|
| Sample rate | 44100 Hz |
| Channels | 2 (stereo) |
| Input name / output name | `input` / `output` |
| Tensor shape | `[1, 4, 3072, 256]` |
| `n_fft` / hop | 6144 / 1024 |
| Chunk / trim | 261120 / 3072 |
| Compensate | 1.022 |
| Primary stem | Instrumental |
| Derived stem | Vocals (`original - instrumental`) |

`fft.js` only supports power-of-two FFTs, so the on-device pipeline uses a Bluestein/chirp-z wrapper. The 6144-point stereo STFT/ISTFT roundtrip was verified locally on a full 261,120-sample chunk with max error `3.606e-6`.

## Distribution rules

1. Keep `.onnx` weights out of git.
2. Download only from the exact source URL in the manifest.
3. Verify exact size and SHA-256 before marking the pack installed.
4. Show license, source, checksum, attribution, and approval status in Settings.
5. Keep `MockSeparationEngine` behind explicit `EXPO_PUBLIC_MOTF_ENGINE=mock`; the app default is the real ONNX engine.
6. Do not submit to TestFlight or Play until physical-device validation and redistribution approval are recorded here.

## Decision record

| Field | Value |
|---|---|
| Decision | Approve for local validation; defer store distribution |
| Selected model ID | `uvr-mdx-net-inst-hq-3` |
| Manifest | `engine/models/uvr-mdx-net-inst-hq-3.manifest.pending.json` |
| License verified | Yes, with MIT attribution evidence recorded |
| Approved capabilities | On-device `vocal_instrumental`, local validation builds only |
| Known limitations | Simulator smoke passed, but no physical-device benchmark, offline check, or listening test yet; simulator playback position did not advance; store distribution not approved |
| Follow-up | Run the device matrix below, update this record, then seek distribution approval |

## Device validation matrix

| Device | OS | Audio length | Peak memory | Total time | Real-time factor | Thermal notes | Quality | Result |
|---|---|---:|---:|---:|---:|---|---|---|
| iPad Air 11-inch (M3) simulator (not a physical gate) | iOS 26.2 | 0:02 | Not measured | ~76 s end-to-end | Not meaningful for a 3:00 track | Not measured | Not listened | Smoke passed; model verified and real inference completed |
| iPhone (physical, older supported) | TBD | 3:00 | TBD | TBD | TBD | TBD | TBD | Pending |
| iPhone (physical, recent) | TBD | 3:00 | TBD | TBD | TBD | TBD | TBD | Pending |
| Android (physical, mid-range) | TBD | 3:00 | TBD | TBD | TBD | TBD | TBD | Pending |

When these rows are complete and acceptable, update the decision to `approved_for_distribution` and create a validated production manifest.
