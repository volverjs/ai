# Changelog

All notable changes to this project will be documented in this file.

## 0.0.1 - 2024-09-16

### Added

- `Translator` class;
- `RemoveBackground` class;
- `useTranslator` vue composable;
- `useRemoveBackground` vue composable;

## 0.0.5 - 2024-10-01

### Added

- Documentation and examples;

### Fixed

- Dependencies update;

## 0.1.0 - 2026-12-17

### Changed

- Transformers.js translation now requires an explicit model. Select `Xenova/nllb-200-distilled-600M` to retain the former non-commercial model.
- Background removal now defaults to MODNet for portraits. Select `briaai/RMBG-1.4` explicitly for general subjects if your license allows it.
- Vue is an optional peer dependency. Install Vue 3.5 or later in the Vue 3 line to use the composables.

### Added

- Native browser translation, language-pair checks and an opt-in fallback to Transformers.js.
- A model catalog with pinned revisions, licenses and weight sizes, plus self-hosted model and runtime directories.
- Automatic WebGPU or WebAssembly selection for background removal and explicit device selection.
- Independent cancellation, shared model loading, retry after failed downloads and automatic cleanup in Vue.

### Fixed

- Worker failures now reject pending calls. A failed model session no longer prevents later requests from running.
- If the browser does not report translation availability within five seconds, the check returns `unknown` without downloading a fallback model.
- The multilingual translator uses the 202 language codes supported by the selected NLLB model, including Korean and Santali in Bengali script.
- Superseded translations and cancelled images no longer replace newer results. Overlapping image requests each return their own file, but only the latest rendering request updates the canvas.
- The examples wait for a user action before loading models. Caption generation is optional and stops when the selected image changes.

## 0.1.1 - 2026-12-17

### Added

- Select `BritishWerewolf/U-2-Netp` for people, pets and objects. This 4.6 MB model runs on WebAssembly and is now used in the playground. MODNet remains the default for portraits in the library.
- Compare the original photo with the cutout on transparent, white or black backgrounds. The playground downloads the transparent PNG regardless of the preview color.
- Copy code examples directly from the documentation. Long lines scroll inside the code block on small screens.

### Fixed

- MODNet no longer leaves holes in the foreground on affected WebGPU devices.
- Background removal preserves transparency in the original image.
- Code examples now align the first line with the rest of the block.

## 0.2.0 - 2026-12-17

### Added

- Find records by meaning, exact terms or a weighted combination of both. Compare all three rankings with a single query embedding.
- Generate embeddings locally with English or multilingual MiniLM in a WebAssembly worker. TypeScript and Vue applications can track progress and cancel work.
- Update a collection without recomputing unchanged vectors. Supply a complete list or just the records to add, replace and remove.
- Precompile and export a portable index to avoid indexing the same catalog on every device. Optionally save vectors in IndexedDB and delete them explicitly.
- Search a Vue combobox by keyword before enabling the model. Selected labels stay visible across searches, and keyword search remains available if inference fails.
- Get consistent results when a mobile keyboard capitalizes ordinary words. Choose whether to preserve the original spelling or lowercase the entire query.
- Try the three search modes on local JSON or CSV data in the playground. Import, update and export indexes without uploading records.
- Use the `volverjs-ai` agent skill for library examples, model selection and guidance on keeping data local.

## 0.3.0 - 2026-12-18

### Added

- Detect the language of text on device with the browser API or the bundled 60-language detector. Check availability before loading either engine and opt in to local fallback.
- Pass an initialized detector to the translator or review the suggested source language first. Uncertain results require manual selection.
- Transcribe local audio with multilingual Whisper Tiny, select the spoken language and export plain text or timed SRT and WebVTT subtitles.
- Record, stop or discard microphone audio without loading a speech model. TypeScript and Vue applications can cancel capture while permission is pending.
- Compare nested YAML and JSON files in the Vue I18n playground. Review suggested translations, check placeholders and plural forms, and export approved changes or an updated target locale.

