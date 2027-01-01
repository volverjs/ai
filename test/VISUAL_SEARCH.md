# Visual search on product photographs

Development benchmark, 2026-12-28. On this furniture and homeware sample, preserving the whole object mattered more than indexing a second view. With 240 products, one padded view retrieved the exact product first for 204 catalog queries, compared with 147 using the default center crop. Adding another padded view gave 206. This is an experiment with input preparation, not a change to the public API or a recommendation to deploy CLIP.

## Sample and controls

[Amazon Berkeley Objects (ABO)](https://amazon-berkeley-objects.s3.amazonaws.com/index.html) provides product types, listing images and turntable photography. Each of 12 categories contributes 20 indexed products, 10 different products for category queries, and 10 new products for the confirmation. The full sample has 480 products and 1,080 JPEGs. Both encoded file hashes and decoded RGB pixel hashes were distinct. Different IDs can still denote near-identical variants. We did not filter difficult products or remove errors after seeing the results.

- **Exact product:** index turntable frame 0, not necessarily a frontal view. Query by frame 18 (a 90° turn) or by the listing's separate main catalog image (ABO `images/small`, at most 256 px). The latter may be a related shot, derivative or render. The ground truth is the product linked through the listing, not a human preference judgment.
- **Different product:** query with frame 0 of each of the 120 products excluded from that gallery. Any result of the same ABO product type is relevant. This tests category retrieval, not whether the item was absent from model training.
- **Text:** one fixed English prompt per category, `a photo of a <noun>` or `a photo of an ottoman`. Use `stool` for `STOOL_SEATING` and `plant pot` for `PLANTER`. Five repeats measure latency, not 60 independent queries. No captions, IDs, filenames or category labels are passed to the image encoder.
- **Framing:** `center` is the default in the 0.9.0 development build. It crops the center square before resampling to 224 × 224. `pad` extends the shorter dimension with white on both index and query inputs, then uses the same encoder. White matched the studio backgrounds. This does not change neutral-gray alpha compositing. Non-square padded inputs are re-encoded as lossless PNGs outside the library.
- **Two views:** `two` and `pad-two` also index frame 18. Query only with the separate catalog image. Retrieve 10 images and keep the first five distinct products by maximum cosine, so two views cannot count twice. Frame 18 never queries an index containing that frame.

## Retrieval results

Hit@1 counts queries whose first result is relevant. Hit@5 counts queries with at least one relevant product in the first five. Random ranking would yield 0.4% and 2.1% for a single exact ID, or 8.3% and 35.5% for any of the 20 same-category products among 240.

| Query | Gallery | Hit@1 | Hit@5 |
| --- | --- | ---: | ---: |
| Catalog image | Center, one view | 147/240 | 198/240 |
| Catalog image | Center, two views | 155/240 | 205/240 |
| Catalog image | Padded, one view | 204/240 | 231/240 |
| Catalog image | Padded, two views | 206/240 | 229/240 |
| 90° turn | Center, one view | 176/240 | 197/240 |
| 90° turn | Padded, one view | 211/240 | 221/240 |
| Different product, same category | Center, one view | 94/120 | 115/120 |
| Different product, same category | Padded, one view | 96/120 | 116/120 |
| English category prompt | Center, one view | 9/12 | 11/12 |
| English category prompt | Padded, one view | 9/12 | 12/12 |

For category searches, same-category slots among the first five improved from 399/600 to 432/600 for different products and from 36/60 to 41/60 for text. A high score is not proof of identity. With padding, 37 of the 120 absent products still had a top result scoring at least 0.95 (29 with center cropping). These are descriptive counts, not a calibrated rejection policy.

**Paired comparison.** On catalog queries, padding fixed 70 misses and lost 13 correct first results, a net gain of 23.8 percentage points (95% interval +17.1 to +30.4). Adding a second view to padding gained seven and lost five (+0.8 points, interval -2.1 to +3.8). On the 47 indexed images with an aspect ratio of at least 2:1 in either direction, padding raised catalog Hit@1 from 12 to 37. On the other 193 it went from 135 to 167. The aspect breakdown is exploratory.

**Confirmation.** After the first comparison, take the next 10 eligible products per category. Index frame 0 of these 120 new products and the 120 earlier category-query products as distractors. None of the original 240 indexed products are present. Only the 120 new catalog images are queries. Center cropping scored 77/120 first and 100/120 in five. Padding scored 96/120 first and 113/120 in five: 29 first-place gains and 10 losses (+15.8 points, interval +6.7 to +25.0). Both sets are from the same source. Intervals use 10,000 paired bootstrap resamples of products within each fixed category, reporting the 2.5th and 97.5th percentiles. They do not measure uncertainty across new catalogs, categories or shooting conditions.

### Where the model struggled

Counts below compare one view with center crop and one view with padding, respectively. Text columns count relevant results in the five returned for that category's single prompt.

| Type | Catalog first / 20 | 90° first / 20 | Text relevant / 5 |
| --- | ---: | ---: | ---: |
| Cabinet | 13 → 17 | 15 → 20 | 2 → 2 |
| Chair | 15 → 18 | 19 → 19 | 2 → 4 |
| Desk | 13 → 17 | 16 → 19 | 3 → 4 |
| Lamp | 8 → 17 | 19 → 20 | 5 → 5 |
| Ottoman | 13 → 18 | 15 → 19 | 0 → 2 |
| Pillow | 19 → 19 | 3 → 3 | 5 → 5 |
| Plant pot | 16 → 16 | 18 → 18 | 2 → 2 |
| Shelf | 5 → 11 | 10 → 17 | 5 → 4 |
| Sofa | 10 → 16 | 10 → 17 | 4 → 3 |
| Stool | 13 → 17 | 18 → 20 | 1 → 1 |
| Table | 10 → 19 | 13 → 19 | 4 → 4 |
| Vase | 12 → 19 | 20 → 20 | 3 → 5 |

A side view may hide a pillow's pattern. Conversely, rotating a nearly symmetric vase may change very little. Reviewing high-scoring misses also showed close furniture variants; the metric deliberately counts a visually similar but different listing as wrong for exact identification.

### Transformations of an indexed photo

These are derived queries from frame 0, not independent photographs. The gallery is the unmodified one-view center baseline. Every row uses the same 240 source photos.

| Modification | Hit@1 | Hit@5 |
| --- | ---: | ---: |
| Resize to fit 160 × 160 and encode JPEG at quality 60 | 190 | 222 |
| Keep 65% of each dimension starting at 10% from the left and top | 130 | 188 |
| Recolor near-white border-connected pixels to RGB 100, 117, 140 | 212 | 237 |

The background stress test uses four-connected neighbors with all RGB channels at least 245. The median modified fraction was 35.5%, ranging from 6.1% to 93.4%. This can include light parts of the product. It does not simulate a different room or measure segmentation quality.

## Integrated contain mode

`contain` uses `new ImageEmbedding({ fit: 'contain' })` with the original files and white margins. It avoids the external square PNG conversion in `pad`. On the same Node 24 setup, all five product IDs and cosine scores matched the `pad` reference for each of the 660 main calls and 120 confirmation calls, including text repeats. This is sample-specific, not a guarantee of identical floating-point results on other platforms. The main 240-image build took 18.26 s, catalog median 23.1 ms, p95 26.2 ms. The snapshot still occupied 499,280 bytes. Do not mix `cover` and `contain` snapshots even when the external preparation produces equivalent pixels.

## Runtime and reproducibility

Apple M1 Pro, 16 GiB, macOS ARM64, Node 22.16.0 and 24.15.0, Sharp 0.35.6, Transformers.js 4.3.2 and ONNX Runtime 1.30.0 CPU. The model was [Xenova/clip-vit-base-patch32](https://huggingface.co/Xenova/clip-vit-base-patch32/tree/6b7c523703ae26e39be4b03774966f8571c7f523), q8, 512 dimensions, normalized cosine. See the [original research model card](https://huggingface.co/openai/clip-vit-base-patch32) for bias, language and deployment limitations.

A single view uses 491,520 vector bytes and a 499,280-byte `.vvai` snapshot. Two views use 983,040 vector bytes and a 998,480-byte snapshot. This does not include model or decoder memory. The two Node versions returned identical ordered top-five product IDs and scores on all 2,424 primary cases across the four configurations, counting each text prompt once per configuration.

One Node 24 run per configuration, sequential, using verified local weights:

| Configuration | Cold build | Import | Catalog median | Catalog p95 |
| --- | ---: | ---: | ---: | ---: |
| Center, one view | 9.11 s | 4.75 ms | 21.5 ms | 26.8 ms |
| Padded, one view | 19.45 s | 5.34 ms | 23.4 ms | 33.0 ms |
| Center, two views | 20.29 s | 8.04 ms | 21.3 ms | 26.0 ms |
| Padded, two views | 38.48 s | 8.16 ms | 21.7 ms | 27.0 ms |

Build includes model startup, file reads and any padding, not the initial corpus check or export. Import uses an in-memory snapshot. Catalog timings include reading each query, optional padding and PNG encoding, inference and search. Other tasks time search only, excluding fixture generation and input preparation. Percentiles use nearest ranks. For center framing, the first text request took 506 ms, then the median was 4.3 ms (p95 7.0 ms, 60 calls). Differences of a few milliseconds in a single run should not be used to rank implementations.

The peak sampled sum of resident memory for the Node parent and its inference children was 1,140 MiB for the full center run (799 samples, roughly 75 ms apart). This includes Sharp and test transformations, may double-count shared pages, and is not the memory footprint of the vector index. The workloads differ: two-view runs do not load the text model or generate stress queries.

As a portability check, the compiled web worker queried a CPU-built center snapshot under a Node worker adapter with local WASM and Sharp decoding. The first product agreed with native Node for 23/24 catalog queries (first two per category in benchmark order) and 12/12 text queries. This is not a browser timing test. No physical phone, camera roll, real room backgrounds or private customer photos were used.

### Reproduce

Run from the checkout with Node 22 or 24, dependencies installed and a trusted private directory outside the checkout. The preparation command explicitly fetches about 154 MB from the official ABO bucket, checks the pinned metadata and corpus digests and creates a fresh private subdirectory. `bench:photos` uses only verified local files. The dataset, logs and model weights do not belong in the repository or npm package.

```sh
pnpm install --frozen-lockfile
pnpm build
node dist/node/cli.js models install clip-vision --model-path "$MODELS"
node dist/node/cli.js models install clip-text --model-path "$MODELS"
node dist/node/cli.js models verify --model-path "$MODELS"
node test/prepare-photos.mjs --download "$PRIVATE_DIR"
# Set PHOTOS to the sample directory printed by the preparation command.
for mode in center contain pad two pad-two; do
    pnpm bench:photos "$MODELS" "$PHOTOS" "$mode"
done
for mode in center contain pad; do
    pnpm bench:photos "$MODELS" "$PHOTOS" "$mode" --confirm
done
```

[Preparation](prepare-photos.mjs) orders eligible listings by SHA-256 of `abo-visual-1:<spin_id>` within category and rejects repeated spin, item and selected image IDs. It takes the first 20, next 10 and next 10 per class, then orders each corpus by the hash of `abo-order-1:<spin_id>`. [Measurement](benchmark-photos.mjs) verifies the corpus first and checks the bytes of each photograph again when reading it for processing. The timings above predate this extra per-read check. The `first` and `five` outputs are query counts. `category` counts same-type slots, including the target when present. `--details` adds per-case positions, scores and timings, never filenames or image bytes.

### Attribution

Data and photographs © Amazon.com, [Amazon Berkeley Objects](https://amazon-berkeley-objects.s3.amazonaws.com/index.html), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) without warranty. Dataset, archives and benchmarks: Matthieu Guillaumin, Thomas Dideriksen, Kenan Deng, Himanshu Arora, Arnab Dhua, Xi (Brian) Zhang, Tomas Yago-Vicente, Jasmine Collins, Shubham Goel and Jitendra Malik. See Collins et al., [ABO: Dataset and Benchmarks for Real-World 3D Object Understanding](https://arxiv.org/abs/2110.06199), CVPR 2022. Local modifications are limited to the sampling, padding, resizing, JPEG recompression, cropping and recoloring described above. No endorsement is implied.
