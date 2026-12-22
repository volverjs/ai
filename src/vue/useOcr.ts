import type { OcrOptions, OcrRequest, OcrResult } from '../types'
import { onScopeDispose } from 'vue'
import { Ocr } from '../Ocr'
import { useLatest } from './useLatest'
import { createWorkerPool, useWorkerState } from './useWorker'

const acquire = createWorkerPool<Ocr>()

export const useOcr = (options: OcrOptions & { global?: boolean }) => {
    const key = JSON.stringify([options.language, options.assetBaseUrl])
    const scope = new AbortController()
    onScopeDispose(() => scope.abort())
    const session = acquire(() => new Ocr(options), options.global, key)
    const { init: initialize, ...state } = useWorkerState(session)
    const init = () => initialize(signal => session.init({ signal }))
    const { run, ...operation } = useLatest<OcrResult | undefined>(undefined)
    const recognize = (image: Blob, { layout, rotation }: Pick<OcrRequest, 'layout' | 'rotation'> = {}) =>
        run(async signal => (await session.recognize(image, { layout, rotation, signal: AbortSignal.any([signal, scope.signal]) })).output)
    return { init, recognize, ...state, ...operation }
}
