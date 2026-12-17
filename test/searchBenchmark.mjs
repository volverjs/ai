// The same corpus and measurements run in the packaged browser client and the offline CLI.
const kinds = ['Travel adapter', 'Custodia per tablet', 'Desk lamp', 'Filtro acqua', 'Laptop sleeve', 'Zaino urbano', 'Coffee grinder', 'Faro da bici', 'Travel mug', 'Cavo di rete', 'Wireless headphones', 'Giacca a vento']
const lines = ['Aurora', 'Alba', 'Orion', 'Rosa', 'North', 'Vela', 'Vento', 'Shore', 'Atlas', 'Monte', 'Nova']
const variants = ['Blue', 'Verde', 'Silver', 'Rossa', 'Black', 'Bianca', 'Ocean', 'Viola', 'Gray', 'Gialla']
const prefixes = ['AX', 'LX', 'AC', 'USB', 'VR', 'TE']

export const corpus = (support, catalog, count) => {
    const items = [...support.items, ...catalog.items]
    if (!Number.isSafeInteger(count) || count < items.length) {
        throw new RangeError(`At least ${items.length} records required`)
    }
    const queries = [...support.queries.map(q => ({ ...q, group: 'support' })), ...catalog.queries]
    let seed = 20261217
    const random = (length) => {
        seed = (seed * 16807) % 2147483647
        return seed % length
    }
    while (items.length < count) {
        const n = items.length
        const code = `${prefixes[random(prefixes.length)]}-${10000 + n}`
        const kind = random(kinds.length)
        const line = lines[random(lines.length)]
        const variant = variants[random(variants.length)]
        const size = 10 + random(70)
        items.push({
            id: `product-${n}`,
            title: `${code} ${kinds[kind]} ${line}`,
            description: kind % 2 ? `Serie ${variant}, modello ${size} per uso quotidiano.` : `${variant} series, model ${size} for daily use.`,
        })
    }
    // Avoid favoring labeled items when many rows have the same lexical score.
    for (let i = items.length - 1; i > 0; i--) {
        const j = random(i + 1)
        ;[items[i], items[j]] = [items[j], items[i]]
    }
    return { items, queries }
}

const percentile = (sorted, p) => sorted[Math.ceil(sorted.length * p) - 1]
const modes = ['keyword', 'semantic', 'hybrid']

export const benchmark = async (index, { items, queries }, { rounds = 3, onIndexProgress, signal } = {}) => {
    const start = performance.now()
    await index.index(items, { id: 'id', fields: ['title', 'description'], batchSize: 8, onIndexProgress, signal })
    const indexMs = performance.now() - start
    const timings = Object.fromEntries(modes.map(mode => [mode, []]))
    const ranks = queries.map(({ group, expected }) => ({ group, expected }))
    // One warm-up per mode. Each measured search includes its own query encoding where applicable.
    for (const mode of modes) {
        await index.search(queries[0].text, { mode, topK: 3, signal })
    }
    for (let round = 0; round < rounds; round++) {
        for (const [i, { text, expected }] of queries.entries()) {
            for (let j = 0; j < modes.length; j++) {
                const mode = modes[(i + j + round) % modes.length]
                const then = performance.now()
                const hits = await index.search(text, { mode, topK: 3, signal })
                timings[mode].push(performance.now() - then)
                const rank = hits.findIndex(hit => hit.id === expected) + 1
                if (round === 0) {
                    ranks[i][mode] = rank
                }
                else if (ranks[i][mode] !== rank) {
                    throw new Error(`Unstable ${mode} result for ${expected}`)
                }
            }
        }
    }
    const results = {}
    for (const mode of modes) {
        const sorted = timings[mode].sort((a, b) => a - b)
        results[mode] = {
            hit1: ranks.filter(row => row[mode] === 1).length,
            hit3: ranks.filter(row => row[mode] > 0).length,
            medianMs: percentile(sorted, 0.5),
            p95Ms: percentile(sorted, 0.95),
        }
    }
    return { count: items.length, queries: queries.length, rounds, indexMs, vectorBytes: index.vectorBytes, results, ranks }
}
