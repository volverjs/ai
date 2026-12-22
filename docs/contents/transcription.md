---
index: 4
section: Get Started
title: Audio transcription
description: 'Transcribe a local audio file or microphone recording and export timed subtitles.'
---

### Transcribe a clip

[Whisper Tiny](https://huggingface.co/Xenova/whisper-tiny) is multilingual. The first call to `init()` or a valid `transcribe()` loads about 44 MB of model files plus WebAssembly. Constructing a transcriber, choosing a file or recording audio does not load the model. Ask the user before the first download. The library does not use a remote speech service, persist audio or install a service worker.

```typescript
import { formatTranscript, Transcription } from '@volverjs/ai'

const speech = new Transcription({ model: 'Xenova/whisper-tiny' })

async function onTranscribe(file: File, signal?: AbortSignal) {
    const { output } = await speech.transcribe(file, {
        language: 'it-IT',
        signal
    })
    return {
        text: output.text,
        duration: output.duration,
        segments: output.segments,
        srt: formatTranscript(output, 'srt'),
        vtt: formatTranscript(output, 'vtt')
    }
}
```

Pass a non-empty `File` or `Blob` in a format the browser can decode, or a mono `Float32Array` of normalized PCM samples at 16,000 Hz. URLs are not accepted. The byte limit is 25 MiB before decoding and the duration limit is five minutes after decoding. Decoding uses Web Audio, resamples to 16 kHz and averages the channels. The browser may allocate memory for the entire decoded file before checking duration. A PCM input is copied, never detached.

Choose a spoken language from `transcriptionLanguages`. A regional tag such as `it-IT` uses the primary language. Whisper accepts Norwegian Bokmål (`nb-NO`) as `no` and keeps Nynorsk (`nn-NO`) separate as `nn`. The pinned Transformers.js version would assume English for an unspecified language, so the library requires a selection. Text language detection is not audio language detection. Whisper transcribes in the original language, not in English translation mode.

### Recording and cancellation

`startMicrophone` requires a secure context, `getUserMedia`, `MediaRecorder` and explicit permission. Call it from a recording button. `stop()` finishes the recording and releases the tracks. `cancel()` discards the clip and rejects `result`. Pass a signal to cancel even while the permission prompt is open. An outstanding browser prompt may remain visible, but any stream it returns after cancellation is stopped immediately.

```typescript
import { startMicrophone } from '@volverjs/ai'

async function onRecord(signal: AbortSignal, stopButton: HTMLButtonElement) {
    const recording = await startMicrophone({ signal, maxSeconds: 120 })
    stopButton.addEventListener('click', recording.stop)
    try {
        return await recording.result
    }
    finally {
        stopButton.removeEventListener('click', recording.stop)
    }
}
```

The recorder requests a stop after 120 seconds by default. Choose a positive limit up to 300 seconds. A delayed browser timer or codec padding can leave extra audio in the encoded blob. When you pass the original recording blob to `transcribe` in the same session, only samples up to the requested limit are transcribed. This does not trim the file itself. Imported files, copies and raw PCM still have a strict 300-second limit. Review the recording before transcribing it. If the browser cannot decode its recording format, try a WAV file instead.

Aborting a transcription stops waiting immediately and suppresses stale results. The worker periodically yields between decoder steps to receive cancellation messages. Web Audio decoding or an ONNX operation already in progress may still finish. A shared initialization continues for other callers. Call `speech.terminate()` when finished with a standalone instance to release the worker.

### Vue

```typescript
import { useMicrophone, useTranscription } from '@volverjs/ai/vue'

const mic = useMicrophone()
const speech = useTranscription({ model: 'Xenova/whisper-tiny', global: true })

function onRecord() {
    return mic.record(120)
}

function onStop() {
    mic.stop()
}

async function onTranscribe() {
    if (mic.result.value) {
        return speech.transcribe(mic.result.value, { language: 'it' })
    }
}
```

`mic.isLoading` includes permission and finalization. `mic.isRecording` indicates an active recorder. `mic.stop()` finishes an active recording or cancels a pending permission request. `mic.cancel()` discards a pending recording. `mic.reset()` also clears the last clip. Leaving the scope stops capture. `speech.result` contains the latest transcript; `speech.error`, `speech.isLoading` and `speech.progress` track the operation and model download. `speech.cancel()` cancels the caller's job. With `global: true`, matching scopes share a model worker but have separate result refs and microphone sessions. The composable does not expose the worker or a termination method. The last scope releases the worker. Use sharing only within a trusted application; Vue scopes are not a security boundary.

### Export and self-hosting

`formatTranscript(output, 'txt')` returns plain text. `'srt'` and `'vtt'` serialize segment timings in seconds to millisecond timestamps. WebVTT escapes cue markup as entities. SRT keeps ampersands literal and uses a zero-width space after `<` and inside timing arrows in the cue text to prevent formatting or timing interpretation. Use TXT for an exact copy of the transcript text. Check the target player, audio and boundaries before sharing: the model may omit speech, repeat phrases or invent words on noisy input. Timings are approximate, not word alignment. Use the plain text if there are no timed segments.

For an offline deployment set both `modelBaseUrl` and `wasmBaseUrl` to trusted HTTP(S) directories. Under the model root mirror `Xenova/whisper-tiny/resolve/5332fcc35e32a33b86612b9a57a89be7906102b1/` with `config.json`, `generation_config.json`, `preprocessor_config.json`, `tokenizer.json`, `tokenizer_config.json`, `special_tokens_map.json`, `onnx/encoder_model_quantized.onnx` and `onnx/decoder_model_merged_quantized.onnx`. Serve the matching ONNX Runtime Web `.mjs` and `.wasm` files from the runtime root. Never accept executable runtime URLs from user input.
