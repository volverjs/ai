---
name: volverjs-ai
description: >-
  Use when developing with @volverjs/ai in TypeScript or Vue 3, or adding local
  inference to a Volver application: browser-native translation, Transformers.js
  fallback, image cutouts, MiniLM embeddings, keyword or hybrid search, VVAI
  snapshots, incremental indexes, or semantic VvCombobox product search.
  Covers Worker ownership, download consent, offline model mirrors and privacy.
  Do not use for unrelated cloud LLM APIs or ordinary selects without AI search.
---

# @volverjs/ai

## Start with the installed version

Check the dependency and exports before generating code. In a consumer, inspect
`node_modules/@volverjs/ai/dist/index.d.ts` and `dist/vue/index.d.ts`, then follow
their re-exports. In a checkout, use `src/index.ts` and `src/vue/index.ts`.
The checkout may use a placeholder package version. Do not infer the available
API from the version string alone.

- The 0.1.1 release includes translation and background removal.
- Embeddings, search, portable indexes and the combobox adapter belong to the
  0.2 line. Check that the installed build exports them. Do not tell users of an
  older build to import a missing symbol, or silently change their dependency.
- Import framework-independent classes from `@volverjs/ai` and Vue composables
  from `@volverjs/ai/vue`. Keep Vue and UI packages out of core consumers.

## Choose the smallest working path

Read the relevant reference before implementing a feature. Use the consumer's
actual data model, ID type and runtime constraints, not just the example fields.

| Request | Read | First decision |
| --- | --- | --- |
| Translate a language pair | [Translation](references/translation.md) | Probe native availability before offering a fallback model. |
| Make a transparent PNG | [Background removal](references/background-removal.md) | Choose a portrait or general foreground model. |
| Obtain vectors for short text | [Embeddings](references/embeddings.md) | Pick one encoder and a stable vector space. |
| Find products, help articles or identifiers | [Semantic search](references/semantic-search.md) | Use words for codes, cosine for paraphrases, hybrid for both. |
| Avoid re-embedding a shared catalog on each device | [Precompiled indexes](references/precompiled-indexes.md) | Ship a trusted file with matching, authorized rows. |
| Bind status and cancellation in Vue | [Vue integration](references/vue-integration.md) | Create composables in a scope, defer expensive operations. |
| Search a VvCombobox by meaning | [Combobox](references/ui-vue-integration.md) | Start with keywords, preserve selected labels, enable inference explicitly. |

## Non-negotiable behavior

1. Keep input local. Never replace unavailable inference with an external API.
   Distinguish model/runtime downloads from input transfer. A remote image URL
   still requires a network fetch. Do not log records, prompts, vectors or images.
2. Before initiating inference, show the model, approximate first-use download,
   license constraints and an explicit action. Creating a worker is not the same
   as downloading weights. A cache miss or a fallback can cause a large download.
3. Run browser workers in a client-only component or browser entry, not during
   server rendering. The offline precompiler uses a separate Node CPU source.
4. Check `modelInfo(id)` and the model's task, devices and revision. Use
   `getInferenceCapabilities(id, device)` to check device support. Never assume
   WebGPU works on every platform or for every model. Support a visible error path.
5. For self-hosting, configure **both** `modelBaseUrl` and `wasmBaseUrl`. Use
   trusted roots, never a URL supplied by an end user. Mirror the pinned model
   revision and the matching ONNX runtime, including its executable `.mjs` files.
   Check network requests for unwanted remote origins on a cold load.
6. Pass an `AbortSignal` to core operations, ignore superseded Vue results, and
   terminate only workers the caller owns. Clearing an index does not terminate
   its encoder. Cancellation may discard a result rather than interrupt a kernel.
7. Filter to authorized records **before** indexing. Field selection controls
   what gets embedded, not what the application returns in `hit.item`. Treat
   saved hashes and vectors as sensitive. Do not enable persistence implicitly.

## Verify the change

Test an empty input, an interrupted request, a retry, an unavailable provider,
and two overlapping searches. Inspect a fresh session for unintended downloads.
For Vue, test teardown with a shared worker and an independent index. For a
combobox, also check a selected item outside the result page and a short query.

In this repository run `pnpm lint`, `pnpm type-check`, `pnpm test`, `pnpm build`,
`pnpm test:package` and `pnpm build:docs` as applicable. Run model-backed checks
only with the requested local assets. Report what used real models, mocks,
a browser or a Node harness. Do not present synthetic relevance as production
accuracy or vector bytes as total memory.
