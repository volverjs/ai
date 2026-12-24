import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import process from 'node:process'
import { formatTranscript, Ocr, Transcription } from '@volverjs/ai/node'
import sharp from 'sharp'

const [modelPath, italian, english] = process.argv.slice(2)
assert(modelPath && italian && english, 'Pass the model root and the two synthetic WAV files from test/RELEASE.md')

const picture = text => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="160"><text x="45" y="100" font-family="Arial" font-size="64" fill="black">${text}</text></svg>`))
const blank = await sharp({ create: { width: 900, height: 160, channels: 3, background: 'white' } }).png().toBuffer()
for (const language of ['it', 'en']) {
    const text = language === 'it' ? 'Buongiorno Milano' : 'Good morning London'
    const reader = new Ocr({ language, modelPath })
    const input = picture(text)
    const png = await input.clone().png().toBuffer()
    const jpeg = await input.clone().flatten({ background: 'white' }).withMetadata({ orientation: 6 }).jpeg().toBuffer()
    const webp = await input.clone().rotate(270).webp({ lossless: true }).toBuffer()
    try {
        await Promise.all([reader.init(), reader.init()])
        await assert.rejects(reader.recognize(png.subarray(0, 20)), { code: 'ERR_AI_IMAGE_INVALID', message: 'Cannot decode the image. Choose a valid, supported image.' })
        const tall = await sharp({ create: { width: 8, height: 8193, channels: 3, background: 'white' } }).jpeg().toBuffer()
        await assert.rejects(reader.recognize(tall), { code: 'ERR_AI_IMAGE_LIMIT' })
        const aborted = new AbortController()
        const cancelled = reader.recognize(png, { signal: aborted.signal })
        aborted.abort()
        await assert.rejects(cancelled, { name: 'AbortError' })
        for (const [image, rotation] of [[png, 0], [jpeg, 270], [webp, 90]]) {
            const { output } = await reader.recognize(image, { layout: 'line', rotation })
            assert.equal(output.text, text)
            assert.equal(output.rotation, rotation)
            assert.equal(output.language, language)
            assert.equal(output.width, 900)
            assert.equal(output.height, 160)
            assert(output.confidence > 0 && output.confidence <= 100)
            assert.equal(output.words.map(word => word.text).join(' '), text)
            for (const word of output.words) {
                assert(word.x >= 0 && word.y >= 0 && word.width > 0 && word.height > 0)
                assert(word.x + word.width <= output.width && word.y + word.height <= output.height)
                assert(word.confidence >= 0 && word.confidence <= 100)
            }
        }
        const empty = (await reader.recognize(blank)).output
        assert.equal(empty.text, '')
        assert.equal(empty.confidence, null)
        assert.deepEqual(empty.words, [])
        assert.equal((await reader.recognize(png)).output.text, text)
        console.log(`PASS: OCR ${language} transparent PNG, EXIF plus rotation, WebP, empty page, boxes, cancellation and reuse`)
    }
    finally {
        await reader.terminate()
    }
}

const speech = new Transcription({ modelPath, model: 'Xenova/whisper-tiny' })
try {
    for (const [file, language, start, end] of [[italian, 'it-IT', /buongiorno/i, /binario/i], [english, 'en-US', /good morning/i, /platform/i]]) {
        const input = await readFile(file)
        const { output } = await speech.transcribe(input, { language })
        assert(start.test(output.text) && end.test(output.text), `Check ${language} fixture and first/last phrase`)
        assert.equal(output.language, language.slice(0, 2))
        assert(!output.incomplete)
        assert(output.duration > 0 && output.duration <= 300 && output.segments.length > 0)
        for (const segment of output.segments) {
            assert(segment.start >= 0 && segment.start < segment.end && segment.end <= output.duration)
        }
        assert.equal(formatTranscript(output, 'txt'), output.text)
        assert(formatTranscript(output, 'srt').includes(' --> '))
        assert(formatTranscript(output, 'vtt').startsWith('WEBVTT\n'))
        console.log(`PASS: Whisper ${language} WAV, both phrases, ${output.segments.length} cues and TXT/SRT/WebVTT`)
    }
}
finally {
    await speech.terminate()
}
