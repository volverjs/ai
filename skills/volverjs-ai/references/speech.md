# Speech and subtitles

## Node.js (0.5.0 and later)

Import `Transcription` and `formatTranscript` from `@volverjs/ai/node`. Use `new Transcription({ model: 'Xenova/whisper-tiny', modelPath: './models' })` with `@huggingface/transformers@4.3.2` and a trusted local mirror of the pinned q8 revision. `transcribe(input, { language, signal })` accepts normalized mono Float32 PCM at 16 kHz or RIFF/WAV bytes (PCM16 or float32, mono or stereo, 8 to 48 kHz). Both 25 MiB and 300 seconds apply. Convert compressed formats first. Reject client paths, bound uploads and do not log input or transcripts. Review timing and transcription, especially `incomplete` or `repetitionDetected` results and cues with `estimatedEnd: true`. On long recordings, the Node runtime can split at digital silence. Frequent gaps can increase inference time. Size `timeoutMs` for the whole clip and check speaker transitions. Reuse instances and await `terminate()` at shutdown.

## Browser and Vue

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
