# Release checks

## 0.9.0: Visual search experiment

See the [real-photo benchmark](VISUAL_SEARCH.md) for the opt-in Amazon Berkeley Objects evaluation, its exact data selection, paired framing comparisons and limits. It runs separately from the synthetic release check and CI.

Run `pnpm exec vitest run test/imageEmbedding.test.ts test/visualSearch.test.ts test/visualPlayground.test.ts` and `pnpm build`. Install `clip-vision` and `clip-text` in a private local mirror using the [visual search instructions](../docs/contents/visual-search.md), verify the mirror, then run `pnpm test:visual /absolute/path/to/models`. This packs and installs the library in an isolated consumer, checks types and runs the CPU encoders. No weights or sample images ship with the package.

The fixture combines four colors with three shapes, without captions or filenames as model input. It indexes 12 generated PNGs and queries them with smaller JPEGs at quality 72, then imports the snapshot into the browser index implementation in Node with only IDs and fingerprints. A new Node text encoder searches that catalog with 12 English descriptions. Check EXIF orientation, transparent pixels, invalid images, the 77-token limit, independent tower startup and atomic replacement. Top-1 measures whether the first result matches the original ID. This is a regression test on synthetic images, not evidence about real photographs, multilingual prompts or production suitability.

Compare `pnpm bench:photos /absolute/path/to/models /absolute/path/to/sample contain` with `pad` on the same input. Check `--confirm` separately. The integrated path uses the original bytes, so it avoids encoding a square PNG. Tiny rounding differences can change close scores.

For browser checks, run `pnpm test:browser /absolute/path/to/models` with the verified mirror and select **Test visual search**. In the playground, confirm both model sizes are visible with download details collapsed and expanding them starts no downloads. Check the padding picker and presets at 320 px and desktop widths in both themes. They should each measure at least 44 by 44 CSS pixels. Try a partial hex code and Escape with an active ranking, then a different valid color and Reset. Compare rectangular previews and switch modes and padding after a query. Confirm the collection survives but results and the old index are cleared, and no new inference starts before an explicit rebuild. In the docs playground verify the first download follows **Build index**, image search does not load the text weights, and an English search loads only the missing text assets. Check that **Build index** focuses the description, **Find similar** on the last card reveals the reference and the first result, and editing a submitted description removes its old ranking. Compare black and white transparent shapes in both themes against an empty white image. The preview should use neutral gray and the white shape should not match the blank image exactly. Reject a mixed selection containing a broken file, then cancel a replacement and search the original collection again. Confirm a canceled operation cannot publish stale results, **Clear all** releases the workers and previews, and files and queries do not leave the device. Measure peak memory and latency separately on each target device before recommending a catalog size.

On a touch device, try **Keep** with a partial code after applying a custom color. It must restore that color, not white, and preserve the ranking. Check that the elapsed time and indeterminate progress are visible during startup. Model-file percentages must not imply that indexing has finished. Check the image counter, stop mid-build and retry. Observe worker creation and termination: release the image worker after indexing, reuse the catalog vectors for **Find similar** without inference, and terminate the previous model before switching between text and external image queries. Record both cold and repeated timings, the cost of switching, peak renderer RSS and RSS ten seconds after clearing.

## 0.8.0: Structured extraction

### Field extraction checks

Run `pnpm exec vitest run test/documentFields.test.ts test/documentReader.test.ts test/pdfFields.test.ts test/pdfFieldReview.test.ts` and `pnpm build` followed by `pnpm test:package`. The isolated package test checks the browser and Node declarations, native text and rotated pages, exact offsets and pending decisions before adding optional inference peers. For the benchmark, provision `pdfium` and `ocr-en` in a trusted local directory and run `pnpm bench:fields /absolute/path/to/models` after building.

The fixture has five synthetic English pages with one annotated candidate per kind on each page, plus one negative page. It runs both embedded text and forced OCR on the same pages. A true positive requires the same page, kind and exact printed string, matched once. A changed spelling counts as a false positive and a missed reference. `wrongValue` counts mismatched normalizations or validation states among exact matches. Invalid and ambiguous candidates are expected detections, not usable values. This measures a small regression fixture, not independent accuracy on real documents.

