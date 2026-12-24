import { resolve } from 'node:path'
import { defaultClientConditions } from 'vite'
import { defineConfig } from 'vitest/config'

export default defineConfig({
    base: './',
    publicDir: false,
    // Library builds otherwise inline the full WASM binary in each worker.
    resolve: { conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions] },
    worker: { format: 'es' },
    test: {
        environment: 'happy-dom',
        setupFiles: ['@vitest/web-worker'],
        include: ['test/**/*.test.ts'],
    },
    build: {
        lib: {
            formats: ['es'],
            entry: {
                'index': resolve(import.meta.dirname, 'src/index.ts'),
                'documents/index': resolve(import.meta.dirname, 'src/documents/index.ts'),
                'vue/index': resolve(import.meta.dirname, 'src/vue/index.ts'),
            },
            fileName: (_format, entryName) => `${entryName}.js`,
        },
        rolldownOptions: { external: ['vue'] },
    },
})
