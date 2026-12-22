---
index: 1
section: Get Started
title: Remove Background
description: 'Isolate a subject in the browser and export a transparent image.'
---

### Choose a model

- **People, pets and objects:** try [U²-Netp](https://huggingface.co/BritishWerewolf/U-2-Netp) (4.6 MB, Apache 2.0) on WebAssembly. It works best with one prominent subject.
- **Human portraits:** `new RemoveBackground()` defaults to [MODNet](https://huggingface.co/Xenova/modnet) (26 MB, Apache 2.0). It selects WebGPU when available, otherwise WebAssembly.
- **General subjects with BRIA:** `briaai/RMBG-1.4` requires a separate agreement for commercial use. Check the [model license](https://huggingface.co/briaai/RMBG-1.4) before loading it.

```typescript
import { RemoveBackground } from '@volverjs/ai'

const removeBackground = new RemoveBackground({
    model: 'BritishWerewolf/U-2-Netp'
})
```

In the [playground](./#/examples/remove-background), choose a photo, then run one model. Inspect the edges against black and white. For a comparison, run the other model on the same photo. Switch between the two PNGs without running inference again. Replacing or clearing the photo discards both results. Captioning is a separate experiment and never runs automatically.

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

const sourceImageURL = ref('https://example.com/image.jpg')
const canvasEl = ref<HTMLCanvasElement>()
const { predict } = useRemoveBackground()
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
const { init } = useRemoveBackground()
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

const sourceImageURL = ref('https://example.com/image.jpg')
const canvasEl = ref<HTMLCanvasElement>()
const { predict } = useRemoveBackground()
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
