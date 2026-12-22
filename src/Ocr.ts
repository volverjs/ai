import type { OcrInputEvent, OcrOptions, OcrRequest, OcrResult } from './types'
import { assetRoot } from './assetRoot'
import { validateOcrImage } from './ocrImage'
import { WorkerProxy } from './WorkerProxy'
import OcrWorker from './workers/ocr?worker'

export { ocrAssets } from './ocrAssets'

export class Ocr extends WorkerProxy<OcrResult> {
    private readonly options: OcrOptions
    private attached = false

    constructor({ language, assetBaseUrl }: OcrOptions) {
        super()
        if (language !== 'it' && language !== 'en') {
            throw new RangeError('Choose Italian (it) or English (en) for OCR')
        }
        this.options = { language, assetBaseUrl: assetBaseUrl === undefined ? undefined : assetRoot(assetBaseUrl) }
    }

    public init(config?: Pick<OcrRequest, 'signal' | 'onProgress'>) {
        return this.initialize(() => {
            if (!this.attached) {
                this.attachWorker(new OcrWorker())
                this.attached = true
            }
            this.worker.postMessage({ action: 'init', options: this.options } satisfies OcrInputEvent)
        }, config)
    }

    public async recognize(image: Blob, { layout = 'block', rotation = 0, signal, onProgress }: OcrRequest = {}) {
        signal?.throwIfAborted()
        validateOcrImage(image, rotation)
        if (!['auto', 'block', 'line'].includes(layout)) {
            throw new RangeError('Choose the auto, block or line layout')
        }
        await this.init({ signal, onProgress })
        return this.request((key) => {
            this.worker.postMessage({ action: 'recognize', key, image, layout, rotation } satisfies OcrInputEvent)
        }, { signal })
    }
}
