import type { ImageOptions } from './models'
import type { RemoveBackgroundEncoding, RemoveBackgroundInputEvent, RemoveBackgroundResult, RemoveBackgroundSource, RemoveBackgroundWorkerResult, WorkerProgressEvent } from './types'
import { runtimeOptions } from './models'
import { MAX_IMAGE_BYTES, RemoveBackgroundAction } from './types'
import { WorkerProxy } from './WorkerProxy'
import RemoveBackgroundWorker from './workers/removeBackground?worker'

type InitOptions = {
    onProgress?: (progress: WorkerProgressEvent) => void
    signal?: AbortSignal
    canvas?: HTMLCanvasElement
}

export type RemoveBackgroundBatchOptions = Omit<InitOptions, 'canvas'> & RemoveBackgroundEncoding
export type RemoveBackgroundRequest = InitOptions & RemoveBackgroundEncoding & { render?: boolean }

export class RemoveBackground extends WorkerProxy<RemoveBackgroundResult> {
    private _canvas?: HTMLCanvasElement
    private surface?: OffscreenCanvas
    private latestRenderKey?: string

    private readonly options: ImageOptions

    constructor(options: ImageOptions = {}) {
        super(new RemoveBackgroundWorker())
        this.options = { ...runtimeOptions(options), model: options.model ?? 'Xenova/modnet' }
    }

    public ownsCanvas(canvas: HTMLCanvasElement) {
        return canvas === this._canvas
    }

    public init(config?: InitOptions) {
        const canvas = config?.canvas
        if (canvas && canvas !== this._canvas && (this._canvas || this.initializing || this.ready)) {
            return Promise.reject(new DOMException('Bind a canvas on the first initialization or use a separate instance', 'InvalidStateError'))
        }
        return this.initialize(() => {
            if (canvas && !this._canvas) {
                this.surface = canvas.transferControlToOffscreen()
                this._canvas = canvas
            }
            this.worker.postMessage({
                action: RemoveBackgroundAction.Init,
                options: this.options,
            } satisfies RemoveBackgroundInputEvent)
        }, config)
    }

    private paint({ pixels, key }: RemoveBackgroundWorkerResult) {
        if (!pixels || !this.surface || this.latestRenderKey !== key || this.terminated) {
            return
        }
        this.surface.width = pixels.width
        this.surface.height = pixels.height
        this.surface.getContext('2d')!.putImageData(pixels, 0, 0)
    }

    public async predict(source: RemoveBackgroundSource, options: RemoveBackgroundRequest = {}) {
        const config = { ...options }
        config.signal?.throwIfAborted()
        if (config.refineEdges !== undefined && typeof config.refineEdges !== 'boolean') {
            throw new TypeError('refineEdges must be a boolean')
        }
        if (typeof source !== 'string' && (!source.size || source.size > MAX_IMAGE_BYTES)) {
            throw new RangeError('Choose a non-empty image of at most 25 MiB')
        }
        // Resolve relative inputs against the page, not the bundled worker asset.
        const url = typeof source === 'string'
            ? new URL(source, globalThis.document?.baseURI ?? globalThis.location.href).href
            : URL.createObjectURL(source)
        try {
            await this.init(config)
            const render = !!this.surface && config.render !== false
            const result: RemoveBackgroundWorkerResult = await this.request((key) => {
                if (render) {
                    this.latestRenderKey = key
                }
                this.worker.postMessage({
                    action: RemoveBackgroundAction.Predict,
                    url,
                    render,
                    config: { type: config.type, quality: config.quality, refineEdges: config.refineEdges },
                    key,
                } satisfies RemoveBackgroundInputEvent)
            }, config)
            config.signal?.throwIfAborted()
            if (render) {
                this.paint(result)
            }
            const { pixels, ...event } = result
            return event
        }
        finally {
            if (typeof source !== 'string') {
                URL.revokeObjectURL(url)
            }
        }
    }

    public async* predictBatch(sources: Iterable<RemoveBackgroundSource>, options: RemoveBackgroundBatchOptions = {}) {
        const { type, quality, refineEdges, onProgress } = options
        const signal = this.lifetimeSignal(options.signal)
        signal.throwIfAborted()
        if (typeof sources === 'string') {
            throw new TypeError('Pass an iterable of images, not a single URL')
        }
        let index = 0
        for (const source of sources) {
            const result = await this.predict(source, { type, quality, refineEdges, onProgress, signal, render: false })
            signal.throwIfAborted()
            yield { index, ...result }
            // Do not advance a lazy source after cancellation between results.
            signal.throwIfAborted()
            index++
        }
    }
}
