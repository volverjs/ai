---
index: 1
section: Get Started
title: Remove Background
description: 'Isolate a subject in a browser or Node.js service and export a transparent image.'
---

### Choose a model

- **Products, vehicles and pets:** start with [U²-Netp](https://huggingface.co/BritishWerewolf/U-2-Netp) (4.6 MB, Apache 2.0) on WebAssembly. It works best with one prominent subject. It cannot pick a particular object in a group.
- **Human portraits:** choose `model: 'Xenova/modnet'` for [MODNet](https://huggingface.co/Xenova/modnet) (26 MB, Apache 2.0). This remains the default when `model` is omitted. In browsers it selects WebGPU when available, otherwise WebAssembly.
- **General subjects with BRIA:** `briaai/RMBG-1.4` requires a separate agreement for commercial use. Check the [model license](https://huggingface.co/briaai/RMBG-1.4) before loading it.

```typescript
import { RemoveBackground } from '@volverjs/ai'

const removeBackground = new RemoveBackground({
    model: 'BritishWerewolf/U-2-Netp'
})
```

In the [playground](./#/examples/remove-background), choose a photo and run one model. Inspect the edges against black and white. For products and vehicles, turn on **Refine edges** and run the same model again. The switch alone never starts a download or inference. Once you have both PNGs, toggle between them instantly. You can also run the other model. Replacing or clearing the photo discards all cached versions. Captioning is a separate experiment and never runs automatically.

### Process an image

Pass `predict` a `File`, `Blob`, URL string relative to your page, blob URL or remote image URL that allows cross-origin requests. The `output` is a PNG blob by default. Local files stay on the device. The library revokes temporary input URLs that it creates, but never revokes a URL you pass in.

```typescript
const sourceImageURL = '/photos/dog.jpg'
const { output } = await removeBackground.predict(sourceImageURL)
```

Use PNG or WebP to keep transparency. For a smaller WebP file, set `quality` between 0 and 1. JPEG does not support transparency.

```typescript
const result = await removeBackground.predict(sourceImageURL, {
    type: 'image/webp',
    quality: 0.85
})
const previewURL = URL.createObjectURL(result.output)
```

Call `URL.revokeObjectURL(previewURL)` when you discard the preview. The model's mask multiplies the original alpha. A transparent pixel cannot become opaque. This does not guarantee that the model will keep every translucent detail.

### Refine edges in the browser

In 0.5, use `refineEdges: true` on a prediction for hard-edged objects. The Web Worker uses colors from the original image to reduce halos and background color spill. It needs no additional model and does not send the image to a server. The downloaded blob and bound canvas use the same refined pixels before encoding. The option defaults to `false` and does not change other requests sharing the same worker.

```typescript
const cutout = await removeBackground.predict('/photos/product.jpg', { refineEdges: true })
```

In Vue, pass the flag when setting up the prediction or starting a batch:

```typescript
import { useRemoveBackground } from '@volverjs/ai/vue'

const products = useRemoveBackground({ model: 'BritishWerewolf/U-2-Netp' })
const { resultUrl, execute } = products.predict(undefined, { immediate: false, refineEdges: true })
// Call execute(file) from the file selection handler.
```

The filter adds a CPU pass and about one byte per source pixel plus bounded working buffers. It periodically yields so cancellation messages can stop the pass before encoding. It can restore small reflections but also close an opening that the model missed. Compare both versions for small gaps and skip refinement for fine hair, fur or translucent subjects.

### Process a batch

`predictBatch` accepts a synchronous iterable such as a `FileList`, array or generator. Nothing loads until you start iterating. Each step yields `{ index, output, status, key }` in input order. The worker does not start the next image until you ask for it. To avoid holding all the PNGs in memory, finish saving or reviewing each one before continuing.

```typescript
import { RemoveBackground } from '@volverjs/ai'

async function processFiles(files: FileList, signal: AbortSignal, save: (index: number, image: Blob) => Promise<void>) {
    const remover = new RemoveBackground({ model: 'BritishWerewolf/U-2-Netp' })
    try {
        for await (const { index, output } of remover.predictBatch(files, { signal })) {
            await save(index, output)
        }
    }
    finally {
        remover.terminate()
    }
}
```

A batch stops at the first failure. Breaking out of the loop skips the remaining images. To stop while waiting for an image, abort the signal. This cancels the caller and any active image fetch. The browser may finish a decode, model operation or encode already in progress. Your `save` function handles its own cancellation. Other requests can keep using the worker.

In Vue, call `const { predictBatch } = useRemoveBackground({ model: 'BritishWerewolf/U-2-Netp' })` during setup. Use the same `for await` loop in an event handler. Catch errors from the iterator and handle `AbortError` when the scope closes. Vue releases the worker when the last scope using it closes. Do not terminate a shared worker yourself.

**Limits per image:** 25 MiB of encoded data, 16,777,216 decoded pixels and 8,192 pixels per side. The browser may allocate the decoded bitmap before dimensions are known. The model's resized input must have between 1 and 2,048 pixels on each side. Crop extreme panoramas if the processor cannot meet this limit. File inputs use temporary blob URLs, so the worker must be allowed to fetch `blob:` URLs.

Batches never bind or paint a canvas, even when the instance owns one. Concurrent calls to `predict` still receive independent blobs, but each worker now processes just one image at a time. `Promise.all` still retains your inputs and results. Use the iterator for large collections.

### Handle image input errors

In 0.6.1 and later, inspect `error.code` on a rejected prediction or batch iteration. For a single Vue prediction, check the `error` ref. Both `@volverjs/ai` and `@volverjs/ai/node` export the `ImageErrorCode` type.

| Code | What to do |
| --- | --- |
| `ERR_AI_IMAGE_LIMIT` | Reduce the encoded size or pixel dimensions. A smaller JPEG can still exceed the pixel limit. |
| `ERR_AI_IMAGE_ASPECT_RATIO` | Crop the subject or add padding. Scaling both sides by the same factor does not change the proportions. |
| `ERR_AI_IMAGE_INVALID` | Replace the empty, unsupported or undecodable input. On Node, use a single still PNG, JPEG or WebP. |

The browser may refuse to decode a file before reporting its dimensions. Only known size violations produce the limit code. The aspect-ratio check depends on the selected background removal model, not image OCR. Unrecognized decoder failures, network errors and inference failures do not carry these three codes. Handle them separately rather than assuming the file is invalid.

### Run on a Node server

Use `@volverjs/ai/node` in a Node.js process, not the browser entry, Vue, an edge isolate or a static renderer. This entry requires 0.5.0 or later. The package is ESM. Use Node 22.13 or later in the 22 line, or Node 24 and above. Keep the package and its native dependencies external in server bundlers so that the child entry and native binaries stay on disk.

Install the server-only peers alongside a build that exports `./node`:

```bash
ONNXRUNTIME_NODE_INSTALL=skip pnpm add @huggingface/transformers@4.3.2 sharp@0.35.6
```

The install flag skips optional ONNX downloads such as CUDA. CPU inference still requires the platform binaries for Sharp and ONNX Runtime Node. Check support for the deployment OS, architecture and C library before shipping. The browser package needs neither peer.

**Local model layout.** Set `modelPath` to a server-controlled directory (default `./models`, resolved at construction). Under it, create `<model>/resolve/<revision>/` for each model you use:

| Model | Revision | Use |
| --- | --- | --- |
| [Xenova/modnet](https://huggingface.co/Xenova/modnet/tree/fa2fa546052fba4c08921230a26cc69a333fca12) | `fa2fa546052fba4c08921230a26cc69a333fca12` | Portraits, default |
| [BritishWerewolf/U-2-Netp](https://huggingface.co/BritishWerewolf/U-2-Netp/tree/7112208dbac3a3642496c8d54e2f0f9bb3dc1dc8) | `7112208dbac3a3642496c8d54e2f0f9bb3dc1dc8` | Objects and pets |

Copy `config.json`, `preprocessor_config.json` and `onnx/model.onnx` from the exact revision. Preserve the bytes, including JSON whitespace, and use the actual weights, not Git LFS pointers. The loader checks paths, sizes and SHA-256 digests before loading. Missing or changed assets fail locally. Do not use symlinks inside the mirror, mount it read-only and never derive the model or directory from request input. Review model licenses separately.

```typescript
import { RemoveBackground } from '@volverjs/ai/node'

const remover = new RemoveBackground({
    modelPath: './models',
    model: 'BritishWerewolf/U-2-Netp',
    maxPending: 4,
    timeoutMs: 120000,
})

// Call once at startup, not in every request handler.
await remover.init()

async function cutout(input: Uint8Array, signal: AbortSignal) {
    const { output } = await remover.predict(input, { type: 'image/webp', quality: 0.9, refineEdges: true, signal })
    return output
}

async function batch(files: Iterable<Uint8Array>, save: (index: number, png: Uint8Array) => Promise<void>) {
    for await (const { index, output } of remover.predictBatch(files, { refineEdges: true })) {
        await save(index, output)
    }
}

// Call on service shutdown.
async function shutdown() {
    await remover.terminate()
}
```

- **Input:** a single encoded PNG, JPEG or WebP as a `Buffer` or `Uint8Array`. No URLs, filesystem paths, SVGs, animated PNGs or animated WebP files. Enforce the 25 MiB upload limit before buffering in your HTTP framework. The runtime also checks decoded dimensions and model aspect ratio. It applies EXIF orientation before inference.
- **Encoded output:** `predict` returns `{ status: 'result', key, output }` with `output` a Node `Buffer`. Default PNG; WebP accepts `quality` from 0 to 1 (default 0.8). Batch items also include `index`. The iterator stops at the first failure and does not retain previous results. Review the edges before using the cutout. Removing a background is not a privacy or redaction guarantee.
- **Edge refinement:** set `refineEdges: true` on `predict` or `predictBatch` for opaque products with hard contours. This optional CPU pass uses nearby foreground and background colors in the full-resolution image to sharpen the mask and reduce color spill. It needs no additional model. It runs in the same child and counts towards the request timeout. Scratch space is about one byte per pixel plus a small column buffer and a bounded queue. Omit the option or pass `false` for the original output.
- **Limits:** refinement leaves pixels with existing source transparency on the original compositing path. It can close small uncertain regions enclosed by foreground, such as a highlight, but can also close a real gap the model did not recognize as background. It cannot reliably recover missing details. Inspect a PNG on contrasting backgrounds before enabling it for a catalog. Prefer the default for hair, fur, glass and soft edges.
- **Ownership:** construction does not spawn a process. The first `init()` or prediction starts one native CPU child per instance. Concurrent requests share initialization. `ready` indicates that the child is initialized. `terminate()` rejects outstanding work, waits for process exit and permanently closes the instance. It is safe to call twice.
- **Load:** each instance processes one image at a time in submission order. `maxPending` (1 to 16, default 4) counts active and queued images. Exceeding 64 MiB across admitted encoded inputs and guide masks, or exceeding the count, returns `ERR_AI_BUSY`. This is not a bound on total memory: model weights, decoded images, output and IPC buffers also consume memory. Use a single application-owned instance per model, not one per upload.
- **Failure:** aborting rejects that caller immediately. A queued image is removed; an active native operation may still finish and keeps its slot until the child replies. `timeoutMs` applies separately to initialization and each dispatched image, not time spent waiting in the queue. A timeout or process failure closes the child. Jobs waiting behind a failed image reject with `ERR_AI_NOT_STARTED`; no request is replayed automatically. A new explicit call can restart the child. An invalid image alone does not close a healthy session.

### Read pixels or alpha in Node.js

Version 0.6.2 adds two methods to `RemoveBackground` in `@volverjs/ai/node`. Both accept the same encoded input as `predict`. They share the instance's queue, cancellation, timeouts and image errors. `PixelRequest` accepts `signal`, `refineEdges` and, from 0.6.3, `guideMask`. It does not accept `type` or `quality`. `predict` and `predictBatch` still return encoded images.

- Use `predictPixels` if you need the cutout colors. Its `output` is a `PixelOutput<4>` with interleaved red, green, blue and straight (not premultiplied) alpha in sRGB. Fully transparent pixels have zero RGB. Enabling refinement can correct color spill as well as alpha.
- Use `predictMask` for a `PixelOutput<1>` containing only the final alpha, from 0 (transparent) to 255 (opaque). It includes source transparency and optional refinement, not the model's raw probabilities. Applying it to the original RGB will not reproduce refined colors.

Both return `{ status: 'result', key, output }`. The `output.data` Buffer contains `width * height * channels` bytes in row order from the top left, without padding. Dimensions follow EXIF orientation. To access both colors and alpha, call `predictPixels` once and read alpha at `4 * (y * width + x) + 3`. Calling both methods runs inference twice.

Each raw result owns its entire `ArrayBuffer`. To hand it to a Node worker thread, use `port.postMessage(output, [output.data.buffer])`. This detaches the sender's buffer. The receiver gets `data` as a `Uint8Array`, not a Node `Buffer`.

For strict TypeScript checks, use TypeScript 5.7 or later with matching Node types that support generic buffers, such as `@types/node` 22.13.4 for Node 22. This lets you transfer `output.data.buffer` without a type assertion.

```typescript
import type { RemoveBackground } from '@volverjs/ai/node'
import sharp from 'sharp'

async function thumbnail(remover: RemoveBackground, input: Uint8Array, signal: AbortSignal) {
    const { output } = await remover.predictPixels(input, { refineEdges: true, signal })
    const { data, width, height, channels } = output
    return sharp(data, { raw: { width, height, channels } })
        .resize({ width: 640, withoutEnlargement: true })
        .png()
        .toBuffer()
}
```

A raw result can occupy 64 MiB for RGBA or 16 MiB for alpha before interprocess copies. The 64 MiB admission limit covers inputs, not results. Process one result at a time and measure peak memory in the application and child before increasing concurrency. A mask saves transfer bytes, but the child still decodes the original image and runs segmentation.

### Guide a cutout

Starting with 0.6.3, `predict`, `predictPixels` and `predictMask` on Node.js accept an optional `guideMask`. This is a trimap: one byte per pixel with three meanings, not a probability map or a second model.

| Guide byte | Result |
| --- | --- |
| `0` | Remove the pixel. |
| `255` | Keep the source pixel, including its original alpha. |
| `1` through `254` | Leave the decision to the model, optional edge refinement and any transition from nearby fixed pixels. Use `128` for these pixels. |

Start with an undecided guide, not a zero-filled buffer. This example removes up to 12 pixels from the left edge and leaves the rest of the prediction unchanged. Use trusted guides only: a keep hint can restore source content the model would have removed, including nearby pixels when feathering is on. Background removal is not redaction.

```typescript
import type { GuideMask, RemoveBackground } from '@volverjs/ai/node'

async function removeLeftStrip(remover: RemoveBackground, input: Uint8Array, width: number, height: number) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
        || width > 8192 || height > 8192 || width * height > 16_777_216) {
        throw new RangeError('Check the oriented image dimensions')
    }
    const data = new Uint8Array(width * height).fill(128)
    for (let y = 0; y < height; y++) {
        data.fill(0, y * width, y * width + Math.min(12, width))
    }
    const guideMask: GuideMask = { data, width, height }
    return remover.predictPixels(input, { guideMask, refineEdges: true })
}
```

- **Alignment:** supply a `Uint8Array` or `Buffer` with exactly `width * height` bytes, in rows from the top left. Use the same dimensions and orientation as the decoded image after EXIF, before any later resizing. Validate dimensions before allocating the guide. The library never rotates, stretches or crops it. It cannot detect flipped or shifted content of the same size.
- **Refinement:** `refineEdges` first uses the model's full set of foreground and background samples. Keep hints protect the original RGB from spill correction without excluding those samples. The guide then sets fixed alpha values, followed by any feathering. At `feather: 0`, undecided pixels match the unassisted refined cutout. As usual, fully transparent RGBA pixels have zero RGB. Use PNG or raw RGBA to preserve exact colors, not lossy WebP.
- **Transitions:** `feather` is an integer from 0 to 64 in oriented source pixels. A positive radius blends the predicted alpha toward removal or the original opacity using approximate distance to each constraint. It does not change the fixed pixels. An entirely undecided guide is equivalent to omitting it. Inference still runs even with no undecided pixels.
- **Requests:** handle `ERR_AI_GUIDE_MASK` for invalid layout, dimensions or feather settings. The caller can reuse the instance after an error. For multiple images call a single-image method with the corresponding guide for each one. `predictBatch` rejects a shared guide. Use the normal `signal` option for cancellation.
- **Memory:** enforce the image and guide limits before buffering uploads. The runtime snapshots both inputs at admission. When using shared memory, finish writing the image and guide before submitting them. Copying is not atomic across threads. A guide can add up to 16 MiB per queued image. In the child, allow up to three more bytes per pixel for source alpha, a distance field and refinement seeds, in addition to the guide copy, normal processing and IPC overhead.

### Choose a feather radius

`guideMask.feather` defaults to `0` at every resolution. Start there for sharp edges, shadows and thin details. If the boundary looks stepped, use the longer side of the oriented input, before any output resize, to choose a starting radius:

| Long side | Radius to try |
| --- | --- |
| Under 600 px | Keep `0`. |
| 600 to 999 px | Compare `0` with `2`. |
| 1,000 px or more | Try `4` if the undecided band is wide enough. |

**The band width matters more than the image size.** Keep the radius below half the local width of the undecided region. For example, with a four-pixel band, use `0` or `1` even on a large image. Touching fixed regions leave no room to fade.

When transitions overlap, the geometry can replace the model's prediction entirely. A radius of `8` can leave a light halo or fade thin details, especially on small images. Compare the cutout on light and dark backgrounds at its final display size. Reduce the radius if details disappear. If you resize the trimap itself, use nearest-neighbor sampling to preserve its labels.

### Canvas

Bind a canvas on the first `init` or `predict` call of a fresh instance. The worker processes the image, but the caller checks cancellation and request order before painting. Each successful request returns its own blob, even when only the latest request may paint.

```typescript
const canvas = document.querySelector<HTMLCanvasElement>('#canvas')!
const canvasRemover = new RemoveBackground({
    model: 'BritishWerewolf/U-2-Netp'
})
await canvasRemover.predict(sourceImageURL, { canvas })
```

<div class="vv-alert vv-alert--callout vv-alert--info mb-lg">
  <div class="vv-alert__header">
    <div class="vv-alert__title">Info</div>
  </div>
  <div class="vv-alert__content">
    <code>@volverjs/ai</code> uses <a href="https://web.dev/articles/offscreen-canvas" target="_blank">OffscreenCanvas</a> to process the image in a worker. The instance retains the drawing surface so it can discard cancelled results before painting.
  </div>
</div>

### Vue.js

Choose a model when calling `useRemoveBackground`. For single predictions the composable manages the preview URL for you.

```markup
<script lang="ts" setup>
import { useRemoveBackground } from '@volverjs/ai/vue'
import { ref } from 'vue'

const sourceImageURL = ref('/photos/dog.jpg')
const { predict } = useRemoveBackground({
    model: 'BritishWerewolf/U-2-Netp'
})
const { resultUrl } = predict(sourceImageURL)
</script>

<template>
    <img :src="sourceImageURL" alt="Source Image">
    <img v-if="resultUrl" :src="resultUrl" alt="Result Image">
</template>
```
The `resultUrl` reactive property contains the URL of the processed image. Change the `sourceImageURL` to trigger the background removal process.

To use a canvas element, pass its ref to `predict` before the first load. If the element is conditional, Vue waits for the pending render. A missing target produces `InvalidStateError` instead of starting a blob-only job. Keep the same canvas mounted once bound, for example with `v-show`. Use a separate instance for a replacement canvas.

```markup
<script lang="ts" setup>
import { useRemoveBackground } from '@volverjs/ai/vue'
import { ref } from 'vue'

const sourceImageURL = ref('/photos/portrait.jpg')
const canvasEl = ref<HTMLCanvasElement>()
const { predict } = useRemoveBackground({ model: 'Xenova/modnet' })
predict(sourceImageURL, {
    canvas: canvasEl
})
</script>

<template>
    <img :src="sourceImageURL" alt="Source Image">
    <canvas ref="canvasEl"></canvas>
</template>
```

By default, a new worker is created for each `useRemoveBackground` call. You can share the worker across multiple components by passing `global` option.

```typescript
const { predict } = useRemoveBackground({
    model: 'Xenova/modnet',
    global: true
})
```

The model is initialized automatically when you use the `predict` function.
To monitor the download progress, you can use the `progress` reactive property.

```typescript
const { resultUrl, progress } = predict(sourceImageURL)
watch(progress, files => console.log({ ...files }), { deep: true })
```

To initialize the model manually, you can use the `init` method.

```typescript
const { init } = useRemoveBackground({ model: 'Xenova/modnet' })
const canvasEl = ref<HTMLCanvasElement>()
onMounted(() => {
    init({
        canvas: canvasEl
    })
})
```

Below is a complete example of a Vue.js component that uses the `useRemoveBackground` function.

```markup
<script lang="ts" setup>
import { useRemoveBackground } from '@volverjs/ai/vue'
import { ref, watch } from 'vue'

const sourceImageURL = ref('/photos/product.jpg')
const canvasEl = ref<HTMLCanvasElement>()
const { predict } = useRemoveBackground({ model: 'BritishWerewolf/U-2-Netp' })
const {
    // Ref<Blob | undefined>
    // the processed image blob
    result,
    // Ref<string | undefined>
    // the processed image URL
    resultUrl,
    progress,
    error,
    isError,
    isLoading,
    isReady,
    promise,
    cancel,
    execute
} = predict(
    // Ref<string> | string | undefined
    // the source image URL
    sourceImageURL,
    {
        canvas: canvasEl,
        type: 'image/webp',
        // the quality of the output image
        quality: 0.5,
        // boolean (default: true)
        // set to false to disable the first removal execution
        immediate: true,
    }
)
</script>

<template>
    <img :src="sourceImageURL" alt="Source Image">
    <canvas ref="canvasEl"></canvas>
</template>
```
