---
index: 1
section: Get Started
title: Remove Background
description: 'Isolate a subject in the browser and export a transparent image.'
---

### Choose a model

- **People, pets and objects:** the playground uses [U²-Netp](https://huggingface.co/BritishWerewolf/U-2-Netp) (4.6 MB, Apache 2.0) on WebAssembly. It works best with one prominent subject.
- **Human portraits:** `new RemoveBackground()` defaults to [MODNet](https://huggingface.co/Xenova/modnet) (26 MB, Apache 2.0). It selects WebGPU when available, otherwise WebAssembly.
- **General subjects with BRIA:** `briaai/RMBG-1.4` requires a separate agreement for commercial use. Check the [model license](https://huggingface.co/briaai/RMBG-1.4) before loading it.

```typescript
import { RemoveBackground } from '@volverjs/ai'

const removeBackground = new RemoveBackground({
    model: 'BritishWerewolf/U-2-Netp'
})
```

### Process an image

Pass `predict` a URL for an image in your app, a blob URL or a remote image that allows cross-origin requests. The `output` is a PNG blob by default.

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

Call `URL.revokeObjectURL(previewURL)` when you discard the preview.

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

Pass the same model to `useRemoveBackground` to reproduce the playground. The composable manages the preview URL for you.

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

To use a canvas element, pass the canvas element to the `predict` method.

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
