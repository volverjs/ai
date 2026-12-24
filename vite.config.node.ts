import { resolve } from 'node:path'
import { defineConfig } from 'vite'

export default defineConfig({
    publicDir: false,
    // The bundled Emscripten loader uses the CommonJS directory even with an explicit wasmBinary.
    define: { __dirname: 'import.meta.dirname' },
    build: {
        outDir: 'dist/node',
        target: 'node22',
        lib: {
            formats: ['es'],
            entry: {
                index: resolve(import.meta.dirname, 'src/node/index.ts'),
                worker: resolve(import.meta.dirname, 'src/node/worker.ts'),
                pdf: resolve(import.meta.dirname, 'src/node/pdf.ts'),
                cli: resolve(import.meta.dirname, 'src/node/cli.ts'),
            },
            fileName: (_format, name) => `${name}.js`,
        },
        rolldownOptions: {
            platform: 'node',
            external: [/^node:/, 'crypto', 'fs', 'path', 'module', 'url', '@huggingface/transformers', 'sharp'],
        },
    },
})
