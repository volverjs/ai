# Release checks

## 0.4.0 candidate: Vision

On 2026-12-22, [Chrome on a physical Galaxy S10](VISION.md#galaxy-s10-release-checks-2026-12-22) passed the glossary, synthetic track replacement, scan and sustained batch checks. The compiled OCR playground preserved both approved drafts and TXT links after a simulated decode failure and invalidated them after a valid replacement.

See [Vision checks](VISION.md) for the OCR assets, document fixtures, translation glossary, cutout models and physical device checks. To test replacement, approve both an OCR reading and its translation. Try a broken PNG, then simulate an image decode failure after choosing **Use image** on a new scan. Both drafts and TXT links must survive each failure. A successful replacement must invalidate both links. During preparation, neither translation nor export actions should be visible.

### Post-review checks, 2026-12-22

- Under Node 24, the compiled web translation worker used the real Italian-to-English OPUS WASM model from a local mirror. Cancel a long translation on its first streaming update and immediately translate a short phrase. Before the fix, two warmed runs posted final results 583 and 644 ms after cancellation. After the fix, three runs produced no final result for the cancelled key; the short requests completed correctly in 232, 153 and 144 ms. Up to one additional update was already in transit, but the caller received only the first. These timings are observations, not deadlines.
- Chromium 152 recorded an oscillator connected only to a synthetic audio stream. Actual microphone and camera access were blocked. With `maxSeconds: 300`, MediaRecorder produced a 300-second WebM. Delaying the stop timer by 450 ms produced 300.42 seconds (4,806,720 samples at 16 kHz), previously rejected. After the fix both original blobs delivered 4,800,000 samples to a test worker. A copy of the longer blob was still rejected. The browser recorder and decoder were real; no speech model was needed. All test tracks ended.
- FFmpeg 9.0.2's SubRip decoder displayed `R&amp;D` literally before the change. Seven synthetic cues covered ampersands, accents, comparisons, literal tags and timing arrows. After the change their visible text matched, without activating bold markup. Chromium's `VTTCue` parser preserved the original text and did not create formatting elements. Check other players separately.
- The 60 ELD language tags resolved to pinned NLLB pairs without loading model weights. Vue tests covered conditional canvas mounting and an explicit i18n retry after a fatal worker error, preserving approvals and manual edits.

## 0.3.0 candidate: Galaxy S10, 2026-12-18

The packed ESM build ran in Chrome 159 on a physical Samsung Galaxy S10 (Android 12). An isolated loopback page loaded the 0.3.0 package, synthetic speech fixtures, [Whisper Tiny and the matching ONNX runtime](../docs/contents/transcription.md#export-and-self-hosting) over USB. Only test timings and status flags were reported to the local harness. No microphone audio was sent or saved. The first model load took 8.80 seconds including local transfer and initialization.

| Synthetic input | Audio duration | Transcription time |
| --- | ---: | ---: |
| Italian WAV | 3.72 s | 9.78 s |
| English WAV | 3.39 s | 8.83 s |
| English speech recorded as WebM via MediaRecorder | 3.36 s | 17.28 s |

All three results matched the expected words after ignoring case and punctuation. Each had one ordered segment within the clip duration. TXT, SRT and WebVTT content checks passed. The WebM request immediately followed a cancelled inference on the same worker, so its time includes waiting for the worker and is not a codec comparison. These single runs do not establish accuracy on live speech or performance on long recordings.

The main Chrome renderer used about 154 MiB of resident memory before the test, peaked at 1,183 MiB during model loading and inference, and returned to about 205 MiB after termination. RSS was sampled about every 324 ms. It is not the total browser footprint or the size of the model.

After two `NotAllowedError` responses, Chrome granted microphone access on the same origin. Each of four requests returned one live audio track. The test disabled each track before handing it to the library. Stopping the recorder produced a 420 ms WebM clip that decoded to silence on the phone. Discarding a recording rejected with `AbortError`, and disposing the Vue scope left no clip. The last check simulated a late permission grant by delivering a real track after cancellation. All four tracks reached `ended`. The speech in the WebM benchmark above came from a synthetic stream, not the microphone.

## 0.3.0 follow-up: cancellation in a warmed WASM worker

The phone timings above predate the change to yield between decoder steps. A separate desktop test ran the compiled web worker with a Node worker adapter and the same local Whisper model. After warming up with the Italian clip, it cancelled a 39-second synthetic clip about 1.28 seconds into inference and immediately resubmitted the Italian clip. The caller received `AbortError` in about 1 ms in both runs. Before the change the worker still emitted a late result and the next clip took 8.58 seconds. With periodic yields the worker emitted no result for the cancelled key and the next clip took 1.62 seconds with the expected words. These are individual runs, not a cancellation deadline or new mobile measurements.

## 0.1.0 release checks

## Reproduction

Use Node 24 (also tested on 22.16.0) and the pnpm version pinned in `package.json`. Install with `pnpm install --frozen-lockfile`. Run `pnpm lint`, `pnpm type-check`, `pnpm test`, `pnpm build`, `pnpm build:docs` and `pnpm test:package`. The source manifest keeps `0.0.0`; the release workflow applies the published tag before packaging.

`pnpm test` also exercises the Transformers.js web build with stubbed ONNX sessions and no network access. The pnpm patch for 4.3.2 lets subsequent loads and predictions proceed after a session rejects. Upstream [issue #1767](https://github.com/huggingface/transformers.js/issues/1767) was fixed by [PR #1780](https://github.com/huggingface/transformers.js/pull/1780) on 2026-11-23, after 4.3.2. When upgrading to a stable version that includes that fix, remove the patch and its manifest entry, regenerate the lockfile and rerun this test. A broken runtime or a lost GPU device may still require a new worker.

`test:package` packs the built distribution, installs the tarball offline into a temporary consumer, checks the core without Vue or Transformers.js installed, then links the development Vue installation and checks the composables. It builds a separate Vite client and checks that all seven worker scripts are present without embedded WASM binaries. It compares the MIT license, credits and bundled license files to the installed package, checks the Transformers.js and ONNX Runtime notices, and rejects packaged model, WASM and OCR language files.

For browser checks, prepare a [local model mirror](../README.md#self-hosted-assets) with OPUS English to Italian and MODNet. Use the directory containing `Xenova` as the argument to `pnpm test:browser /absolute/path/to/models`. The fixture serves ONNX Runtime from the installed dependency and only listens on loopback. Open the URL printed by the command. Use a fresh origin for each cold trial. No weights are downloaded by the test script.

1. On a fresh origin, choose **Test interrupted loading first**. The fixture returns HTTP 503 for model requests, retries the same instance, then cancels one waiter while another completes the shared load. It verifies translation after the retry. Stop the fixture and start it again on a fresh port for timing.
2. Choose **Test WASM** to translate a fixed sentence, cancel the next request on its first streaming update, translate again and remove the background of a generated 256 by 256 PNG. The test verifies output dimensions and the presence of transparency, not visual quality. Choose **Test GPU** on supported hardware and **Test native** in a compatible browser. The browser manages its own language pack. A first creation may require a user gesture and a download.
3. Choose **Test concurrent canvas**. It cancels an image request after dispatch, then submits 256, 128 and 64 pixel squares concurrently. The worker processes one at a time. The last request is blob-only. All three blobs must keep their dimensions and the transferred canvas must end at 128 by 128. A subsequent two-image batch must preserve that canvas and never increase the input alpha.
4. Reload and repeat. To test missing model servers, run `await fetch('/offline')` in the fixture console, reload, repeat and restore with `await fetch('/online')`. Only model and runtime paths return 503. The app shell still comes from loopback. This is not a disconnected PWA test.
5. Check server logs and browser network requests. The fixture's content policy restricts application fetches to the same origin and local data/blob URLs. No text or local image input belongs in HTTP requests. Native browser component downloads are outside the fixture's control.

For **Test OCR**, place the three [pinned OCR assets](../docs/contents/ocr.md#self-host-the-assets) inside `ocr/` under the same mirror root. No Transformers.js weights are needed for this button. Check that the packed worker recognizes the generated Italian and English signs, preserves line breaks, corrects a sideways image, reports word boxes, reads the cropped high-contrast version and returns an empty result for transparent input. The test also cancels a call and reuses the worker. Use the offline switch to verify a missing mirror fails without fallback.

For camera checks use HTTPS or loopback, an explicitly authorized camera and a non-sensitive test sheet. Verify that opening the OCR page requests nothing. Deny camera access once and check that file input still works. On a permitted run, check the video stops on capture, cancellation and tab hide. Try an angled page, move each corner and compare the scan with and without enhancement. Discard a second capture and verify the first draft is unchanged. For OPUS, repeat the same direction within a minute, then release the worker manually and verify the reviewed text is still available. Do not record, upload or commit camera frames.

## Post-review checks on 2026-12-17

The packed consumer was tested on macOS with the same model revisions as below. Each browser completed the HTTP 503 retry, shared loading with one cancelled waiter, OPUS translation with cancellation on a streaming update and a successful retry, MODNet transparency and dimensions, and the concurrent canvas scenario. Each returned `Buongiorno!` for `Good morning!` and produced three distinct output sizes with a 128 by 128 canvas.

| Browser | WASM | WebGPU (MODNet) | Browser Translator (en to it) |
| --- | --- | --- | --- |
| Chrome 158 | Passed | Passed | Passed |
| Firefox 162.0.1, headless | Passed | No adapter in this session | API absent |
| Safari 26.6.1, WebDriver | Passed | No adapter in this session | API absent |

Chrome also passed WASM, canvas, WebGPU and native translation after reloading with the mirror disabled. The fixture served zero bytes of model and runtime files during the replay. In a separate embedded Chromium 152 session, the native availability call never settled. With the new five-second probe limit the result was `unknown`, with no provider selected and no automatic download.

Mobile browsers, reverse OPUS, NLLB, BRIA and the experimental caption model were not run on hardware. The NLLB selector and adapter were checked against the pinned tokenizer's 202 language tokens.

## Earlier measurements on 2026-12-16

Chrome 158 on macOS, 8 logical processors, Apple Metal 3 adapter. Node 24.15.0 and 22.16.0 on ARM64. Transformers.js 4.3.2. One run per condition, not a performance benchmark. Durations include instance initialization and the first result; each reload uses fresh workers.

| Path | Fresh fixture | Reload | Reload with mirror disabled |
| --- | ---: | ---: | ---: |
| OPUS, WASM | 3494 ms | 4071 ms | 2858 ms |
| MODNet, WASM | 9616 ms | 11279 ms | 10924 ms |
| MODNet, WebGPU | 5757 ms | 3196 ms | 4679 ms |
| Native English to Italian | First create refused | 730 ms | 207 ms |

- OPUS `075406e3c8c2c30634d4a1bd8f00c21d9e162011` and MODNet `fa2fa546052fba4c08921230a26cc69a333fca12`. Weight sizes and SHA-256 values were checked against Hub metadata. Both translation engines returned `Buongiorno!` for `Good morning!` and translated the retry. A separate Vue playground check returned `Buongiorno, come stai?`.
- The cold WASM run served 189,277,972 bytes of weights, configuration, tokenizers, runtime and range probes. The next two runs transferred zero model or runtime bytes. Counts exclude app JS, transport headers and browser-managed native downloads. The cold GPU measurement used a separate fresh origin. Requests contained only fixture assets, never the translated sentence or local image. Native session creation first returned `NotSupportedError` despite reporting `downloadable`; a later explicit attempt succeeded. No fallback ran on the error.
- These initial measurements covered Chrome only. Model availability and cache persistence depend on the browser and device.
