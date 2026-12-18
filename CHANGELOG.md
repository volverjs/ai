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
