# Vision checks

Development checks on 2026-12-21 and 2026-12-22. Desktop: macOS, Apple M1 Pro, Node 24.15.0 ARM64. Mobile: physical Samsung Galaxy S10. These are local results, not a browser or mobile performance guarantee.

## Background removal

The pinned [U²-Netp model card](https://huggingface.co/BritishWerewolf/U-2-Netp/blob/7112208dbac3a3642496c8d54e2f0f9bb3dc1dc8/README.md) and [MODNet model card](https://huggingface.co/Xenova/modnet/blob/fa2fa546052fba4c08921230a26cc69a333fca12/README.md) both declare Apache 2.0. [Upstream MODNet](https://github.com/ZHKKKe/MODNet#license) explicitly includes the models. Review attribution and distribution terms before shipping weights. The package does not include them. BRIA RMBG-1.4 requires separate commercial terms and was excluded.

### Reproduce the offline benchmark

Use a trusted local mirror with the [repository layout](../README.md#self-hosted-assets) and the model revisions in `src/models.ts`. Each directory needs `config.json`, `preprocessor_config.json` and `onnx/model.onnx`. The benchmark checks the weight size and SHA-256, disables remote loading and starts a fresh process for each model.

```sh
pnpm install --frozen-lockfile
pnpm bench:vision /absolute/path/to/models
```

The script rasterizes four fixed synthetic subjects locally. It uses the same segmentation and alpha compositing code as the worker, with Transformers.js 4.3.2 and ONNX Runtime Node CPU, four intra-op threads. It does not measure download, browser decoding or PNG encoding. Input resizing in Node uses Sharp rather than a browser canvas.

Intersection over union (IoU) thresholds both output and reference alpha at 128. Higher is better. Edge error is mean absolute alpha error on a 0 to 1 scale, restricted to pixels whose horizontal or vertical neighbors within two pixels cross the reference threshold. Lower is better. The reference is the rasterized silhouette multiplied by input opacity. The alpha fixture repeats vertical bands with alpha 0, 128 and 255, so its score includes the artificial band boundaries.

| Synthetic fixture | U²-Netp IoU | U²-Netp edge error | MODNet IoU | MODNet edge error |
| --- | ---: | ---: | ---: | ---: |
| Mug with handle | 0.992 | 0.179 | 0.938 | 0.114 |
| Wheel with thin spokes | 0.377 | 0.557 | 0.540 | 0.312 |
| Portrait with loose strands | 0.981 | 0.319 | 0.991 | 0.177 |
| Mug with input transparency | 0.863 | 0.057 | 0.051 | 0.332 |

Across four rounds per model (16 images each), no output pixel became more opaque than its source. That invariant alone does not establish a good cutout. MODNet, for example, discarded much of the translucent mug. Both models struggled with the wheel. Do not rank general photo quality from these fixtures.

Process peak RSS after each four-image round, in KiB: U²-Netp `555344, 558016, 558016, 558016`; MODNet `494896, 494896, 494896, 494896`. This includes the harness, model verification, runtimes and fixtures. High-water marks cannot prove absence of leaks. The batch iterator limits outstanding work, not memory retained by the caller or the runtime.

### Browser and Node edge refinement

The 0.5 benchmark also reports `results[].refined` on the first pass, using the same model output and the original source alpha. The table above refers to the default path. Compare `edgeMae` and `alphaMae` for each subject, and check the alpha ceiling before and after refinement. Timing excludes refinement; process peak RSS includes it. A better score on a solid mug does not imply a better result on hair or thin spokes.

The browser and Node worker share the same refinement code, but decoding, resizing and inference can differ. The browser worker yields with a timer so it can process cancellation. Test the default and refined variants with the same model on the same input. A native canvas can resample differently from a test adapter, so do not require byte equality across platforms.

For an end-to-end check, run the installed Node consumer on original image bytes with `refineEdges` omitted, then enabled, then disabled. Inspect PNGs on dark, white and saturated backgrounds at native resolution. Check reflected highlights, thin gaps, shadows, color spill and the outer contour separately. A hand-drawn reference is approximate, not ground truth. Never commit input photos, reference masks or cutouts.

### Qualitative photo check

The four Unsplash images already linked in the playground were processed locally at 1,024 pixels wide on CPU. The resulting alpha was composited against white and dark gray. Both models isolated the flower crown portrait. MODNet retained more of the dog's tail. On the car and motorcycle it removed parts of the vehicles. U²-Netp preserved the car and most of the motorcycle, but left some decking near the tires. These are observations without reference masks. Do not bundle the photos or generated cutouts.

### Worker and UI checks

- Both models ran in the compiled web worker with WebAssembly and an offline Node adapter. For each model, `predictBatch` processed three consecutive copies of a generated 480 by 320 PNG, preserving dimensions and the source alpha ceiling. The adapter used Sharp for PNG I/O and simulated canvas operations. It observed one live bitmap at most and zero at the end. This is not a browser rendering test.
- Vitest covers delayed decoding, cancellation at the head and in the queue, failures during drawing, inference and encoding, tensor disposal, invalid shapes, alpha interpolation, padding, canvas ownership and Vue scope disposal. A 512 by 1 strip would resize to 262,144 by 512 with MODNet and 320 by 0 with U²-Netp. Both are rejected before model preprocessing.
- A compiled-site check in Happy DOM with simulated worker responses exercised file selection, independent model activation, preview switching, PNG download links, invalid replacement and clearing object URLs. It did not measure layout or browser memory.
- Chromium 152 on macOS, with a loopback mirror and external requests blocked: checked the comparison flow at 320, 390, 768 and 1,280 CSS pixels, in light and dark themes. On the dog sample each engine exported a 1,024 by 768 PNG with transparent, partially transparent and opaque pixels. Switching views reused the existing output URLs and started no extra worker. Replacing the image revoked both URLs. Cancelling and retrying on the car succeeded. Both WASM models then processed three 256 by 192 inputs apiece, preserving the alpha ceiling and leaving the bound canvas unchanged.
- The [desktop batch check](#desktop-batches-and-memory-2026-12-21) and [Galaxy S10 batch check](#sustained-batches-on-the-phone) cover cancellation, retry and release.

### MODNet on WebGPU, 2026-12-22

Chromium 152 on macOS, Apple M1 Pro. The library used the pinned fp32 MODNet model and matching ONNX runtime from a loopback mirror. External connections were blocked. For the unmodified worker, `device: 'webgpu'` returned a 1,024 by 683 PNG for the flower crown portrait, with 466,643 transparent, 168,924 opaque and 63,825 partially transparent pixels. The automatic device choice produced the same alpha bytes. Compared with `device: 'wasm'`, 58 pixels differed by one alpha level out of 255. The masks were identical at threshold 128. This is a backend consistency check, not a reference accuracy score.

A second worker run counted calls to `GPUComputePassEncoder` dispatch methods and `GPUQueue.submit` inside the worker. The adapter reported vendor `apple`, architecture `metal-3` and `isFallbackAdapter: false`. Each of three batch outputs added 213 compute dispatches and 15 queue submissions. ONNX also loads a WASM runtime for WebGPU, so runtime downloads alone cannot identify the inference backend.

The batch used the portrait, a copy with alpha capped at 128 and a transparent 64-pixel left strip, then the portrait again. No output pixel exceeded its source alpha. Both portrait masks matched the unmodified worker byte for byte. Cancelling a subsequent request after dispatch rejected with `AbortError`; retrying on the same worker reproduced the original mask. Both the worker and test cache entries were released. This check covers one physical GPU, not all WebGPU adapters.

## Desktop batches and memory, 2026-12-21

Chromium 152 on macOS, Apple M1 Pro. A fresh private tab used the ESM entry and workers installed offline from a local 0.4.0 tarball. The page served the pinned assets over loopback, forced WASM and blocked external connections, camera and microphone. No model was loaded before the test action. The checks ran in sequence in a single renderer, not in separate cold browser processes.

Each engine processed three groups of 12 inputs. After 36 results, the harness aborted a new request just after dispatch and retried on the same worker. All four calls rejected with `AbortError` and all four retries succeeded. The cancelled batch pulled only its first input. The harness called `terminate()` after each retry and waited 4.8 seconds before proceeding. No garbage collection was forced.

The table reports resident memory of the test tab's renderer in MiB. There were 669 samples at a median interval of 213 ms (maximum 304 ms) during the batch session, starting at 95.6 MiB. The peak includes initialization and retry. The two rightmost columns are medians from 0.25 to 1.25 seconds after abort, with the worker still alive, and from 2 to 4.5 seconds after termination.

| Engine | Group 1 median | Group 2 median | Group 3 median | Peak | After abort | After termination |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| U²-Netp | 612.1 | 389.8 | 402.0 | 751.5 | 389.3 | 158.7 |
| MODNet | 428.0 | 396.7 | 335.7 | 690.5 | 292.2 | 114.2 |
| Italian OCR | 266.7 | 261.0 | 254.7 | 286.5 | 184.2 | 119.7 |
| English OCR | 224.9 | 240.5 | 230.3 | 266.1 | 237.5 | 189.5 |

- **Cutouts:** use `predictBatch` with four rotating 768 by 512 PNGs containing a circle at different horizontal positions. Each has a half-transparent left strip and a fully transparent right strip, both 32 pixels wide. Check order, PNG type, dimensions and alpha limits in both strips. Close each decoded result before requesting the next. Both models passed all 36 outputs and the retry.
- **OCR:** read six synthetic 1,000 by 620 pages per language six times each in block mode. The pages covered opening hours, pickup instructions, an invoice, a notice, low-contrast text and a JPEG delivery label. They used Arial, Courier New and Times New Roman at 36 to 48 px. Check nonempty word boxes within the image. Compare the full text after NFC normalization, collapsing whitespace and trimming, without removing case, punctuation or accents. All 12 distinct pages matched (348 Italian and 311 English reference characters, zero edits) and repeats were consistent. These are clean typeset samples, not a representative accuracy estimate for photographed documents.
- **Glossary:** in a separate action in the same tab, scan and read the Italian reference page. Three custom entries plus calendar labels produced the expected translation without model initialization. With only calendar labels, OPUS received three prose segments. Overriding `Martedì` on the warm translator required no further inference. This run peaked at 1,166.4 MiB. Median renderer RSS after termination was 529.3 MiB at 2 to 4.5 seconds and 94.1 MiB at 30 to 35 seconds.

No engine's group medians increased on every round. Sampling can miss transient peaks, and the renderer includes the test harness and other browser allocations. Cancellation is not disposal. Neither immediate memory recovery nor absence of leaks follows from this single run. Fourteen test cache entries were removed before closing the tab.

## Galaxy S10 release checks, 2026-12-22

Chrome 159 on a physical Samsung Galaxy S10 (Android 12, 411 by 755 CSS pixels) loaded the ESM entry and workers from the locally installed 0.4.0 candidate. The USB loopback server served the pinned assets and received numerical checks only. The page blocked external connections, camera and microphone access. No model or worker was requested before the start action.

### Scan and glossary

- The test swapped two synthetic canvas tracks inside the same video stream. The camera API rejected the capture, stopped the original track, left the replacement live and detached the preview. This checks track ownership in Android Chrome, not physical camera permission or focus.
- Four-corner cropping and grayscale contrast recovered a 1,000 by 620 page from a larger synthetic image in 491 ms. Italian OCR took 1,419 ms including initialization. All five reference lines matched after NFC and whitespace normalization.
- With three custom entries and the calendar glossary, the English translation took 24 ms with no OPUS initialization or inference. With calendar labels alone the same result took 16,407 ms including the initial model load and three prose requests. `Martedì 10:45` became `Tuesday 10:45`. Overriding `Martedì` with `Tue` on the warm translator produced `Tue 10:45` in 20 ms without another model request.
- Sampled renderer RSS peaked at 1,268.6 MiB during the translation and had a median of 255.5 MiB from 3 to 8 seconds after termination. The page lost visibility after the glossary checks, during the first cutout attempt. The harness terminated that worker and excluded the interrupted attempt from the batch measurements.

### Sustained batches on the phone

A fresh navigation ran the same four sets of 36 inputs as the [desktop batch check](#desktop-batches-and-memory-2026-12-21), followed by an abort and retry per engine. All 144 outputs passed in a 408.4-second session including setup, retries and pauses. All four cancelled calls rejected with `AbortError`, both cancelled batch iterators pulled only one input, and all four retries succeeded on the original workers. All workers were terminated and 14 test cache entries removed. Previously fetched U²-Netp assets could be warm.

Renderer RSS in MiB, from 735 samples at a median interval of 546 ms (maximum 1.5 s), starting at 143.6 MiB. The same renderer covered all four engines. The last two columns use the desktop sampling windows. Only one or two samples fell in each post-abort window, so treat these as spot checks.

| Engine | Group 1 median | Group 2 median | Group 3 median | Peak | After abort | After termination |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| U²-Netp | 517.2 | 503.6 | 509.0 | 796.8 | 483.6 | 183.6 |
| MODNet | 489.8 | 492.0 | 487.2 | 581.0 | 475.4 | 172.1 |
| Italian OCR | 229.8 | 200.3 | 201.6 | 258.7 | 201.0 | 169.5 |
| English OCR | 233.5 | 205.6 | 205.2 | 272.3 | 202.4 | 168.9 |

Both cutout models preserved dimensions, order and the alpha ceilings on the test strips. U²-Netp took 39.3, 38.4 and 38.4 seconds per 12-image group after initialization. MODNet took 47.6, 74.2 and 82.3 seconds. Its throughput declined without a corresponding increase in median RSS. The cause was not isolated. A single run does not establish a memory bound or rule out leaks.

Both OCR languages matched all six distinct synthetic pages and all five repeats per page, with no character edits across the 348 Italian and 311 English reference characters after normalization. This does not measure accuracy on photographs.

### Replacement in the compiled playground

The production OCR page ran on the phone with the worker asset URLs redirected to the local mirror. The observer checked the built-in Italian sample, both drafts and both TXT links in the tab. It reported counts and match flags only. The test did not use the clipboard, save files, or open the camera or microphone.

1. Generating the sample started no worker. **Read text** ran Italian OCR. Approving the reading enabled the source TXT link without starting OPUS. The glossary panel opened with calendar labels enabled. **Translate with OPUS** produced `Monday 9:30` for `Lunedì 9:30`. Approving the translation enabled the second TXT link.
2. **Adjust page** hid both review panels. After **Preview scan** and **Use image**, the harness supplied an invalid preview blob once to simulate failure in the browser decoder. The page reported an error. Both draft strings were unchanged, both original TXT URLs were still live and the failed URL was released.
3. Applying a second, valid scan cleared the drafts and revoked both TXT links. **Clear** left no live object URLs or workers. Four workers were created and terminated, eight test cache entries were removed, and none of the 18 sampled UI states had horizontal overflow.

## OCR and captioning experiments

The [Florence-2 base fine-tuned conversion](https://huggingface.co/onnx-community/Florence-2-base-ft/tree/e88a44eaf3791a35eae0c5a47b3dbcd36e67eb6f) and [upstream model](https://huggingface.co/microsoft/Florence-2-base-ft/tree/f6c1a25888ffc1d945ee8a1a77ac833c7303d46e) declare MIT. Tested the four q8 graphs (`embed_tokens`, `encoder_model`, `vision_encoder`, `decoder_model_merged`), 274,966,163 bytes in total, on CPU and on single-threaded ONNX Runtime Web under Node. This is **not** the existing optional fp32 WebGPU caption demo. Neither experiment ran as part of background removal.

Fixtures: white 800 by 480 PNGs, centered 76 px Arial text, 100 px between baselines, or a solid red ellipse with no text. Used `<OCR>` with up to 100 generated tokens. The vertical bar below marks a line break in the input, not a literal character.

| Input | Florence q8 WASM | Native Tesseract 5.5.1, English |
| --- | --- | --- |
| OPEN TODAY | OPEN TODAY | OPEN TODAY |
| Nuovo orario \| Lunedì 9:30 | Nuovo orarioLunedi 9:30 | Nuovo orario \| Lunedi 9:30 |
| SKU AX-204 \| EUR 29,90 | SKU AX-204EUR 29,90 | SKU AX-204 \| EUR 29,90 |
| No text | `-` | Empty |

Florence CPU returned `0` on the empty fixture. The WASM process reached 1,067,600 KiB peak RSS. The four OCR calls took 45.8, 33.3, 29.3 and 35.1 seconds after loading. With `<DETAILED_CAPTION>`, the same model called the ellipse a circle and described the English sign only as containing text. It cannot supply dependable alternative text without review.

The installed native Tesseract command (`tesseract image.png stdout -l eng --psm 6`) was a diagnostic control, not a measurement of a JavaScript port. It preserved line breaks but missed the Italian accent. The browser implementation below does not depend on the native CLI.

**Decision:** keep captioning experimental and do not ship Florence as an OCR API. Use a separate OCR worker and offer the original beside an editable draft. Keep every model opt-in and independent from segmentation.

## Dedicated Tesseract OCR

The new worker bundles the Apache 2.0 JavaScript loader from `tesseract.js-core` 6.1.2. The LSTM WebAssembly binary and selected compressed language file are [pinned separately](../docs/contents/ocr.md#self-host-the-assets). The default CDN files matched the npm package bytes. Browser checks used the same files on loopback, not a cloud recognition service.

In Chromium 152 on macOS, the built library loaded only the chosen language. The Italian engine read `Nuovo orario` and `Lunedì 9:30` on two lines, including the accent. The English engine read `OPEN TODAY` exactly. Both preserved the two lines and punctuation in `SKU AX-204` and `EUR 29,90`. On the red ellipse both returned empty text, no boxes and a null score. The English model omitted the Italian accent, so language choice matters. Ten consecutive Italian reruns matched. Cancellation rejected with `AbortError` without cancelling a second request. A malformed PNG failed and the next valid image succeeded on the same worker.

With the Italian sign sideways, uncorrected recognition produced unusable text. Tested all four clockwise orientations on each of PNG, JPEG and WebP. With the appropriate rotation, all 12 cases returned the expected two lines, four words and the upright 800 by 480 geometry. No automatic orientation detection is implied.

The compiled playground started no model on sample generation or file selection. Checked word boxes, editable text, approval, TXT contents, revocation after edits, cancellation and reset. Clipboard writes used a local test double. The [packed consumer](RELEASE.md) ran both languages under a same-origin content policy. Turning off the mirror caused a fetch error as expected. Restoring it allowed a new run to complete.

A separate Node 24 process exercised the real WASM engine on the Italian fixture ten times at 800 by 480, ten times at 2,400 by 1,440 and ten more times at 800 by 480. All 30 reads matched. WASM linear memory capacity after each group was 16,777,216, 20,185,088 and 20,185,088 bytes. Process peak RSS was 224,368 KiB including Node, Sharp and the test harness. These are not measurements of browser renderer memory. The small synthetic set does not establish accuracy on real invoices, handwriting or complex pages.

## Translating reviewed OCR text

Checked the compiled OCR page with Happy DOM and a local Node worker adapter. The test used the real Tesseract WASM engine, bundled ELD classifier and both pinned OPUS models in WASM. Sharp supplied decoded PNG pixels instead of a browser canvas. All HTTP asset reads were served from verified local mirrors. The native translation path was tested with a simulated browser session, not a downloaded browser language pack.

1. Read the Italian and English fixtures. Confirm that file selection starts no worker, reading starts only OCR and approving the corrected draft does not load OPUS. Add a greeting, a blank line and `SKU AX-204` followed by a tab and `EUR 29,90` during review.
2. Detect with ELD, then start OPUS separately. `Lunedì 9:30` became `Monday 9:30` and `OPEN TODAY` became `APERTO OGGI`. The invoice tokens, indentation and separators are covered by regression tests. The model received prose, not the SKU, price or time. Quality still requires review: `Nuovo orario` became the literal `New Time`.
3. Approve an edited translation and inspect the TXT blob. Editing it revokes only the translation export. Editing the OCR draft clears both approvals and releases the previous URLs. Clear the page and check that all workers have terminated.
4. Read the English fixture using the Italian OCR dictionary. Replace the draft with two English sentences. ELD suggested English without changing the direction until confirmation. With `Good morning, how are you today? I am going for a walk in the park with my friends.` as one OPUS input, the second sentence disappeared. After separating the sentences, the output contained both the greeting and the walk in the park. This is a regression check, not a guarantee of translation completeness.

## Glossary regression check, 2026-12-21

Replayed the five known A4 reference strings, not a camera capture, on the compiled library with the Italian-to-English OPUS WASM worker under Node 24. Without the calendar glossary, `Martedì 10:45` still came back unchanged. With the default settings the document read `Opening hours`, `Monday 9:30`, `Tuesday 10:45`, `Code AX-204` and `Total EUR 29,90` on five lines. Only `Orari di apertura`, `Codice` and `Totale` reached OPUS. Supplying those three entries as a custom glossary produced the same output with no model initialization. A complete sentence containing `martedì` was passed to OPUS intact.

In the compiled playgrounds with Happy DOM, checked invalid glossary input, mixed translation, replacing terms without reloading a warm worker, resetting on direction change, the local Translator example and suggestions with a Vue I18n placeholder. These checks do not replace a physical phone test of the new controls.

## Review regressions, 2026-12-21

- In the compiled playground with Happy DOM, a failed PNG replacement kept the approved OCR draft and TXT link. A second check simulated a decode failure after applying a new scan, with both the original and translation already approved. In Italian and English, both drafts and TXT URLs survived, the rejected URL was revoked and translation controls stayed hidden during preparation. The camera stream and decode error were simulated; the scan, OCR and translation workers used the real local engines.
- Vitest simulates a video track being removed or replaced inside the same stream. The camera must release its original tracks, leave other tracks alone and refuse to encode a replacement frame. No physical camera was used for these tests.
- Controlled workers exercise simultaneous requests, including malformed updates or results without a request key. No caller receives the unassigned payload. A separate test checks that a raw text translator cannot terminate a shared OCR translation session.

## Camera and OPUS follow-up, 2026-12-21

These checks followed the Galaxy S10 run below. They used Node 24.15.0 ARM64, the compiled playground in Happy DOM, a simulated video stream and Sharp in place of browser image I/O. No physical camera was activated. The document worker, Tesseract WASM and OPUS WASM performed the actual processing from local assets.

- Projected the Italian and English fixtures onto dim trapezoids in 1,000 by 800 JPEGs. Set the four handles at (200, 100), (800, 100), (900, 570), (100, 570) and enabled grayscale contrast. Both 800 by 480 output scans yielded the expected text, including the accented Italian weekday. Previewing a scan did not start OCR. Denying permission, cancelling the preview and discarding an edit each kept the existing reviewed result. Six simulated streams stopped. Tests also cover late grants, page visibility, track loss, double capture, encoding failures and scope disposal.
- Checked default decoding against `num_beams: 1` for ten short samples in each direction, alternating the order. The pinned Transformers.js 4.3.2 decoder takes only the first sampled token. All 20 translations matched. Recheck this assumption before upgrading Transformers.js. Trial ONNX session settings did not consistently reduce process peak RSS across both directions, so runtime memory defaults remain unchanged.
- In a paired run, read and approve the same fixture twice in each language, within the idle window. Each pair created only one translation worker. From the translation action to the editable draft, Italian to English took 1,488 ms then 143 ms, English to Italian 1,607 ms then 140 ms. This includes local asset reads on first use and harness overhead. These are individual desktop observations, not mobile benchmarks. The second pass still ran inference rather than returning a stored translation.
- Reusing a session trades idle memory for lower latency. It does not establish a lower cold peak. Check permission denial, rotation and focus on real mobile cameras before release.

## Galaxy S10 magnifier check, 2026-12-21

A repeat guided scan on the physical Galaxy S10 used the updated four-corner editor and the same five-string A4 reference. The operator controlled the rear camera and adjusted all four handles. The phone reported numerical checks only, without sending the image, recognized text or pointer coordinates. One rear video track opened at 1,920 by 2,560 with no audio, then stopped and detached after capture.

- The smallest measured hit target was 44 CSS pixels. The maximum offset between the text box center and its visible circle was 0.0 CSS pixels horizontally and 0.2 vertically.
- Six touch drags covered all four handles, lasted 721 to 7,583 ms and ended with `pointerup`. Across 1,013 samples the magnifier stayed within the viewport, did not cover the touch point and did not intercept input. The measured zoom was 3× on all six drags. The lens disappeared after each release. All placements were above the handle; the below-handle fallback was covered by automated tests only.
- Chrome dispatched one `contextmenu` event inside the crop area. The handler had prevented its default action. No manual gesture rating was recorded, so this is not independent confirmation of what the operator saw.
- With grayscale contrast enabled, the scan worker returned a 1,228 by 1,351 PNG in 415 ms. OCR returned in 1,535 ms with confidence 95/100. All five strings were present and the entire reading matched the reference after NFC normalization, case folding, trimming and whitespace normalization. This was a new capture and crop, so the result cannot be attributed to contrast or the magnifier alone. Translation was not run in this trial.

## Guided paper scan on Galaxy S10, 2026-12-21

Chrome 159 on Android 12 ran the compiled OCR playground with a temporary Italian guide and a local USB asset mirror. The first attempt ended before capture. The retry exercised the physical rear camera, manual editor, OCR and Italian-to-English translation. The operator controlled framing, capture, corner placement and both approvals. The page reported numeric timings and checks only. The photograph, scan, recognized text and translation were not collected by the test server.

- The preview used one 1,920 by 2,560 rear video track and no audio. The track ended and the preview detached after the shutter action. All four handles moved from their initial positions. Grayscale enhancement was off. The scan worker returned a 1,419 by 1,559 PNG in 491 ms, and the operator applied that preview.
- The OCR worker returned in 1,602 ms including initialization. Its confidence score was 87/100, not an accuracy percentage. The reading contained all five reference strings from the A4 sheet, including the accented weekdays, times, product code and decimal amount. The operator rated it exact and approved the source without a recorded text edit.
- The complete reading was **not** identical to the expected sequence after NFC normalization, case folding, trimming and whitespace normalization. Each reference was checked as a substring, not as a separate exact line. The checks cannot identify extra characters, repetition or reordering without the text. Do not report a perfect transcription or a character error rate.
- OPUS returned five segment results. The last arrived 17,835 ms after translation worker creation, including the initial load. The translation was approved in the playground, not independently scored. The closing page removed eight test cache entries. This was one reference sheet, not a representative document corpus.

## Galaxy S10 camera and OPUS reuse, 2026-12-21

Chrome 159 on the same physical Galaxy S10, Android 12. A temporary loopback test page used the playground's camera, OCR review and translation composables. The compiled scan, OCR and translator workers matched the playground build before redirecting asset URLs to a local mirror over USB. External requests, microphone access and geolocation were blocked. No phone image or recognized text was sent to the test server.

### Consecutive documents

Each direction processed two **different** synthetic 1,000 by 800 JPEGs with dim text and a trapezoidal page. The test applied four known corner coordinates and grayscale enhancement, checked the resulting 800 by 480 PNGs and approved the text for translation. All four OCR strings matched the fixtures exactly. These were not camera photos or a manual test of dragging the corners.

| Direction and document | Scan (ms) | OCR (ms) | Translation (ms) | OPUS state |
| --- | ---: | ---: | ---: | --- |
| Italian to English, 1 | 214 | 983 | 13,797 | New session |
| Italian to English, 2 | 186 | 1,198 | 484 | Reused |
| English to Italian, 1 | 192 | 1,133 | 13,510 | New session |
| English to Italian, 2 | 209 | 1,412 | 738 | Reused |

Translation times exclude the scan and OCR. First-use times include model transfer over loopback and initialization (12,736 ms and 12,327 ms respectively). Only one encoder and one decoder were loaded per direction. The two workers received seven translation requests in total, including two for each second document. The results demonstrate reuse, not a controlled speedup ratio for identical inputs. `Martedì 10:45` remained in Italian on the English draft. The same issue reproduced on desktop with the Italian-to-English model both freshly initialized and reused. Review dates as well as amounts.

Manual release after the Italian pair and automatic release after the English pair both retained the draft. The second worker terminated 60.03 seconds after the final result. One Chrome renderer was sampled 520 times at a median interval of 517 ms. Its sampled RSS peaked at 1,302.1 MiB. Median RSS was 818.4 MiB from 30 to 59 seconds into the idle window and 215.7 MiB from 2 to 4.2 seconds after release. These are process samples, not measurements of the model alone. Do not infer a lower startup peak.

### Physical camera

One rear video track opened at 1,920 by 2,560 with zero audio tracks. The shutter returned a 1,732 by 2,309 JPEG in 225 ms. The track was already ended and the preview detached before scanning. The full-frame grayscale scan and Italian OCR workers returned in 897 ms and 972 ms respectively, with the expected dimensions. The local check did not confirm both lines of the requested test sign. This validates acquisition and processing, **not** real-document accuracy or the cause of the mismatch. No photo was retained or translated. All twelve workers terminated and the test removed 16 model and runtime cache entries.

## Physical Galaxy S10, 2026-12-21

Chrome 159 on Android 12, 411 by 699 CSS pixels in portrait, device pixel ratio 2.625. The compiled playground ran on the phone. A loopback server over USB served the pinned assets, runtime files and public sample photos instead of external hosts. A temporary observer collected event timings, counts and layout checks, not image pixels or recognized text. No camera, microphone, personal files or third-party inference service was used.

Times below run from worker creation to readiness or to the last result, including local asset transfer. Each row is a single observation, not an average or a network speed estimate. The memory column is sampled RSS for the Chrome renderer process, not the JavaScript heap or total device memory. One renderer was observed over 1,657 samples with a median interval of 517 ms. Short peaks may be missed.

| Task | Ready (ms) | Last result (ms) | Peak renderer RSS (MiB) |
| --- | ---: | ---: | ---: |
| OCR, Italian | 504 | 944 | 226.3 |
| OCR, English | 608 | 1,014 | 257.6 |
| OPUS, Italian to English | 14,791 | 16,133 | 1,272.2 |
| OPUS, English to Italian | 12,135 | 13,543 | 1,309.6 |
| OPUS, English to Italian after cancellation | 11,728 | 12,919 | 1,302.9 |
| U²-Netp, dog | 4,141 | 8,309 | 846.4 |
| MODNet, dog | 6,023 | 20,505 | 569.9 |

- Both generated signs were read exactly, with four words and OCR confidence 95/100. The Italian overlay aligned with the four words. ELD identified Italian in 265 ms and English in 206 ms, including worker setup. No translator started before the separate OPUS action.
- `Nuovo orario` and `Lunedì 9:30` became `New Time` and `Monday 9:30`. The first line is too literal. `Opening hours` and `Monday 9:30` became `Orari di apertura` and `Lunedì 9:30`. Both directions preserved the time and line break. Separate approvals exposed both export links. No file was saved to the phone and the clipboard was not touched.
- An additional English-to-Italian run was stopped during loading at 3,321 ms. It emitted no result, kept the existing draft visible and allowed a successful retry. For the three completed OPUS runs the median renderer RSS between 4.5 and 6.5 seconds after termination was 252.7, 256.1 and 260.6 MiB respectively. Model startup dominated the elapsed time.
- Both background removal models produced a transparent 1,024 by 768 PNG. MODNet preserved more of the tail and removed more ground between the dog's legs. Switching back to U²-Netp on a white backdrop started no additional worker.
- No horizontal overflow or clipped action labels were measured across 19 sampled layout states. The OCR page was checked in dark and light themes. All ten observed workers terminated and test-specific cache entries were removed. These checks cover built-in samples, not personal documents, repeated image batches or a full mobile compatibility matrix.