On 2026-12-27, macOS ARM64, Node 24.15.0, PDFium and the pinned English OCR assets produced the following counts. Precision is TP / (TP + FP), recall is TP / (TP + FN). There were no `wrongValue` errors among exact matches.

| Kind | Native TP / FP / FN | Native precision / recall | OCR TP / FP / FN | OCR precision / recall |
| --- | --- | --- | --- | --- |
| Date | 5 / 0 / 0 | 100% / 100% | 5 / 0 / 0 | 100% / 100% |
| Amount | 5 / 0 / 0 | 100% / 100% | 5 / 0 / 0 | 100% / 100% |
| Email | 5 / 0 / 0 | 100% / 100% | 2 / 2 / 3 | 50% / 40% |
| Phone | 5 / 0 / 0 | 100% / 100% | 5 / 0 / 0 | 100% / 100% |
| Identifier | 5 / 0 / 0 | 100% / 100% | 5 / 0 / 0 | 100% / 100% |

Use a local synthetic PDF to check the playground. Confirm it runs only on explicit request, highlights the original word boxes, distinguishes approval from validation, and excludes pending, rejected and draft text from the download. Change rules and files, reread the same page and navigate while checking that old URLs stop working. Never store real contacts, document IDs or full OCR output in fixtures or logs.

### Field review in Chrome

On 2026-12-28 before the final extraction-rule review, desktop Chrome 158 showed the first field after extraction at 28 widths from 320 to 1,500 CSS pixels. Selecting the same field again restored its position at all seven zoom levels on five widths. The synthetic download contained only the approved records. The physical Galaxy S10 (Android 12, Chrome 159) also retained focus after 14 decisions and restored both amount boxes at 400% after touch panning. A synthetic PDF was supplied at the file input over a USB loopback harness, not through the Android file picker. Chrome confirmed the JSON download. Check link revocation after navigation finishes, not while the previous reading is still current and the download control is temporarily hidden.

After review, Chrome 158 repeated the 28 layout and 35 zoom checks on the release candidate. The JSON downloads contained five approved native candidates and one approved OCR candidate respectively. Six deliberately ambiguous values could not be approved. A separate OCR pass reproduced the two misread email addresses from the synthetic benchmark. The phone run above predates the final rule changes.

### Public PDF comparison

On 2026-12-28, a separate check used 25 pages from six public US government PDFs: IRS forms W-9, 1040 and 4506, USCIS form I-9 and Census Bureau retail and residential sales reports. Compare strings by page and kind against `pdftotext -layout` using numeric date, dollar amount and ASCII email patterns. Count each occurrence once, ignoring spacing in amounts. This is a comparison with another text parser, not a human-labelled accuracy estimate. It does not evaluate phone numbers or identifiers.

On macOS ARM64, Node 22.16.0 and 24.15.0, native extraction matched all 10 date, 43 amount and 12 email references. The 43 amounts with a bare dollar sign and five two-digit dates stayed ambiguous. With English OCR forced on Node 24, 32 of 43 amounts matched and eight additional amount candidates appeared. Three of those passed format checks with a pound sign absent from the native page text. They stayed pending. Compare the original currency symbol before approval.

## 0.7.0: Document search

### Passage checks

Run `pnpm exec vitest run test/documentReader.test.ts test/documentSearch.test.ts test/pdfSearch.test.ts test/pdfViewport.test.ts`. After `pnpm build`, run `pnpm test:package` to check a synthetic three-page PDF with a rotated page and a blank page. With both pinned MiniLM models available, run `pnpm test:node-search /absolute/path/to/models` to compare keyword, semantic and hybrid top-1 retrieval. The fixture labels eight English queries against eight passages on four synthetic pages. On macOS ARM64, Node 24.15.0, both encoders ranked the expected passage first on eight queries in semantic and hybrid mode. The shared keyword ranker did so on five. This is a smoke test with hand-picked prompts, not an independent accuracy estimate.

