# Remove a background

## Node.js server

Check for `./node` in the installed exports first. Version 0.5.0 adds `import { RemoveBackground } from '@volverjs/ai/node'`. It uses optional server peers `@huggingface/transformers` 4.3.2 and `sharp` 0.35.6, plus a trusted local `modelPath` containing the pinned files. Use `Xenova/modnet` for portraits or `BritishWerewolf/U-2-Netp` for general objects. Never take paths, URLs or model identifiers from uploads.

Pass `Buffer` or `Uint8Array` to `predict` and await the PNG or WebP `output` buffer. Use `predictBatch` for an iterable of images. Reuse an initialized instance across requests, map `ERR_AI_BUSY` to a bounded retry policy, and await `terminate()` at shutdown. Enforce upload and authorization limits before buffering. Server processing is a data transfer from the client and must not silently replace browser processing.

From 0.6.1, check `error.code` instead of matching messages. `ERR_AI_IMAGE_LIMIT` calls for a smaller file or fewer pixels, `ERR_AI_IMAGE_ASPECT_RATIO` for cropping or padding before the model resize, and `ERR_AI_IMAGE_INVALID` for replacing an unsupported or undecodable image. These codes also reach browser and Vue consumers. Do not retry the same invalid input or return native diagnostics to a client.

For opaque products or vehicles, try `remover.predict(bytes, { refineEdges: true })` or the same option on `predictBatch`. It sharpens the contour at input resolution and reduces background color spill. It is off by default. Check the PNG against both light and dark backgrounds, especially openings, highlights and thin details. Leave it off for hair, fur or semitransparent subjects.

In Node builds with `predictPixels` and `predictMask` (0.6.2), choose one per image. Both take encoded bytes and optional `{ signal, refineEdges }`, never encoding options. `predictPixels` returns `output: { width, height, channels: 4, data }` with oriented straight-alpha sRGB bytes. Keep these colors for refined edges. `predictMask` returns `channels: 1` with final alpha only. Use `sharp(data, { raw: { width, height, channels } })` for RGBA; do not treat the buffer as a PNG. Allow up to 64 MiB per RGBA result or 16 MiB for alpha plus IPC copies, outside the input queue limit. Do not retain a collection of raw results.

For a single Node prediction in 0.6.3 or later, pass `guideMask: { data, width, height }` only when the application supplies a trusted, aligned trimap. Use one byte per pixel after EXIF orientation: 0 removes, 255 keeps the original color and alpha, and 1 through 254 are undecided. Initialize unknowns to 128. This is not a probability map. Refinement uses the model's color evidence before applying guide constraints. An incorrect guide can reveal original pixels. Handle `ERR_AI_GUIDE_MASK` separately and count guide bytes in the 64 MiB queue limit. Do not share a guide across `predictBatch`.

`guideMask.feather` affects undecided alpha only and accepts integers from 0 to 64. Use the default 0 for thin details, sharp edges or a long side under 600 px. From 600 to 999 px, compare 0 with 2. At 1,000 px or more, try 4 only for a wide enough band. Keep the radius below half the local undecided width. Reduce it if you see halos or fading details. These are starting points, not automatic settings.

## Browser

Use `Xenova/modnet` (the default) for portraits. For general subjects, pets or a smaller first download, use `BritishWerewolf/U-2-Netp` (about 4.6 MB, WebAssembly). Check the model license and device support before changing models.

```typescript
import { RemoveBackground } from '@volverjs/ai'

async function cutout(file: File, signal: AbortSignal) {
    const remover = new RemoveBackground({ model: 'BritishWerewolf/U-2-Netp' })
    try {
        return (await remover.predict(file, { type: 'image/png', signal })).output
    }
    finally {
        remover.terminate()
    }
}
```

The core API accepts a `File` or `Blob` from 0.4. On older builds pass a caller-owned blob URL and revoke it after prediction. Prefer PNG or WebP when alpha is needed. A remote URL requires a fetch and the relevant CORS permissions. Revoke preview URLs only when replaced or no longer displayed.

For batches in 0.4, iterate `for await (const { index, output } of remover.predictBatch(files, { signal }))` and await the consumer of each blob inside the loop. The index starts at zero. Breaking stops input consumption; an error stops the batch. The iterator never binds or paints a canvas. Vue exposes `useRemoveBackground().predictBatch` with scope cancellation. Limit each input to 25 MiB, 16,777,216 pixels and 8,192 pixels per side. See the [image guide](https://volverjs.github.io/ai/#/remove-background).

In 0.5, pass `refineEdges: true` to `predict` or `predictBatch` for hard-edged products. The option belongs to each operation, not the model or the shared worker key. The Vue composable accepts it on those same calls. The filter runs locally in the worker and changes both the exported blob and the bound preview. Keep it off for delicate edges or translucent materials. Check each option against light and dark backgrounds.

Bind a canvas on the first initialization of a dedicated instance. Vue waits for a conditional canvas ref on the next render. If it is still missing, handle `InvalidStateError`. Keep the same element mounted after binding (use `v-show` rather than recreating it with `v-if`). Do not bind a second canvas to the same worker. When sharing an encoder for independent previews, request blobs and keep rendering ownership in the component. Check transparency on a partially transparent image and ensure a late prediction cannot repaint a newer one.

For Vue call `useRemoveBackground({ model }).predict(fileRef, { immediate: false })` and bind `resultUrl` to the preview. The composable manages its own object URLs. It watches later file changes: assigning a file can trigger inference even when the initial call was deferred.
