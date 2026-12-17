# Remove a background

Use `Xenova/modnet` (the default) for portraits. For general subjects, pets or a smaller first download, use `BritishWerewolf/U-2-Netp` (about 4.6 MB, WebAssembly). Check the model license and device support before changing models.

```typescript
import { RemoveBackground } from '@volverjs/ai'

async function cutout(file: File, signal: AbortSignal) {
    const remover = new RemoveBackground({ model: 'BritishWerewolf/U-2-Netp' })
    const input = URL.createObjectURL(file)
    try {
        return (await remover.predict(input, { type: 'image/png', signal })).output
    }
    finally {
        URL.revokeObjectURL(input)
        remover.terminate()
    }
}
```

Prefer PNG or WebP when alpha is needed. A remote URL requires a fetch and the relevant CORS permissions. For local images prefer a file or a caller-owned blob URL. Revoke preview URLs only when replaced or no longer displayed.

Bind a canvas on the first initialization of a dedicated instance. Do not bind a second canvas to the same worker. When sharing an encoder for independent previews, request blobs and keep rendering ownership in the component. Check transparency on a partially transparent image and ensure a late prediction cannot repaint a newer one.

For Vue call `useRemoveBackground({ model }).predict(fileRef, { immediate: false })` and bind `resultUrl` to the preview. The composable manages its own object URLs. It watches later file changes: assigning a file can trigger inference even when the initial call was deferred.
