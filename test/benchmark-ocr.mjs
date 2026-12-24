import { lstat, readdir, readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { Ocr } from '@volverjs/ai/node'

const distance = (reference, observed) => {
    const row = Uint32Array.from({ length: observed.length + 1 }, (_, i) => i)
    for (const token of reference) {
        let diagonal = row[0]++
        for (let i = 1; i < row.length; i++) {
            const previous = row[i]
            row[i] = Math.min(row[i - 1] + 1, previous + 1, diagonal + Number(token !== observed[i - 1]))
            diagonal = previous
        }
    }
    return row[observed.length]
}
const normalize = text => text.normalize('NFC').trim().replace(/\s+/gu, ' ')
const load = async (path, limit) => {
    const file = await lstat(path)
    if (!file.isFile() || !file.size || file.size > limit) {
        throw new Error('Expected a bounded regular file')
    }
    return readFile(path)
}
const run = async () => {
    const [, , modelPath, corpus, language] = process.argv
    if (!modelPath || !corpus || !['it', 'en'].includes(language)) {
        throw new Error('Missing model root, corpus or language')
    }
    const root = await realpath(corpus)
    const files = (await readdir(root)).filter(file => /\.(?:png|jpe?g|webp)$/iu.test(file)).sort()
    if (!files.length) {
        throw new Error('No input pages')
    }
    const ocr = new Ocr({ modelPath, language })
    let characters = 0
    let words = 0
    let characterErrors = 0
    let wordErrors = 0
    try {
        for (const file of files) {
            const path = join(root, file)
            const reference = normalize((await load(`${path}.txt`, 64000)).toString('utf8'))
            const { output } = await ocr.recognize(await load(path, 25 * 1024 * 1024), { layout: 'auto' })
            const observed = normalize(output.text)
            if (!reference || Math.max(reference.length, observed.length) > 10000) {
                throw new Error('Invalid page length')
            }
            const tokens = reference.split(' ')
            characters += [...reference].length
            words += tokens.length
            characterErrors += distance([...reference], [...observed])
            wordErrors += distance(tokens, observed ? observed.split(' ') : [])
        }
    }
    finally {
        await ocr.terminate()
    }
    console.log(JSON.stringify({ language, pages: files.length, characters, characterErrors, cer: characterErrors / characters, words, wordErrors, wer: wordErrors / words }))
}
run().catch(() => {
    console.error('OCR benchmark failed. Provide a model directory, a directory of image and image.txt pairs, and it or en. Check asset integrity and page limits.')
    process.exitCode = 1
})
