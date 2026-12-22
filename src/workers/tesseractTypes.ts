export type TesseractApi = {
    Init: (path: null, language: string, mode: number) => number
    SetPageSegMode: (mode: number) => void
    SetImage: (pointer: number, width: number, height: number, channels: number, stride: number) => void
    SetSourceResolution: (ppi: number) => void
    Recognize: (monitor: null) => number
    GetUTF8Text: () => string
    GetTSVText: (page: number) => string
    MeanTextConf: () => number
    Clear: () => void
    End: () => void
}

export type TesseractModule = {
    FS: { writeFile: (name: string, data: Uint8Array) => void, unlink: (name: string) => void }
    TessBaseAPI: new () => TesseractApi
    HEAPU8: Uint8Array
    _malloc: (bytes: number) => number
    _free: (pointer: number) => void
    destroy: (api: TesseractApi) => void
}
