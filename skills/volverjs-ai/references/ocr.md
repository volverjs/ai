# Camera, document preparation and OCR

Requires the 0.4 API. Keep file input available if camera access is denied. Capture, page correction, OCR and translation are independent choices. See the [OCR guide](https://volverjs.github.io/ai/#/ocr).

1. On a user action, call `await startCamera(video, { signal })` with an unused muted inline video. Call `capture()` on a separate shutter action or `stop()` to discard. The session takes one JPEG without audio. Neither step starts inference.
2. Optionally call `prepareDocument(image, { corners, rotation, enhance, signal })`. Use four normalized points in the rotated preview, clockwise from the top left. The result is a PNG. Keep the old image and drafts until the replacement opens successfully.
3. Choose the printed language explicitly (`it` or `en`). Tesseract needs about 4.5 MB for Italian or 5.8 MB for English on first use. Mirror the exact WASM and compressed language files in `ocrAssets` under a trusted `assetBaseUrl`. No ONNX model or GPU is required for OCR.

```typescript
import { Ocr } from '@volverjs/ai'

async function readPage(image: Blob, language: 'it' | 'en', signal: AbortSignal) {
    const reader = new Ocr({ language })
    try {
        return (await reader.recognize(image, { layout: 'block', signal })).output
    }
    finally {
        reader.terminate()
    }
}
```

OCR accepts local PNG, JPEG or WebP files and blobs, not URLs. Limit inputs to 25 MiB, 16,777,216 pixels and 8,192 pixels per side. Word boxes refer to the rotated image. Confidence is not an accuracy guarantee. Display text as plain text, not HTML.

Review and approve the reading before calling `translateOcr({ language, text }, translator, { to, glossary, signal })` with corrected text. The helper borrows the translator; its owner must terminate it. The OCR dictionary is not proof of the source language. Confirm the pair and [translation provider](translation.md) separately. Revoke stale exports when the source changes.

In Vue use `useCamera()`, `useOcr({ language: 'it' })` and `useOcrTranslator({ model: 'Xenova/opus-mt-it-en', to: 'en' })` at setup. Call `start`, `capture`, `recognize` and `translate` only on the matching actions. Do not terminate shared workers yourself.
