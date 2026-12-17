import type { ImageOptions } from './models'
import type { RemoveBackgroundInputEvent, RemoveBackgroundResult, WorkerProgressEvent } from './types'
import { runtimeOptions } from './models'
import { RemoveBackgroundAction } from './types'
import { WorkerProxy } from './WorkerProxy'
import RemoveBackgroundWorker from './workers/removeBackground?worker'

type InitOptions = {
    onProgress?: (progress: WorkerProgressEvent) => void
    signal?: AbortSignal
    canvas?: HTMLCanvasElement
}

export class RemoveBackground extends WorkerProxy<RemoveBackgroundResult> {
    private _canvas?: HTMLCanvasElement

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
            // Canvas ownership stays with the worker even if loading the model fails.
            const surface = this._canvas ? undefined : canvas?.transferControlToOffscreen()
            this.worker.postMessage({
                action: RemoveBackgroundAction.Init,
                options: this.options,
                canvas: surface,
            } satisfies RemoveBackgroundInputEvent, surface ? [surface] : [])
            this._canvas = canvas ?? this._canvas
        }, config)
    }

    public async predict(url: string, config?: InitOptions & {
        render?: boolean
        type?: 'image/jpeg' | 'image/png' | 'image/webp'
        quality?: number
    }) {
        // Resolve relative inputs against the page, not the bundled worker asset.
        const source = new URL(url, globalThis.document?.baseURI ?? globalThis.location.href)
        await this.init(config)
        return this.request((key) => {
            this.worker.postMessage({
                action: RemoveBackgroundAction.Predict,
                url: source.href,
                render: config?.render,
                config: { type: config?.type, quality: config?.quality },
                key,
            } satisfies RemoveBackgroundInputEvent)
        }, config)
    }
}
