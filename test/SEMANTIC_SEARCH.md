# Search benchmarks

## Method

The benchmark uses a single shared index of `title` and `description`, keyed by `id`. MiniLM L12 multilingual runs quantized (q8), with mean pooling, L2 normalization, 384 dimensions and batches of eight. Each benchmark size is indexed from scratch. Model loading is measured separately. Index time includes projection, document encoding, vector normalization and the inverted term index. There is no persistent index in the three main runs.

The 20 labeled queries target 12 [support articles](fixtures/search-sample.json) and 20 [catalog records](fixtures/search-catalog.json): eight Italian and English support questions, four codes, four names and four mixed queries. There is one expected record per query. Both the Node and browser benchmarks use the original 0.2.0 fixtures. Product pairs deliberately share descriptions to test exact code matching. The documentation playground uses separate data.

[The generator](searchBenchmark.mjs) adds deterministic synthetic products with similar names, unique codes and short Italian or English descriptions, then shuffles all records. Every row is embedded. The larger sizes contain the smaller corpus, but not in the same order. No user data is required.

- **Keyword** counts whole query terms with IDF weights, including compound identifiers. Case and Latin accents are ignored. Missing terms count in the denominator. The query requires no model inference.
- **Semantic** uses cosine similarity only. This remains the library default.
- **Hybrid** combines 65% cosine similarity with 35% weighted term coverage before picking the top three. This is a starting point, not a fitted optimum.

Hit@1 and Hit@3 are counts of distinct queries where the expected record is first or within the first three. They are not precision scores. Each mode gets one warm-up, then three rotations through the same 20 queries, with execution order rotated across modes. Timings use 60 individual calls per mode and size, not the playground's shared `compare()` path. Median and p95 use nearest ranks. A different target rank across repetitions fails the benchmark. Timings include query encoding for semantic and hybrid, but exclude UI rendering. The benchmark measures one index build per size, not a distribution of build times.

## Reproduction

1. Run `pnpm install --frozen-lockfile`, `pnpm test`, `pnpm build` and `pnpm test:package`. These checks do not download model weights.
2. Prepare `Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/2c4055b12046f11709e9df2c122e59ffbdc2f900/` inside a local mirror. Copy `config.json`, `tokenizer.json`, `tokenizer_config.json`, `special_tokens_map.json` and `onnx/model_quantized.onnx` from that revision. The ONNX file is 118,308,126 bytes, SHA-256 `66fc00f5f29afcaff34092e1bdd20008ca3918265a82fb9695a551e510cc4ebc`.
3. Run `pnpm bench:search /absolute/path/to/mirror` to benchmark the built library with native CPU inference in separate Node processes. Append `100`, `1000` or `10000` for one size. The command verifies the weights, disables remote model access and prints one JSON record per size, including the individual target ranks (0 means outside the first three).
4. Run `pnpm test:browser /absolute/path/to/mirror` and open the printed loopback address. Select **Benchmark 100**, **Benchmark 1000** and **Benchmark 10000** in order. **Test semantic search** runs just the original eight support questions. **Test IndexedDB 10000** is a separate opt-in run: it builds and saves the index, reopens it in a new instance, checks the top three hybrid hits for `ax-204` and deletes the temporary cache. No other model is needed for these buttons.
5. In **Examples > Semantic search**, compare the three result lists with different weights. Try a CSV with quoted fields and a flat JSON array. Check that selecting new fields invalidates the index, clearing removes results, and cancellation stops indexing. The playground does not persist uploaded data.

