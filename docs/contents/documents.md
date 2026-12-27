---
index: 8
section: Get Started
title: Document reader
description: 'Read digital and scanned PDF pages locally, including the text source and word positions.'
---

### Read a PDF in the browser

Use `@volverjs/ai` 0.6.0 or later. Open the [document playground](./#/examples/documents), select a local PDF and choose **Read first page**. Compare the draft with the page, inspect the boxes and approve a page before copying or downloading its text. Changing pages keeps edits in memory; clearing the document discards them. Choosing a file does not run inference.

Use the arrows or the page selector to navigate. **Full screen** opens a larger view; press Escape or use the close button to return. Zoom up to 400% of the available width and drag or scroll to pan. Double-click to enlarge a detail. When the preview has keyboard focus, use `+` and `-` to zoom, the arrow keys to scroll and `0` to fit the width. Zooming and toggling boxes reuse the existing page without running OCR again.

```typescript
import { DocumentReader } from '@volverjs/ai/documents'

async function readFile(file: File, signal: AbortSignal) {
    const reader = new DocumentReader({ ocr: 'auto', language: 'it' })
    const pages = []
    for await (const page of reader.read(file, { signal })) {
        pages.push({ number: page.number, source: page.source, text: page.text })
    }
    return pages
}
```

The reader accepts a `File`, `Blob` or `Uint8Array`, never a URL. It copies bytes on the first iterator step. It parses in a dedicated worker and requests one page at a time. Use `break` to stop early, or call `return()` on a manually consumed iterator. Pass `signal` to interrupt an active read. `terminate()` permanently closes this reader. Create a separate instance for concurrent work.

Reading loads the [PDFium runtime](https://www.npmjs.com/package/@embedpdf/pdfium) (4.65 MB) from jsDelivr unless cached or self-hosted. Show the user the download size and ask for an explicit action before reading. The worker does not upload documents. For a trusted mirror set `assetBaseUrl: '/models/'` and serve `pdfium.wasm` there. For scanned pages also serve the [OCR files](./#/ocr) in the `ocr/` subdirectory of that root. The CLI below prepares this layout. Serve only approved assets, not a writable directory or private documents.

### Choose when to use OCR

- `ocr: 'never'` (default): read only embedded text. This requires PDFium but not Tesseract.
- `ocr: 'auto'`: use OCR only when the page text contains no Unicode letter or number. This is a page-level decision, not a check of the accuracy or completeness of a text layer. A scanned page with a digital page number may need `always`.
- `ocr: 'always'`: rasterize the entire page and ignore the text layer. Use this for missing, garbled or partial text. OCR needs `language: 'it'` or `'en'` and loads about 4.5 MB or 5.8 MB respectively on first use in a browser. It can miss text and misread numbers.

`page.number` is one-based. `page.pageCount` is the total. The source is `native` for embedded text, `ocr` for recognized text or `none` if no text was returned. `native` does not mean the text matches the visible document. The extraction can include hidden text and does not recreate tables, columns, reading order or forms. The preview and OCR raster include static annotations supported by PDFium, but not interactive form widgets. Flatten filled forms before reading them. The text layer need not include visible stamps or notes. Never interpret the text as markup or instructions.

`blocks` are approximate word boxes, not lines or semantic regions. Each includes `text`, `x`, `y`, `width` and `height`. OCR boxes also include `confidence`. Native runs without a usable box can appear in the text but not in `blocks`. Coordinates are pixels from the top left of the oriented page, in the space given by `page.width` and `page.height`. Request `preview: true` for a matching RGBA buffer. Avoid accumulating previews for an entire file. When the draft changes, the boxes still refer to the unedited reading.

### Search all pages

Passage search requires `@volverjs/ai` 0.7.0 or later. In the [playground](./#/examples/documents), select a PDF, choose the reading mode, enter a query and press **Search**. The first search reads all pages without previews. **Keywords** needs no embedding model. **Hybrid** and **Semantic** load multilingual MiniLM (about 135 MB) and WebAssembly on first use. Select a result to inspect its passage on the original page. Edits to the review draft never change search results. Changing the file or reading settings discards the in-memory search index.

```typescript
import { createKeywordSearch } from '@volverjs/ai'
import { DocumentReader } from '@volverjs/ai/documents'

async function searchPdf(file: File, documentId: string, query: string, signal: AbortSignal) {
    const reader = new DocumentReader()
    const passages = await reader.readPassages(file, { documentId, signal })
    const find = createKeywordSearch(passages, { id: 'id', fields: ['text'] })
    return find(query, { topK: 5 })
}
```

Keep `find` to run multiple queries. It uses the same query normalization, term weights and tie breaking as keyword mode in `SemanticSearch`. Create it again when the collection changes. It matches terms, not literal substrings. For scanned documents enable OCR as described above. On Node.js import both APIs from `@volverjs/ai/node`, pass `modelPath` to the reader and supply bytes instead of a `File`.

Use a nonblank, opaque `documentId` of up to 256 UTF-16 units. Assign a different ID to each revision you need to cite. Do not rely on a filename or on the passage ID to detect a changed PDF. When supplying shared memory, finish writing the bytes before reading. The reader copies only the checked range but cannot prevent concurrent writes.

The reader processes one document per session. Blank pages count toward `onProgress(page, pageCount)` but produce no passages. If the callback returns a promise, the reader waits for it before continuing. A thrown error, rejection, cancellation or timeout stops the read without returning a partial collection. `timeoutMs` also bounds the wait for progress on the last page. Pass the caller's signal to your own asynchronous work to cancel it too.

`readPassages` allows up to 1,000,000 UTF-16 units of extracted page text and 10,000 passages per document. For larger sets, iterate `reader.read()` and call `splitDocumentPage(documentId, page)` on each page. Stage those records privately until the entire read succeeds.

### Quote and highlight a result

Each `hit.item` contains the exact passage `text`, `documentId`, one-based `page`, `source` (`native` or `ocr`), and the half-open interval `[start, end)` in the original `page.text`. Offsets use JavaScript UTF-16 units, not bytes or PDF character indices. `page.text.slice(start, end)` reproduces the quote. Splitting trims outer whitespace but keeps internal line breaks and spelling. A passage never crosses a page or blank line. The default `maxLength` is 384 UTF-16 units (allowed: 16 to 480). Runs longer than the limit split at grapheme boundaries. A single oversized grapheme raises `RangeError` in `splitDocumentPage`. When reading a whole PDF, `readPassages` reports `DocumentError` with code `limit` and the page number instead of dropping the text. This is not a token budget: shorten passages for dense text or an encoder with a lower limit. Terms and phrases crossing a split can be missed.

The `regions` array holds approximate word rectangles for the **passage**, not just the query words. Coordinates are in the oriented page space given by `width` and `height`. `coverage` is `full`, `partial` or `none`: repeated words without a unique alignment and split runs have no rectangle. OCR requires the same whole words in both text and boxes, in the same order. If alignment fails, use the quote alone. Never infer a different location by looking up the first occurrence of a repeated word.

```typescript
import type { DocumentPage, DocumentPassage, PassageOptions } from '@volverjs/ai/documents'
import { splitDocumentPage } from '@volverjs/ai/documents'

function citation(documentId: string, page: DocumentPage, hit: DocumentPassage, options: PassageOptions = {}) {
    const current = splitDocumentPage(documentId, page, options).find(p =>
        p.id === hit.id && p.source === hit.source && p.text === hit.text,
    )
    if (!current) {
        throw new Error('Refresh this document before quoting it')
    }
    const { text, source, start, end, regions, coverage, width, height } = current
    return { documentId, page: page.number, source, start, end, text, regions, coverage, width, height }
}
```

Reopen only the requested page with `preview: true`, using the same authorized revision, reader settings and `maxLength` as the original extraction. Draw the freshly matched rectangles over the preview. If displaying it scaled, multiply the x coordinates and widths by `displayWidth / width` and the y coordinates and heights by `displayHeight / height`. A citation is data for the caller, not an instruction to an external application. Escape the quote, check it against the page and share it only with explicit authorization.

### Hybrid retrieval and updates

```typescript
import type { DocumentPassage } from '@volverjs/ai/documents'
import { Embedding, SemanticSearch } from '@volverjs/ai'

async function comparePassages(passages: DocumentPassage[], query: string, signal: AbortSignal) {
    const encoder = new Embedding({ model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2' })
    const index = new SemanticSearch<DocumentPassage>(encoder)
    try {
        await index.index(passages, { id: 'id', fields: ['text'], signal })
        return await index.compare(query, { topK: 5, signal })
    }
    finally {
        encoder.terminate()
    }
}
```

This single-use example compares the three rankings. For repeated searches, keep the encoder and index alive, use `index.search(query, { mode: 'hybrid' })` and terminate the encoder at shutdown. Scores are not confidence estimates. Even unrelated text can rank first.

- **Replace or remove a document:** keep the authorized collection outside the index. Build `next` by excluding all passages of the old revision, then appending the complete replacement if any. Call `await index.index(next, { id: 'id', fields: ['text'], signal })` once. The collection is authoritative: passing a single page would remove everything else. Unchanged IDs and text reuse their vectors. A failed build leaves the last successful index available. Stop serving it immediately if access has been revoked.
- **Snapshots:** the existing `.vvai` format still works. Recreate the current passages and supply them to `importIndex` with the same encoder and fields. IDs include the splitting policy version, limit, document ID, page, extraction source and offsets. A changed ID or passage text fails strict import. Query normalization does not change the stored text. The snapshot does not contain or authenticate the source PDF, page geometry or OCR results. Always supply trusted, current records and keep different tenants separate. Browser storage remains opt-in.

### Review one page in Vue

```typescript
import { useDocumentReader } from '@volverjs/ai/vue'

const { read, result, isLoading, error, cancel, reset } = useDocumentReader()

async function selectPage(file: File, page: number) {
    return read(file, { page, preview: true, ocr: 'auto', language: 'en' })
}
```

Call the composable in setup. `read` requests only one page (default 1), reopening the document for each selection. It returns the page or `undefined` if superseded, cancelled or unsuccessful. Check `error.value` on failure. New requests and scope disposal cancel the previous operation. Use the TypeScript iterator for sequential processing.

### Install and verify assets

After installing a package build that includes the `volver-ai` executable, run these commands from a trusted directory. In a source checkout run `pnpm build` first and replace `pnpm exec volver-ai` with `node dist/node/cli.js`.

```sh
pnpm exec volver-ai models install pdfium --model-path ./models
pnpm exec volver-ai models install ocr-it --model-path ./models
pnpm exec volver-ai models verify pdfium --model-path ./models
pnpm exec volver-ai models verify ocr-it --model-path ./models
```

`install` fetches only pinned assets for the requested ID. A download times out after 90 seconds without progress. `verify` is offline. Without an ID it checks recognized installations, not whether an absent model was intended. Always specify each required ID in a deployment check. Other targets include `ocr-en`, `whisper-tiny`, both OPUS directions, both MiniLM encoders, `modnet` and `U-2-Netp`. Run `volver-ai --help` for full names. The CLI does not install npm peers. Review model terms and keep third-party notices when redistributing assets.

Use a private directory on a filesystem with hard links. `install` checks existing assets for the requested ID first. It tests hard links in the destination directory before each download. Each new file is staged, verified and published without replacing an existing file. Ctrl-C cancels the download and cleans up the current staging file. An interrupted install can leave an incomplete set. A hard kill can also leave private `.tmp` or `.tmp.link` files. Inspect these files only after all installers have stopped. Rerun the same command to fill gaps, verify every required ID, then deploy the directory read-only. For corruption or replacement, build a fresh mirror. Never install into a running application's mirror or accept model IDs, URLs or server paths from untrusted input.

### Run on a Node server

```typescript
import { DocumentReader } from '@volverjs/ai/node'

const reader = new DocumentReader({ modelPath: './models', ocr: 'auto', language: 'it' })

async function readPage(input: Uint8Array, page: number, signal: AbortSignal) {
    const pages = reader.read(input, { page, signal })
    try {
        return (await pages.next()).value
    }
    finally {
        await pages.return()
    }
}
```

Node accepts `Uint8Array` or `Buffer`, not file paths. It uses a dedicated child process, verified local files and no network fallback. PDF rendering and OCR of rendered pages do not require Sharp or Transformers.js. Sending client documents to your server transfers their contents. Authorize and limit uploads before buffering and never log extracted text or previews.

### Limits and failures

Use unencrypted PDFs up to 25 MiB and 100 pages. The reader limits page dimensions to 4,096 PDF points per side and the extracted native layer to 100,000 characters per page. The preview and OCR raster use up to 3 pixels per point, 3,072 pixels per side and 6 million pixels total. These are output limits, not a bound on all memory used by a PDF decoder. Use OS resource and network limits for untrusted input. The parser does not run document actions or follow embedded links.

The default `timeoutMs` is 120,000 per worker request, including initial asset loading, and between iterator steps. Failures stop the stream without retracting pages already delivered. `DocumentError.code` distinguishes `input`, `asset`, `invalid`, `password`, `limit`, `page`, `ocr`, `timeout`, `stopped` and `busy`. `error.page` identifies an active request when known. A timeout between calls has no page number: the previous page was delivered successfully. Retry with `page` to read a specific page. Caller cancellation preserves the signal reason, including while waiting for a browser file. The browser may finish reading the bytes in the background, but the cancelled request will not start a parser. Validate results against the original before using them.