On 2026-12-26, a four-page synthetic PDF with embedded text, an image-only page, a rotated page and a blank page produced identical passages and boxes on Node and with the web worker running through a Node adapter. Verify each quote against the exact page slice and each available box against visible ink. Verify stale highlights disappear on a new query or reading mode. On a real browser, check cancellation during OCR and model loading, selection at each zoom level, full screen and keyboard focus. Do not include private documents or queries in logs or fixtures.

### PDF navigation experiment

On the same Node setup, the parser child rendered alternating native pages 1 and 3 of a 16,470-byte synthetic PDF, with preview enabled and OCR off. Each run discarded the first timing and kept 12 more. Times included startup where applicable, the IPC round trip and a preview digest, not process shutdown. Opening a new child for each request took 82.3 ms median, versus 5.4 ms reusing an open parser. Maximum sampled child RSS after replies was 91.3 MiB and 133.8 MiB respectively. Preview digests matched. This is an internal protocol experiment, not a public random-access API or a browser memory bound. Search uses one sequential session without previews. Keep closing it on completion, cancellation or idle timeout and reopen only the selected preview until browser memory and lifecycle tests justify a longer-lived session.

### Browser passage checks

On 2026-12-27 the development playground was checked in desktop Chrome 158 and on a physical Galaxy S10 (Android 12, Chrome 159). Use synthetic PDFs with a bottom-of-page identifier, an image-only page, a rotated page and a blank page. Verify focus, scrolling to a citation and zoom from 100% to 400%. A malformed PDF should show one document error. Cancel OCR on a 100-page document and retry in text-only mode. Check that the last page is searchable. Cancel model loading and retry with keywords without returning stale results.

The phone run supplied synthetic `File` objects and verified model assets over USB, not the Android file picker or a mobile network. On a six-page manual, the first hybrid query including model initialization and indexing 24 passages took 27.7 s. A subsequent semantic query took 148 ms. Renderer RSS peaked at 1,200 MiB during model loading and fell to about 235 MiB ten seconds after clearing the document. These are individual observations, not estimates of model-only memory or download time. Keep keyword search available without an encoder.

## 0.6.3: Guided masks

### Guide mask checks

Run `pnpm exec vitest run test/guideMask.test.ts test/nodeRuntime.test.ts` and, after `pnpm build`, run `pnpm test:node /trusted/models` with both CPU models. The installed consumer checks guide snapshots, EXIF mismatch and retry, fixed colors, partial source transparency, neutral guides and the alpha planes of PNG, WebP, RGBA and mask output. The distance tests compare the two raster passes with a direct nearest-anchor calculation, including single rows, single columns and overlapping transitions. The Node runtime tests grow shared image and guide buffers between validation and copying and check that only the admitted bytes reach the child. The native smoke test checks rejection of malformed guides and admission of a valid one without downloading weights.

On 2026-12-26, a synthetic 32-pixel row used the prior `128 + 8 * (x - 15.5)` with opaque source pixels. The first eight pixels were fixed background and the last eight fixed foreground. The largest adjacent alpha step fell from 68 to 26 out of 255 with a four-pixel transition. The binary silhouettes at threshold 128 were identical. After averaging adjacent pairs to halve the resolution, the largest step was 72 without feathering, 42 when feathering first and 45 when applying a two-pixel transition after resizing. These are measurements of a controlled boundary, not a general quality or speed estimate.

A step in the middle of the undecided band stayed sharp. When the intended sharp edge coincided with the last fixed background pixel, feathering softened it unnecessarily. Keep `feather: 0` for that case and review thin structures and shadows at the final display size.

With refinement enabled, compare each undecided pixel against an unassisted refined PNG. The RGBA bytes must match throughout the undecided region at `feather: 0`, and outside the transition for nonzero radii. Compare keep hints with the oriented source rather than the refined prediction. A synthetic dark edge checks that a keep hint protects a pixel from color correction without depriving its neighbors of color evidence. Check zero RGB at zero alpha and partial transparency separately.

## 0.6.2: Raw cutouts in Node.js

### Raw output checks

After `pnpm build`, run `pnpm test:node /trusted/models` with the pinned U²-Netp and MODNet files on Node 22 and 24. The installed consumer compares RGBA with a decoded PNG and the mask with its alpha channel. It covers partial transparency, zero RGB under transparent pixels, EXIF orientation, WebP input, optional refinement and retry. Each output must have its own exact-length backing store. Transfer it over a `MessageChannel` and verify that the sender is detached while the recipient retains exactly the output bytes. The regular package checks also verify the channel literals and `MessagePort` transfer lists in a strict NodeNext consumer without DOM types.

