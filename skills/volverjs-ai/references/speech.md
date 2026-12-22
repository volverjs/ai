# Speech and subtitles

Requires the 0.3 API. Offer recording and transcription as separate user actions. Neither opening the view nor selecting a file should download weights. Whisper Tiny uses WebAssembly and about 44 MB on first load, plus the runtime. See the [transcription guide](https://volverjs.github.io/ai/#/transcription).

```typescript
import { formatTranscript, Transcription } from '@volverjs/ai'

async function transcribeClip(clip: Blob, language: string, signal: AbortSignal) {
    const speech = new Transcription({ model: 'Xenova/whisper-tiny' })
    try {
        const { output } = await speech.transcribe(clip, { language, signal })
        return { transcript: output, subtitles: formatTranscript(output, 'vtt') }
    }
    finally {
        speech.terminate()
    }
}
```

- Require the spoken language. Offer `transcriptionLanguages`; a text detector cannot infer it from audio. Input is a local file or blob up to 25 MiB, or mono 16 kHz PCM in a `Float32Array`. Maximum decoded duration: 300 seconds.
- Call `await startMicrophone({ signal, maxSeconds: 120 })` from a recording button in a secure context. Keep the handle. Call `stop()` to finish and await `result`, or `cancel()` to discard. Handle cancellation and permission denial. Do not send clips or transcripts to a logging service.
- In Vue, call `useMicrophone()` and `useTranscription({ model: 'Xenova/whisper-tiny' })` during setup. Start `mic.record()` on demand, use `mic.stop()` or `mic.cancel()` separately, and transcribe `mic.result.value` only after review. Call `mic.reset()` to discard the saved clip. Scope disposal stops capture.
- `formatTranscript` supports `txt`, `srt` and `vtt`. Check the timed segments and names before exporting. Use `txt` when no timed segments are available. Serve the pinned weights and ONNX files from trusted local directories for offline use.