### Fixed

- The search button now aligns with the form controls. Product variants have distinct descriptions and their labels wrap on narrow screens.

## 0.4.0 - 2026-12-22

### Added

- Read printed Italian or English from a local PNG, JPEG or WebP. Rotate the page, inspect word boxes and confidence scores, then correct and export the text.
- Take a single photo without audio. Straighten the page using four corners and a magnifier, with optional grayscale contrast enhancement.
- Translate reviewed OCR text while preserving line breaks, column gaps and common product codes. Correcting a draft keeps the translation direction and glossary. Approve and export the original and translation separately.
- Supply a translation glossary for an application or a single request, including terms such as `Cod. articolo` and `Ricerca & sviluppo`. Italian and English calendar labels such as `Martedì 10:45` are translated locally by default. Set `calendarGlossary: false` to opt out.
- Remove backgrounds from files and blobs, process batches one image at a time and compare MODNet and U²-Netp in the playground. Batch results never overwrite a preview canvas.

### Changed

- Background removal processes requests sequentially per worker. Images are limited to 25 MiB, 16,777,216 pixels and 8,192 pixels per side. Crop extreme aspect ratios before processing.
- The OCR playground can reuse one OPUS model for the same translation direction. Release it manually or let it close after 60 seconds of inactivity.

### Fixed

- Background removal preserves partial transparency and excludes model padding when scaling the foreground mask.
- Cancelled image requests and stale translation updates no longer affect newer work when an application reuses its request options.
- Cancelling a translation can interrupt a running Transformers.js decoder between steps, so a newer request need not wait for the full discarded translation.
- Vue waits for a conditional preview canvas to mount. The i18n playground can retry a failed worker without discarding approved edits.
- Embedding and language detection report worker failures even when an underlying error contains data that cannot be sent between threads.
- NLLB accepts general Norwegian and Pashto language tags. Whisper accepts Norwegian Bokmål tags such as `nb-NO`.
- Transcribing a recording made in the same session respects its duration limit even if the browser stops late. Imported audio still has a strict five-minute limit.
- SRT exports keep ampersands readable in players that display HTML entities literally.
- The npm package now includes the project license and third-party credits, including the ONNX Runtime license.

## 0.5.0 - 2026-12-23

### Added

- Remove backgrounds on a Node.js server with `@volverjs/ai/node`. Process PNG, JPEG or WebP bytes using local MODNet or U²-Netp weights and return a transparent PNG or WebP buffer. Browser and Vue applications do not need the native dependencies.
- Reuse one CPU model across requests, cancel individual jobs and process batches one image at a time. Queue limits let servers reject excess work instead of accumulating uploads.
- Node inference processes disable ONNX Runtime telemetry on Linux and macOS without changing the host application's environment.
- Opt into sharper contours and reduced color fringing for opaque products and vehicles with `refineEdges: true` on individual images or batches in the browser, Vue and Node.js. Compare the original and refined cutouts in the playground.
- Generate multilingual or English MiniLM embeddings and run semantic, keyword and hybrid searches on a Node.js server without sending text to an inference service.
- Save a private search index to a new `.vvai` file and reuse it in Node.js or the browser. Incremental updates encode only new or changed records.
- Detect 60 languages in Node.js with bundled ELD, without installing native packages or downloading a model.
- Translate between Italian and English on a server with local OPUS models. Check the source language before inference, apply application and calendar glossaries, and reject overlong passages instead of silently truncating them.
- Read Italian and English text from PNG, JPEG and WebP bytes in Node.js. Rotate the page and receive text, confidence scores and word boxes.
- Transcribe WAV audio or mono PCM samples on a Node.js server with local Whisper Tiny. Long clips split at digital pauses while keeping the original timeline. The transcriber retries and flags unusually repetitive passages for review. Export the transcript as plain text, SRT or WebVTT.