Starting with 0.5.0, the benchmark and offline precompiler use the same `@volverjs/ai/node` encoder as a server application. The load measurement now includes the child process and verification of the full model and tokenizer. `parentPeakRssKiB` excludes the native child; it is not comparable to the single-process measurements below. Use `pnpm test:node-search /absolute/path/to/mirror` with [both pinned models](../docs/contents/semantic-search.md#run-on-a-node-server) to check the packaged API separately.

## Observed on 2026-12-17

Apple M1 Pro, 16 GiB RAM, macOS. Transformers.js 4.3.2. The browser test used the production Vite consumer of the packed library in embedded Chromium 152 with a dedicated WebAssembly worker and a loopback model server. The first run used a fresh origin; subsequent runs reused cached assets but created new workers. Each score cell below shows **Hit@1 / Hit@3** out of 20.

| Records | Model init | Index | Vector MiB | Keyword | Semantic | Hybrid |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 1.55 s | 2.98 s | 0.15 | 12 / 13 | 12 / 17 | 17 / 19 |
| 1,000 | 0.86 s | 26.88 s | 1.46 | 12 / 13 | 10 / 14 | 17 / 19 |
| 10,000 | 0.92 s | 275.31 s | 14.65 | 12 / 13 | 10 / 13 | 17 / 19 |

**Chromium query latency in ms, median / p95.** Keyword medians rounded to zero at the browser timer's 0.1 ms resolution.

| Records | Keyword | Semantic | Hybrid |
| ---: | ---: | ---: | ---: |
| 100 | <0.1 / 0.1 | 12.3 / 16.7 | 12.4 / 16.6 |
| 1,000 | <0.1 / 0.1 | 12.6 / 16.5 | 12.9 / 16.7 |
| 10,000 | <0.1 / 0.5 | 17.6 / 21.9 | 17.7 / 22.1 |

At 10,000 records, hybrid and semantic both retrieved 7 of 8 support answers in the first three. All modes missed the Italian parcel tracking question. Hybrid and keyword both found all four product codes first; semantic found none in the first three. For names and mixed queries, hybrid found all eight first. The exact-code cases and synthetic distractors favor keyword matching; the bilingual questions favor semantic matching. These are regression examples, not independent evidence for a production corpus.

**IndexedDB in Chromium, 10,000 records (before incremental indexing).** This measurement predates the per-row binary cache format. A separate run built and saved the index in 921.64 s. A new index instance restored the vectors and rebuilt the term index in 358.3 ms. The top three hybrid hits and scores for `ax-204` were identical before and after restoring. The model was already loaded and the records were in memory. The restore time excludes model startup, file parsing and query execution. The initial build time includes all document inference and varied substantially between runs. The difference from the 275.31 s memory-only run does not isolate the cost of writing to IndexedDB.

**Node 24.15.0 ARM64, native ONNX Runtime, four CPU threads.** Peak RSS is the high-water mark of the entire isolated process, including model, runtime, file reads and transient allocations. It is not the memory footprint of the vectors or an estimate of browser peak memory.

| Records | Index | Peak RSS MiB | Keyword ms p50 / p95 | Semantic ms p50 / p95 | Hybrid ms p50 / p95 | Hybrid Hit@1 / Hit@3 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 0.28 s | 739 | 0.011 / 0.028 | 2.34 / 2.68 | 2.31 / 2.67 | 17 / 19 |
| 1,000 | 2.26 s | 768 | 0.016 / 0.085 | 2.59 / 4.20 | 2.61 / 4.13 | 17 / 19 |
| 10,000 | 22.25 s | 818 | 0.017 / 0.714 | 7.21 / 9.71 | 7.18 / 8.98 | 17 / 19 |

Vector bytes count only the float buffers. See the separate renderer measurements below. A narrow viewport is not a mobile performance test.

## Release candidate checks, 2026-12-17

The packed 0.2.0 consumer ran in a fresh embedded Chromium 152 renderer on the same M1 Pro. The Node CPU precompiler generated a 15,680,080-byte file. With the 10,000 rows and file already in memory, strict import took 110.4 ms and the first keyword lookup found `AX-204` before model initialization. The hybrid queries then loaded the local WebAssembly model and retrieved the expected document in the first three results for 19 of 20 queries. Changing a single title took 33.9 ms with a warm model, encoding one document and reusing 9,999 vectors.

A separate run in the same renderer with cached model assets built and saved 10,000 records in 270.50 s. A new index instance restored the per-row IndexedDB snapshot in 122.5 ms, including rebuilding the keyword postings. The top three hybrid hits and scores matched. After explicit deletion the object store contained zero snapshots. Neither import nor restore time includes fetching the records or model startup.

On macOS, identify the extra renderer PID created for the isolated tab, then sample that PID's resident set size with `ps -p <pid> -o rss=` throughout each scenario. The median sampling interval was 103 ms. The precompiled scenario started at 82 MiB and peaked at 1,164 MiB across fetch, import, worker startup, queries and update. The separate IndexedDB run started at 91 MiB and peaked at 1,096 MiB. These are sampled renderer peaks, not the total footprint of the browser, a guaranteed upper bound, or memory attributable solely to the index. The vector buffers themselves occupy 14.65 MiB. These single runs do not establish which path uses less memory.

The production playground was checked with the model and runtime roots redirected to a local mirror. It loaded no weights on mount or strict import. A keyword-only selection of `AX-204` stayed visible when `lampada per leggere` found both reading lamps after opt-in. Verified one shared initialization, a single embedding per comparison, the weight control, a CSV with a quoted newline, a one-record update, export and reimport, rejection of malformed and mismatched input, and cancellation of a JSON build. Checked layout at 320, 390, 1,280 and 1,440 CSS pixels and both color schemes. All nine guide snippets stayed inside the content width with local scrolling.

## Mobile checks, 2026-12-17

A Samsung Galaxy S10 (SM-G973F, Android 12, Chrome 159) ran the same 10,000 synthetic records and 20 labeled queries. The test served the JavaScript from the 0.2.0 candidate, the 15,680,080-byte CPU index and pinned MiniLM assets over USB to a loopback origin. No files or queries from the phone were used. A disconnected USB tunnel interrupted the first initialization before the runtime could load. The renderer remained alive. Both runs below completed after reconnecting.

| Galaxy S10 | Local weights cached, runtime fetched | Cold model and runtime |
| --- | ---: | ---: |
| Fetch index over USB | 631 ms | 524 ms |
| Strict import after fetch | 471 ms | 454 ms |
| First exact code lookup, before model initialization | 0.6 ms | 0.6 ms |
| Restore from IndexedDB with reordered rows | 519 ms | 476 ms |
| Initialize multilingual MiniLM | 7.41 s | 13.81 s |
| First hybrid query after initialization | 629 ms | 501 ms |
| Hybrid p50 / p95 | 82 / 138 ms | 72 / 161 ms |
| Update one title, 9,999 vectors reused | 189 ms | 200 ms |
| Fresh build of 100 rows with a warm model | 8.06 s | 7.00 s |
| Sampled renderer RSS peak | 1,253 MiB | 1,210 MiB |

Each column is a single run, not a cold vs warm speedup estimate. Each query ran once per column, including the first query in the nearest-rank percentiles. Fetch and initialization include local USB transfers, not public internet latency. Full on-device encoding of 10,000 rows was not attempted. The extra Chrome sandbox process was identified by its new PID and sampled via `adb shell ps -A -o PID,PPID,RSS,NAME` at a median interval of about 330 ms. Before model startup the sampled peak across import, keyword search and the cache round trip was about 360 MiB. RSS is not Android PSS, total browser memory or a guaranteed upper bound. Low-memory devices may behave differently.

Both runs returned 17/20 expected answers first and 19/20 in the top three. The Italian parcel question remained outside the top three. There were zero model requests before opt-in. Strict import and subsequent restore each reused 10,000 vectors. The temporary cache entry was absent after deletion. After cancellation the index still held 100 records and the worker had processed only the first eight inputs of the attempted rebuild.

On the 411 CSS pixel wide phone, the production playground fit the viewport. Touch interaction with the product combobox preserved the selected router during a new query. The 32-row comparison shared the already initialized worker, with one query embedding for all three lists. Before query normalization the two reading lamps ranked first and second for `lampada per leggere`, third and fifth for the keyboard-capitalized `Lampada per leggere`, and outside the top five for `LAMPADA PER LEGGERE`. A separate Node CPU check reproduced the sensitivity to case. Keyword scores did not change; the multilingual encoder's scores did.

Safari 18.3 on an iPhone 15 simulator also completed strict import, keyword lookup, cache restore and deletion, a one-record update, the 100-row build and cancellation. The same 20 queries produced the same target ranks, and the playground loaded at 393 CSS pixels without horizontal overflow. This is a compatibility check, not an iPhone hardware benchmark or a full Safari touch test. Android emulator video was unavailable on the test host. The Galaxy results are from physical hardware.

## Query normalization regression check

The measurements above used the original spelling, now available with `queryNormalization: 'preserve'`. After the change, both native CPU and the compiled WebAssembly worker under Node returned identical IDs and scores across all three spellings of the reading lamp query in the 20-product combobox catalog. Both lamps occupied the first two positions with the default `auto` policy. The **Test precompiled index** fixture also checks the three spellings.

On the original 10,000-record CPU snapshot, both runtimes returned 18/20 hybrid Hit@1 and 19/20 Hit@3 using `auto`, versus 17/20 and 19/20 with `preserve`. The invoice moved from second to first; parcel tracking still missed. All 10,000 document vectors were reused and re-exporting the index produced the same bytes. This is a fixed regression set, not a population estimate.

## Incremental builds and portable snapshots

To generate the same fixture, run the following from the repository root with an existing empty `./out` directory and the model mirror in `./models`. All precompiler arguments that name files or directories must be relative to the working directory. Use real files and directories, not symlinks. The CLI writes new `.vvai` files only. The browser test takes a separate trusted mirror directory and builds its synthetic records in memory.

```bash
node --input-type=module <<'JS'
import { writeFileSync } from 'node:fs'
import support from './test/fixtures/search-sample.json' with { type: 'json' }
import catalog from './test/fixtures/search-catalog.json' with { type: 'json' }
import { corpus } from './test/searchBenchmark.mjs'
const { items } = corpus(support, catalog, 10000)
const save = name => writeFileSync(`./out/${name}.json`, JSON.stringify(items), { flag: 'wx' })
save('products')
items[0] = { ...items[0], title: 'New AX-20100' }
save('edited')
items.reverse()
save('shuffled')
JS
pnpm precompile:search --mirror ./models --id id --field title --field description --input ./out/products.json --output ./out/products.vvai
pnpm precompile:search --mirror ./models --id id --field title --field description --input ./out/edited.json --previous ./out/products.vvai --output ./out/edited.vvai
pnpm precompile:search --mirror ./models --id id --field title --field description --input ./out/shuffled.json --previous ./out/edited.vvai --output ./out/shuffled.vvai
```

On the same machine with Node 24.15.0, single runs of the offline CLI on 10,000 rows produced the following counts. Elapsed time includes opening any previous snapshot, initializing MiniLM if needed, updating the index, exporting it and writing the result. It excludes process startup and JSON parsing.

| Input | Encoded | Reused | Elapsed |
| --- | ---: | ---: | ---: |
| Initial | 10,000 | 0 | 23.59 s |
| One changed title | 1 | 9,999 | 0.91 s |
| Reversed order | 0 | 10,000 | 0.22 s |

Each VVAI v1 file was 15,680,080 bytes: 80 bytes of header and checksum plus 32 bytes of fingerprint and 1,536 bytes of vectors per row. A local Node worker-thread harness using the compiled WebAssembly worker imported the native CPU file with no inference. Re-exporting the same rows produced identical bytes. On the 20 hybrid queries the expected ID ranked first 17 times and in the first three 19 times. Changing a title sent a single text to the worker. This tests interoperability, not browser performance.

For an independent browser check, `pnpm test:browser /absolute/path/to/mirror --precompile` generates the 10,000-record fixture before starting the loopback server. Select **Test precompiled index**. Import and keyword search must not initialize the model. The first hybrid query loads it, then one changed title should yield one new vector and 9,999 reused ones. The browser fixture reports import time separately from fetching the binary.
