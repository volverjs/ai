import type { RuntimeOptions } from '../models'

export enum TranslatorAction {
    Init = 'init',
    Translate = 'translate',
}

export type TranslatorInitEvent = {
    action: TranslatorAction.Init
    model: string
    runtime?: RuntimeOptions
    options?: {
        revision?: string
        cache_dir?: string
        local_files_only?: boolean
        [option: string]: unknown
    }
}

export type TranslatorTranslateEvent = {
    action: TranslatorAction.Translate
    text: string
    config: {
        tgt_lang?: string
        src_lang?: string
        max_length?: number
        max_new_tokens?: number
        [option: string]: unknown
    }
    key: string
}

export type TranslatorInputEvent
    = | TranslatorInitEvent
        | TranslatorTranslateEvent
        | { action: 'cancel', key: string }
