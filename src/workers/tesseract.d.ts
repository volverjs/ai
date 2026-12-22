declare module 'tesseract.js-core/tesseract-core-lstm.js' {
    export default function createCore(options: {
        wasmBinary: Uint8Array
        print: () => void
        printErr: () => void
    }): Promise<import('./tesseractTypes').TesseractModule>
}
