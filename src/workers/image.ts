import type { OcrRotation, WorkerErrorEvent } from '../types'
import { checkImageDimensions, ImageInputError } from '../imageErrors'
import { WorkerStatus } from '../types'
import { reportError } from './common'

export const reportImageError = (error: unknown, fallback: string, key?: string) => {
    if (error instanceof ImageInputError) {
        // Structured cloning drops custom properties on Error instances.
        postMessage({ status: WorkerStatus.Error, key, error: new RangeError(error.message), code: error.code } satisfies WorkerErrorEvent)
        return
    }
    reportError(error, fallback, key)
}

export const decodeImage = async (input: Blob, signal: AbortSignal, options?: { background: 'white', rotation: OcrRotation }) => {
    let bitmap: ImageBitmap
    try {
        bitmap = await createImageBitmap(input)
    }
    catch (error) {
        signal.throwIfAborted()
        // Chromium also uses InvalidStateError when the bitmap cannot be allocated.
        if (error instanceof DOMException && (error.name === 'InvalidStateError' || error.name === 'EncodingError')
            && !error.message.endsWith('The ImageBitmap could not be allocated.')) {
            throw new ImageInputError('decode')
        }
        throw new Error('Image decoder failed')
    }
    let canvas: OffscreenCanvas | undefined
    try {
        signal.throwIfAborted()
        const { width, height } = bitmap
        checkImageDimensions(width, height)
        const angle = options?.rotation ?? 0
        const swap = angle === 90 || angle === 270
        canvas = new OffscreenCanvas(swap ? height : width, swap ? width : height)
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context) {
            throw new Error('Cannot create a 2D image context')
        }
        if (options) {
            context.fillStyle = options.background
            context.fillRect(0, 0, canvas.width, canvas.height)
        }
        if (angle) {
            context.translate(canvas.width / 2, canvas.height / 2)
            context.rotate(angle * Math.PI / 180)
            context.translate(-width / 2, -height / 2)
        }
        context.drawImage(bitmap, 0, 0)
        return { canvas, context }
    }
    catch (error) {
        if (canvas) {
            canvas.width = 0
        }
        throw error
    }
    finally {
        bitmap.close()
    }
}

export const createImageQueue = <T extends { key: string }>(run: (request: T, signal: AbortSignal) => Promise<void>) => {
    const pending = new Map<string, T>()
    let current: { key: string, controller: AbortController } | undefined
    const drain = async () => {
        if (current) {
            return
        }
        for (const [key, request] of pending) {
            pending.delete(key)
            const controller = new AbortController()
            current = { key, controller }
            try {
                await run(request, controller.signal)
            }
            catch (error) {
                if (!controller.signal.aborted) {
                    reportImageError(error, 'Image processing failed', key)
                }
            }
            finally {
                current = undefined
            }
        }
    }
    return {
        add(request: T) {
            pending.set(request.key, request)
            void drain()
        },
        cancel(key: string) {
            pending.delete(key)
            if (current?.key === key) {
                current.controller.abort()
            }
        },
    }
}