The native smoke test shared with Windows CI checks raw option and input validation, queue saturation across formats and clean failure with no installed model. It does not download weights or verify segmentation quality.

On 2026-12-25, strict NodeNext consumers without DOM types passed on TypeScript 5.7.3 with `@types/node` 22.13.4 and TypeScript 5.9.3 and 6.0.3 with `@types/node` 24.19.5. TypeScript 5.6.3 with `@types/node` 22.13.4 rejected generic typed arrays and buffers in both 0.6.1 and the 0.6.2 candidate. The raw output checks include using each backing buffer directly in a `MessagePort` transfer list.

On 2026-12-25, a local macOS ARM64 check used Node 24.15.0, Sharp 0.35.6 and U²-Netp with `refineEdges: true` and one active job. The inputs were synthetic square JPEGs with a noisy background, hard contours and a circular opening. Time each call through receipt of raw bytes, including decoding the PNG with Sharp when using `predict`. After warming each path, alternate PNG, RGBA and mask with the reverse order for six rounds. Compare pixel hashes outside the timed interval. All RGBA bytes and alpha planes matched, including at the pixel limit.

| Side | PNG plus decode | RGBA | Alpha only |
| --- | ---: | ---: | ---: |
| 1,024 px | 1,107 ms | 1,659 ms | 1,279 ms |
| 4,096 px | 4,103 ms | 3,374 ms | 3,023 ms |

These are medians under load, not a speed guarantee. At 4,096 px the PNG was 5,236,054 bytes, compared with 64 MiB of RGBA and 16 MiB of alpha. In three fresh processes per method, median sampled parent RSS peaks were 145, 254 and 86 MiB respectively. Median peaks of the simultaneous parent and child sum were 480, 498 and 501 MiB. The median sampling interval was 110 ms, with gaps up to 648 ms. Sampling can miss transient peaks and adding RSS can double-count shared pages. A smaller output does not necessarily mean lower total memory.

## 0.6.1: Image diagnostics

