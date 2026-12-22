# Remove a background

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

Bind a canvas on the first initialization of a dedicated instance. Vue waits for a conditional canvas ref on the next render. If it is still missing, handle `InvalidStateError`. Keep the same element mounted after binding (use `v-show` rather than recreating it with `v-if`). Do not bind a second canvas to the same worker. When sharing an encoder for independent previews, request blobs and keep rendering ownership in the component. Check transparency on a partially transparent image and ensure a late prediction cannot repaint a newer one.

For Vue call `useRemoveBackground({ model }).predict(fileRef, { immediate: false })` and bind `resultUrl` to the preview. The composable manages its own object URLs. It watches later file changes: assigning a file can trigger inference even when the initial call was deferred.
