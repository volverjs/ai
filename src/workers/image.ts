import type { OcrRotation } from '../types'
import { MAX_IMAGE_PIXELS, MAX_IMAGE_SIDE } from '../types'
import { reportError } from './common'

export const decodeImage = async (input: Blob, signal: AbortSignal, options?: { background: 'white', rotation: OcrRotation }) => {
    const bitmap = await createImageBitmap(input)
    let canvas: OffscreenCanvas | undefined
    try {
        signal.throwIfAborted()
        const { width, height } = bitmap
        if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS) {
            throw new RangeError('Image exceeds 16,777,216 pixels or 8,192 pixels per side')
        }
        const angle = options?.rotation ?? 0
        const swap = angle === 90 || angle === 270
        canvas = swap ? new OffscreenCanvas(height, width) : new OffscreenCanvas(width, height)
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
                    reportError(error, 'Image processing failed', key)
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