Run `pnpm build`, `pnpm test:package` and `pnpm test:node /trusted/models` with both pinned cutout models. Check that empty, unsupported, truncated and animated inputs fail separately from byte, pixel and model resize limits. A failed prediction must not break later work. Run the [Node media checks](#050-node-inference-and-detection) for both OCR languages. When updating Sharp, verify that its native pixel guard still reports `ERR_AI_IMAGE_LIMIT` through the public API.

Run `pnpm bench:vision /trusted/models` with Node 22 and 24. This exercises the TypeScript sources directly, without Vite. On 2026-12-24, Node 22.16.0 and 24.15.0 produced identical segmentation and refinement scores on all four [synthetic fixtures](VISION.md#reproduce-the-offline-benchmark) with both models.

On 2026-12-24, a local macOS ARM64 comparison against 0.6.0 used a synthetic product with a handle opening, highlights and hard edges. For each of MODNet and U²-Netp, the PNG, EXIF-rotated JPEG and partially transparent PNG inputs produced byte-identical PNG results across versions with refinement off and on (12 comparisons). Omitting the model matched explicit MODNet. This checks compatibility, not segmentation accuracy on real photographs.

## 0.6.0: Document reader

Run `pnpm build` and `pnpm test:package`. Before installing any native peer the consumer exercises the CLI and the real PDFium WASM from the locked development package, including page rotation, bounding boxes, cancellation, corrupted assets, missing OCR, malformed input and a 101-page file. No PDF engine binary or document fixture belongs in the tarball.

For the [playground](../docs/contents/documents.md), test a mixed PDF with a digital page, an English image-only page, a rotated page and a blank page. Check text-only, automatic and forced OCR. Compare word boxes with the visible page, navigate while editing, cancel an active read, retry, clear the document and check that approvals and download URLs do not survive a replacement. For the offline browser consumer, add `pdfium.wasm` and `ocr/` to the trusted model root, select the local PDF and choose **Test PDF**. Test encrypted and invalid PDFs separately.

At 320, 360, 390, 1,024 and 1,440 CSS pixels, check the header and preview toolbar for clipping. With an A4 portrait page, the editable text area should fill its wrapper. Check zoom, double-click, dragging, touch scrolling, keyboard panning, fit to width, full-screen navigation and Escape. Zooming or opening the preview must not start a PDF worker or invalidate the draft. Changing pages must reset the scroll position while preserving each edited draft.

### Document playground checks

On 2026-12-23, Chrome 158 on macOS displayed the development build at widths of 320, 360, 390, 1,024, 1,280 and 1,440 CSS pixels. The version label was hidden at 320 px. At 1,440 px the A4 OCR editor and its wrapper both measured 698 px high. The same canvas survived opening and closing the full-screen dialog. Zoom, panning and box visibility did not start new workers. Tested keyboard focus, draft retention, cancellation and a jump to page 100. Narrow desktop viewports are not device tests.

On the physical Galaxy S10 (Android 12, Chrome 159, 411 by 699 CSS pixels, DPR 2.625), a USB loopback harness supplied synthetic PDFs at file selection and served verified local assets with HTTP caching disabled. The observer counted worker lifetimes and compared normalized readings with the references on the phone. The A4 native page and its image-only copy both matched, with 58 boxes each. The median time from worker creation to result over five reads each was 489 ms for embedded text and 4,388 ms for Italian OCR. Cancelling an OCR pass after about 582 ms preserved the previous page, and retry succeeded. A mixed document included an English scan, a rotated page and a blank page. The 100-page text PDF returned every page in order (median 432.5 ms, 95th percentile 468 ms), followed by a direct jump to page 90. All 116 workers terminated, including the cancelled request. No horizontal layout overflow or clipped labels were measured in 257 sampled states. The synthetic input adapter did not test the Android file picker.

The phone's Chrome renderer RSS was sampled 1,814 times at a median interval of 517 ms. Median RSS before reading was 177.3 MiB. Sampled peaks were 446.7 MiB during A4 OCR and 330.3 MiB during the sequential 100-page test. Median RSS 10 to 15 seconds after clearing the final document was 199.4 MiB. The page selector reopens the PDF, so reads include worker startup and local asset transfer. Sampling can miss transient peaks; this is neither total device memory nor proof of leak-free operation.

On macOS ARM64 with Node 24.15.0, iterating the same 100-page synthetic A4 file in a single `read` call with previews used one child process. The consumer checked and discarded each page instead of building an array. A system sampler captured 57 readings (median interval 227 ms): parent and child RSS peaked separately at 200.9 and 218.9 MiB. The highest simultaneous sum was 414.9 MiB, which can count shared pages twice. The child exited at the last page. The parent reported 46.3 MiB before the run and 42.9 MiB four seconds later. A forced request timeout, cancellation during a separate OCR read and a successful explicit retry also passed. This measures the desktop Node API, not browser memory or a 100-page image-only workload.

### OCR accuracy

After `pnpm build`, run `pnpm bench:ocr /trusted/models /private/photographs it` (or `en`) with Sharp installed and the corresponding OCR assets. Use one private directory per language and condition. Pair each `page.jpg`, `page.png` or `page.webp` with `page.jpg.txt`, `page.png.txt` or `page.webp.txt` containing its independently transcribed UTF-8 reference. Limit each normalized reference and reading to 10,000 UTF-16 code units. Use nonempty reference pages and the same orientation as the inputs. The command reports aggregate edit counts and error rates per Unicode code point and per whitespace-delimited word, after NFC and whitespace normalization. It preserves case, punctuation, accents and digits. It does not report page content or file names.

Keep authorized photographs, references and results outside the repository. Include varied layouts, lighting, perspective, device resolutions and printed type sizes. Report sample counts, separate clean scans from photos and reserve a held-out set. A synthetic pass is not an estimate of real document accuracy.

#### Camera samples, 2026-12-23

Source: Jean-Christophe Burie, Joseph Chazalon, Mickaël Coustaty, Sébastien Eskenazi, Muhammad Muzzamil Luqman, Maroua Mehri, Nibal Nayef, Jean-Marc Ogier, Sophea Prum and Marçal Rusinol, *ICDAR2015 Competition on Smartphone Document Capture and OCR (SmartDoc)*, ICDAR 2015. [Challenge 1, release v2.0.0](https://github.com/jchazalon/smartdoc15-ch1-dataset/releases/tag/v2.0.0), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Verify `models.tar.gz` and `frames.tar.gz` against `sha256.chksum`. This test does not use SmartDoc-QA or Challenge 2. Challenge 1 provides geometry, not OCR transcripts. We transcribed one printed region per source from the edited originals before running OCR. No training or fine-tuning used the images.

Use the following rectangles in `02-edited` pixels (2,481 by 3,507, left/top inclusive, right/bottom exclusive). Keep printed line-end hyphens, exclude decorative bullets and use `F1` for the subscript. Twelve source pages are English; only `patent001` is Italian.

| Source | Left, top, right, bottom |
| --- | --- |
| datasheet002 | 65, 1024, 975, 1385 |
| datasheet003 | 1220, 470, 2390, 1128 |
| letter001 | 340, 2170, 2240, 2496 |
| letter003 | 225, 2050, 2300, 2203 |
| letter004 | 272, 1675, 1934, 1944 |
| magazine003 | 180, 240, 2290, 974 |
| magazine005 | 14, 1404, 1240, 1600 |
| paper001 | 90, 250, 2310, 700 |
| paper002 | 100, 430, 2320, 810 |
| paper003 | 90, 530, 2310, 855 |
| paper005 | 80, 435, 2340, 835 |
| tax004 | 773, 4, 1850, 118 |
| patent001 | 270, 2426, 1277, 2746 |

For each source and each of five backgrounds, keep frames with all four corners inside the 1,920 by 1,080 image. Rank by the largest ratio of longer to shorter opposite sides. In each extreme quartile (round the count down) take the largest projected page by area. Use the annotated corners and a bicubic perspective transform into the original rectangle. For `04-corrected-nexus` stills scale the rectangle to 1,626 by 2,300 and round its edges. Save all crops as PNG. Run `bench:ocr` per language using Node 24.15.0 on macOS ARM64, `auto` layout and the pinned dictionaries. Sum edit counts before dividing by the total reference length.

| Source | Regions | Character edits / reference | Word edits / reference |
| --- | ---: | ---: | ---: |
| Edited originals | 13 | 9 / 1,759 (0.51%) | 6 / 276 (2.17%) |
| Rectified Nexus 7 stills | 13 | 54 / 1,759 (3.07%) | 18 / 276 (6.52%) |
| Less oblique video frames | 65 | 5,878 / 8,795 (66.83%) | 1,223 / 1,380 (88.62%) |
| More oblique video frames | 65 | 6,037 / 8,795 (68.64%) | 1,252 / 1,380 (90.72%) |

The 130 frames had 67.74% character error and 89.67% word error overall. Within each source, ordering the ten crops by grayscale standard deviation gave 87.78% character error on the two lowest-contrast crops and 71.32% on the two highest. These overlapping subsets are not additional samples. Blur, occlusion, layout and framing also vary. The stills can include imperfect crops. Do not infer a causal effect of resolution or perspective alone.

Use a focused still rather than a preview frame where possible. These are repeated regions from one capture device, not independent full pages or a representative accuracy estimate for Italian. A held-out full-page set with multiple capture devices and more Italian originals is still needed. Do not automatically approve a recognized field based on these results.

## 0.5.0: Node inference and detection

Run `pnpm build` then `pnpm test:package` on Node 22 and 24. The offline consumer checks browser and Vue before linking native peers. It verifies that the Node entry loads without those peers, reports them missing on `init()`, type-checks with NodeNext without DOM types, and fails closed on a missing local mirror after linking the peers. Vitest uses a controlled child process to cover admission limits, aborts, ordering, timeouts, crashes, retry and shutdown.

For actual CPU inference, provision the [two pinned model directories](../docs/contents/remove-background.md#run-on-a-node-server) and run `pnpm test:node /absolute/path/to/models`. This installs the tarball in a temporary consumer, links the local development copies of the optional peers and exercises PNG and WebP output, EXIF orientation, a partial alpha ceiling, malformed and multi-frame input, concurrent requests, cancellation, retry and batch order. No model is downloaded. Both models also run with `refineEdges: true` for PNG, rotated WebP and batch input. A subsequent unrefined prediction must reproduce the default PNG. `pnpm bench:vision /absolute/path/to/models` uses the same asset checks and reports [refined and default mask errors](VISION.md#reproduce-the-offline-benchmark) but times segmentation only, without refinement, IPC or encoding.

For search, provision [both MiniLM revisions](../docs/contents/semantic-search.md#run-on-a-node-server) and run `pnpm test:node-search /absolute/path/to/models`. The installed consumer checks normalized vectors, overload, abort, cross-entry `.vvai` import, a missing mirror on a strict restore, keyword search, rejection of the wrong vector space and incremental changes. `node test/precompile.mjs` also checks the offline CLI path restrictions and exclusive publication. Use a private filesystem supporting hard links.

For language support, install [both pinned OPUS directions](../docs/contents/translator.md#run-on-a-node-server) in a private local mirror. Run `pnpm test:node-language /absolute/path/to/models`. The offline package smoke test first exercises ELD, uncertainty and glossary-only translation with no peers. The model-backed check covers automatic and explicit source selection, sentence boundaries, whitespace, glossary matching, token limits, cancellation, overload and retry. Repeat with remote fetching disabled. Confirm that failed requests never return partial output or raw native errors.

For media, provision the [OCR assets](../docs/contents/ocr.md#run-on-a-node-server) for both languages and [Whisper Tiny](../docs/contents/transcription.md#run-on-a-node-server) in a single model root. Run `pnpm test:node-media /absolute/path/to/models /path/to/it.wav /path/to/en.wav`. The test generates its own images. Use synthetic speech only, with the following fixtures or equivalent voices. On macOS, run these commands in a new private directory with the Alice and Samantha voices installed:

```sh
say -v Alice -r 150 -o it.aiff 'Buongiorno, il treno per Milano parte alle nove. Per favore controllate il numero del binario.'
say -v Samantha -r 140 -o en.aiff 'Good morning, the train to London leaves at nine. Please check the platform number.'
afconvert -f WAVE -d LEI16@16000 -c 1 it.aiff it.wav
afconvert -f WAVE -d LEI16@16000 -c 1 en.aiff en.wav
```

The smoke test checks the first and last phrase, not word accuracy. Inspect the full transcript and timestamps. Also test a missing or corrupted model, a linked dictionary and a retry. Keep uploads, model files, recordings and generated subtitles out of the tarball.

### Native release checks

`test/native.mjs` runs a one-pixel Sharp PNG round trip, an offline ONNX CPU Identity graph through the runtime resolved by Transformers.js, ELD, a child-process startup failure against an empty mirror and an exclusive VVAI save/restore. `pnpm test:package` runs it after linking the native peers in the temporary consumer. The Windows x64 jobs in the reusable test workflow install the Linux build artifact in a clean subdirectory and resolve the peers from the locked checkout. These checks cover Node 22 and 24, not Windows ARM64 or accuracy with real weights. A static check of PE machine types alone is not a Windows runtime test.

For Linux, use the official Node 24.15.0 Debian Bookworm slim image with `fontconfig`, `fonts-liberation` and `libgomp1`. Install Sharp 0.35.6 and Transformers.js 4.3.2 before the offline step. Run as a non-root user with the network disabled, a read-only root filesystem and model mounts, writable temporary storage, two CPUs and a 2 GiB memory limit. Copy the native, cutout, search, language and media consumer tests next to the installed package and pass the same model paths and fixture files as above. Distinguish emulated x64 from native ARM64. Do not mount credentials, the Docker socket or the development checkout.

### Long speech checks on 2026-12-23

On macOS ARM64 with Node 24.15.0, use [Google FLEURS](https://huggingface.co/datasets/google/fleurs/tree/70bb2e84b976b7e960aa89f1c648e09c59f894dd) (Conneau et al., CC BY 4.0), `it_it` and `en_us` development splits. Check archive hashes against the pinned revision. For each language, take the first reading of each distinct sentence ID in TSV order, skipping clips outside 3 to 20 seconds and those that would exceed five minutes with a quarter second of digital silence after each clip. Stop above 293 seconds, then pad with zeros to exactly 300 seconds. Keep the 16 kHz mono float samples. No reference text is passed to the recognizer. Use a longer deadline on a loaded host.

Compare the concatenated normalized references (fourth TSV column) to the returned text using word-level Levenshtein distance. Normalize both with NFC and lowercase, then extract runs of letters, marks and digits. Count substitutions, insertions and deletions relative to reference word count. Numbers and written forms are not reconciled. The same recordings informed the fix, so these are regression samples, not independent accuracy estimates.

| Five-minute fixture | Clips | Reference words | Word errors, dev.6 | Word errors, candidate | Timed cues, candidate |
| --- | ---: | ---: | ---: | ---: | ---: |
| Italian | 20 | 516 | 353 (68.4%) | 234 (45.3%) | 42 |
| English | 32 | 643 | 538 (83.7%) | 213 (33.1%) | 44 |

Also test minutes 1 through 6 of [LibriVox, Alice's Adventures in Wonderland, chapter 1](https://archive.org/details/alice_in_wonderland_librivox), `wonderland_ch_01.mp3`, converted to 16 kHz mono PCM16 before clipping. Unlike the two assembled fixtures, this is continuous human narration without inserted gaps. The candidate returned 115 non-overlapping cues, ending at 299.8 seconds. No aligned reference was used for this recording. All three recordings exported SRT and WebVTT with increasing timestamps. Review every transcript: the model still misrecognizes and omits words. The English compilation and the narration triggered repetition recovery; the Italian compilation did not. Frequent digital pauses and retries can increase CPU time.

### Local checks on 2026-12-22

The optional peers were linked from the checkout, not freshly installed for every platform. The initial Node build preserved all seven web workers. Browser refinement and the shared media engines change the background removal, OCR and transcription workers. Check that the other four worker assets still match the 0.4.0 release and no Node timer or native import appears in a browser build.

On macOS ARM64 with Node 24.15.0, a worker-thread adapter ran the 0.4.0 web embedding worker with local ONNX WASM and the two pinned models. For each model, four short English records were encoded independently by WASM and CPU. Both sides imported and re-exported the other side's snapshot byte for byte with no re-encoding. The lowest paired cosine exceeded 0.99. First results agreed on four English queries with L6 and four Italian queries with multilingual L12 in both semantic and hybrid mode. The Italian shipping question ranked the wrong document first on both runtimes. This is an interoperability check, not a browser session or production accuracy estimate.

The 100-record multilingual CPU fixture gave 18/20 hybrid Hit@1 and 19/20 Hit@3 with stable ranks across three rounds. The larger run was stopped under memory pressure. Do not compare timings from this check with the earlier benchmarks.

A Node 24 loopback harness reused one instance per model with `maxPending: 2`. Six concurrent requests yielded two valid PNGs and four `ERR_AI_BUSY` responses mapped to HTTP 503 by the harness. A two-frame APNG, animated WebP, truncated JPEG and non-image input were rejected. A valid retry then succeeded. U²-Netp also processed a 4,096 by 4,096 solid PNG. This is a functional limit check, not a throughput or memory guarantee.

With a separate temporary mirror, initialization failed for missing weights and for an equal-size corrupted model. Restoring the verified files allowed the same instance to start. A 16-bit PNG, grayscale PNG and CMYK JPEG produced 8-bit sRGB PNGs with alpha. Native inference has not been validated on Linux or Windows here.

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
3. Choose **Test concurrent canvas**. It cancels an image request after dispatch, then submits 256, 128 and 64 pixel squares concurrently. The worker processes one at a time. The last request is blob-only. All three blobs must keep their dimensions and the transferred canvas must end at 128 by 128. The 128-pixel preview and the subsequent two-image batch use `refineEdges: true`. The batch must preserve that canvas and never increase the input alpha. In **Examples > Remove background**, run the same model with refinement off and on. Check the switch does not initiate inference, each mode restores its own preview and download name, and clearing removes all previews.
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
