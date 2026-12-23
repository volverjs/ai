import type { Transcript } from './types/transcription.js'

export type TranscriptFormat = 'txt' | 'srt' | 'vtt'

const timestamp = (ms: number, format: 'srt' | 'vtt') => {
    const pad = (n: number) => String(Math.floor(n)).padStart(2, '0')
    const time = `${pad(ms / 3600000)}:${pad(ms / 60000 % 60)}:${pad(ms / 1000 % 60)}`
    return `${time}${format === 'srt' ? ',' : '.'}${String(ms % 1000).padStart(3, '0')}`
}

export const formatTranscript = (transcript: Transcript, format: TranscriptFormat) => {
    if (format === 'txt') {
        return transcript.text
    }
    if (format !== 'srt' && format !== 'vtt') {
        throw new RangeError('Choose txt, srt or vtt')
    }
    let previous = 0
    const cues = transcript.segments.map((segment, index) => {
        const start = Math.round(segment.start * 1000)
        const end = Math.round(segment.end * 1000)
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < previous || end <= start) {
            throw new RangeError('Subtitle cues must have increasing, non-overlapping timestamps')
        }
        previous = end
        const plain = segment.text.trim().replace(/\s+/gu, ' ')
        // SubRip readers can display HTML entities literally. Break tags and timing arrows with a zero-width space.
        const text = format === 'srt'
            ? plain.replaceAll('<', '<\u200B').replaceAll('-->', '--\u200B>')
            : plain.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
        const timing = `${timestamp(start, format)} --> ${timestamp(end, format)}`
        const number = format === 'srt' ? `${index + 1}\n` : ''
        return `${number}${timing}\n${text}\n`
    })
    return `${format === 'vtt' ? 'WEBVTT\n\n' : ''}${cues.join('\n')}`
}
