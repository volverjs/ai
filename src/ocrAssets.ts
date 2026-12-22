export const ocrAssets = {
    core: {
        file: 'tesseract-core-lstm.wasm',
        url: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@6.1.2/tesseract-core-lstm.wasm',
        bytes: 2871085,
        integrity: 'sha256-Ig4uh1Ue3MuFUZeWoXBGn4qyqAVSFnieO4sa2hi3vCs=',
    },
    it: {
        file: 'ita.traineddata.gz',
        url: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/ita@1.0.0/4.0.0_best_int/ita.traineddata.gz',
        bytes: 1660998,
        integrity: 'sha256-9wL8+tKXzgKO3jYm0UZ7Z5OfI/8jWV+brdVGgc8lpNM=',
    },
    en: {
        file: 'eng.traineddata.gz',
        url: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int/eng.traineddata.gz',
        bytes: 2952873,
        integrity: 'sha256-RbTLNGckrBd08cNvQvGCuIe82yjr5j5v/5CsQfP8/5E=',
    },
} as const