### Changed

- The offline search builder now checks the pinned tokenizer, configuration and weights for both MiniLM models. Split long records before encoding: each projected text must fit in 16 KiB of UTF-8. Choose a private output directory on a filesystem that supports hard links.

## 0.6.0 - 2026-12-24

### Added

- Read local PDF files page by page in browsers and Node.js. Extract embedded text, optionally recognize scans in Italian or English, and inspect text sources, word boxes and page previews.
- Review one page at a time with `useDocumentReader` in Vue. In the document playground, zoom in on the original, switch pages without losing edits and export approved text without uploading the PDF.
- Install pinned PDFium, OCR and Node model assets with `volver-ai models install` and check them offline with `volver-ai models verify`. Inference on Node still makes no model downloads.

## 0.6.1 - 2026-12-24

### Added

- Background removal now reports whether to reduce the image size, change the aspect ratio or replace an invalid file. Image OCR uses the same size and format errors. Check `error.code` in browser, Vue and Node.js applications instead of matching decoder messages.

### Fixed

- Browser background removal rejects empty downloads before decoding and no longer forwards fetch or stream error messages that can contain private URLs.

## 0.6.2 - 2026-12-26

### Added

- Use `RemoveBackground.predictPixels` in Node.js to work directly with the cutout's RGBA pixels, including optional edge color corrections, without encoding and decoding a PNG.
- Use `RemoveBackground.predictMask` when you only need the final transparency mask. Both methods return oriented dimensions and preserve the original transparency.

## 0.6.3 - 2026-12-26

### Added

- Guide individual Node.js cutouts with a mask that marks which pixels to remove or keep and which to leave to the model. The same guide works with encoded images, RGBA pixels and alpha masks.
- Soften the transition into undecided regions with `guideMask.feather`. Guides apply after optional edge refinement. At the default radius of zero, undecided pixels match the unassisted cutout. The output never exceeds the source opacity.

### Fixed

- Node.js background removal and image OCR now copy only the admitted bytes if a shared input buffer grows while a request is being submitted.

## 0.7.0 - 2026-12-27

### Added

- Search PDF passages in browsers and Node.js. Each result can cite its document revision, page, original text range and available word boxes, including on OCR pages.
- Search records by keyword without loading an embedding model. Use the same records for semantic and hybrid search.
- Search the full PDF in the document playground and select a result to highlight its passage on the page.

### Fixed

- PDF readers now copy only the checked byte range when a shared input buffer grows during a read.

## 0.8.0 - 2026-12-28

### Added

- Extract dates, currency amounts, email addresses, international phone numbers and labelled identifiers from PDF text or OCR in browsers and Node.js. Each candidate links back to the original page and text range.
- Choose date order, decimal separator and identifier labels. Review ambiguous values separately from format and ISBN-13 checks.
- Highlight fields on the original page in the PDF playground, approve or reject individual candidates and download only approved fields as JSON.

## 0.9.0 - 2027-01-01

### Added

- Try experimental `ImageEmbedding` and `ImageSearch` in browsers and Node.js. Rank a local collection by reference image or English description with independently loaded CLIP encoders.
- Build a portable visual index on Node and search it from catalog metadata in the browser without loading the vision model for text queries. Install the two local models separately with `clip-vision` and `clip-text`.
- Compare sample shapes or local images in the visual search playground. Results identify the reference image or description. A failed selection keeps the previous collection searchable. Downloads start only on request.
- Preview and encode transparent images against neutral gray. Rebuild experimental white-background image indexes before importing them. Text indexes are unchanged.
- Choose `fit: 'contain'` to keep the full image with configurable margins in browsers and Node. Compare framing in the playground. The default `cover` keeps the center crop and its existing snapshot identity.

### Changed

- Node model loaders that verify pinned Transformers.js files now reject a symbolic link as the model root, just like the CLI. Pass the real directory as `modelPath`.
