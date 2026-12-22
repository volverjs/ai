import { resolve } from 'node:path'
import ESLint from '@nabla/vite-plugin-eslint'
import Vue from '@vitejs/plugin-vue'
import MarkdownIt from 'markdown-it'
import MarkdownItAnchor from 'markdown-it-anchor'
import MarkdownItPrism from 'markdown-it-prism'
import { defaultClientConditions, defineConfig } from 'vite'
import { plugin as Markdown, Mode } from 'vite-plugin-markdown'
import Stylelint from 'vite-plugin-stylelint'
import VueRouter from 'vue-router/vite'
import packageJson from './package.json' with { type: 'json' }

const codeBlocks = (md: MarkdownIt) => {
    const fence = md.renderer.rules.fence!
    md.renderer.rules.fence = (tokens, index, options, env, renderer) => {
        const lang = tokens[index].info.trim().split(/\s+/)[0]
        const code = fence(tokens, index, options, env, renderer)
        return `<pj-code-block language="${md.utils.escapeHtml(lang)}">${code}</pj-code-block>\n`
    }
}

export default defineConfig(({ mode }) => ({
    resolve: {
        conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions],
        alias: {
            '~/': `${resolve(import.meta.dirname, 'src')}/`,
            '@/': `${resolve(import.meta.dirname, 'docs')}/`,
        },
    },
    base: mode === 'development' ? './' : '/ai/',
    build: { outDir: 'dist-docs' },
    worker: { format: 'es' },
    plugins: [
        VueRouter({
            routesFolder: 'docs/pages',
            caseSensitive: false,
            dts: 'docs/typed-router.d.ts',
        }),
        Vue(),
        Stylelint(),
        Markdown({
            mode: [Mode.HTML, Mode.VUE, Mode.TOC],
            markdownIt: MarkdownIt({ html: true, linkify: true })
                .use(MarkdownItPrism)
                .use(codeBlocks)
                .use(MarkdownItAnchor, {
                    permalink: MarkdownItAnchor.permalink.ariaHidden({
                        placement: 'before',
                        renderAttrs: () => ({ tabindex: -1 }),
                    }),
                }),
        }),
        {
            name: 'omit-markdown-hmr-id',
            apply: 'build',
            enforce: 'pre',
            transform(code, id) {
                // vite-plugin-markdown embeds the absolute source path even in production.
                if (id.endsWith('.md')) {
                    return code.replace(`\nVueComponent.__hmrId = ${JSON.stringify(id)}\n`, '\n')
                }
            },
        },
        ESLint(),
    ],
    define: { __PACKAGE_VERSION__: JSON.stringify(packageJson.version) },
    css: {
        preprocessorOptions: {
            scss: { additionalData: `@use "@/assets/scss/settings" as *;` },
        },
    },
}))
