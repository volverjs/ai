import { checkImageBytes, checkImageDimensions, imageType } from '~/imageErrors'
import { imageMatte } from '~/visual'

export type Photo = { id: number, label: string, image: Blob, url: string }
export class PreviewError extends Error {}

const png = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Cannot create preview')))
})

export const preview = async (file: File, signal: AbortSignal, label = 'Reference image') => {
    const canvas = document.createElement('canvas')
    let bitmap: ImageBitmap | undefined
    try {
        checkImageBytes(file.size)
        const type = imageType(new Uint8Array(await file.slice(0, 12).arrayBuffer()))
        signal.throwIfAborted()
        bitmap = await createImageBitmap(file.slice(0, file.size, type))
        signal.throwIfAborted()
        checkImageDimensions(bitmap.width, bitmap.height)
        const scale = 256 / Math.max(bitmap.width, bitmap.height)
        canvas.width = Math.max(1, Math.round(bitmap.width * scale))
        canvas.height = Math.max(1, Math.round(bitmap.height * scale))
        const context = canvas.getContext('2d')!
        context.fillStyle = `rgb(${imageMatte} ${imageMatte} ${imageMatte})`
        context.fillRect(0, 0, canvas.width, canvas.height)
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        return await png(canvas)
    }
    catch (error) {
        signal.throwIfAborted()
        const limit = error instanceof Error && 'code' in error && error.code === 'ERR_AI_IMAGE_LIMIT'
        throw new PreviewError(limit
            ? `${label} exceeds the size limit. Use up to 25 MiB, 8,192 pixels per side and 16,777,216 pixels total.`
            : `${label} could not be read. Choose a valid PNG, JPEG or WebP image.`)
    }
    finally {
        bitmap?.close()
    }
}

const draw = (context: CanvasRenderingContext2D, color: string, shape: string) => {
    context.fillStyle = 'white'
    context.fillRect(-64, 0, 384, 256)
    context.fillStyle = color
    context.beginPath()
    if (shape === 'circle') {
        context.arc(128, 128, 85, 0, 2 * Math.PI)
    }
    else if (shape === 'square') {
        context.rect(43, 43, 170, 170)
    }
    else {
        context.moveTo(128, 33)
        context.lineTo(33, 211)
        context.lineTo(223, 211)
    }
    context.fill()
}

export const revokePhotos = (photos: Photo[]) => {
    for (const photo of photos) {
        URL.revokeObjectURL(photo.url)
    }
}

export const preparePhotos = async (files: File[] | undefined, signal: AbortSignal) => {
    const photos: Photo[] = []
    try {
        if (files) {
            for (const file of files) {
                const thumb = await preview(file, signal, `Image ${photos.length + 1}`)
                signal.throwIfAborted()
                photos.push({ id: photos.length, image: file, label: file.name, url: URL.createObjectURL(thumb) })
            }
        }
        else {
            const canvas = document.createElement('canvas')
            canvas.width = 384
            canvas.height = 256
            const context = canvas.getContext('2d')!
            context.translate(64, 0)
            for (const color of ['red', 'blue', 'green', 'yellow']) {
                for (const shape of ['circle', 'square', 'triangle']) {
                    draw(context, color, shape)
                    const image = await png(canvas)
                    signal.throwIfAborted()
                    photos.push({ id: photos.length, image, label: `${color} ${shape}`, url: URL.createObjectURL(image) })
                }
            }
        }
        return photos
    }
    catch (error) {
        revokePhotos(photos)
        throw error
    }
}
