<script setup lang="ts">
import type { TranscriptFormat } from '~/index'
import { VvButton, VvSelect } from '@volverjs/ui-vue/components'
import { computed, onMounted, onScopeDispose, ref, shallowRef, watch } from 'vue'
import PjFooter from '@/components/PjFooter.vue'
import PjHeader from '@/components/PjHeader.vue'
import PjProgress from '@/components/PjProgress.vue'
import { formatTranscript, MAX_AUDIO_BYTES, transcriptionLanguages } from '~/index'
import { useMicrophone, useTranscription } from '~/vue'

const display = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' })
const names = new Map([['ba', 'Bashkir'], ['bo', 'Tibetan']])
const languages = transcriptionLanguages.map(value => ({ value, label: display.of(value) ?? names.get(value) ?? value }))
languages.sort((a, b) => a.label.localeCompare(b.label, 'en'))
const preferred = navigator.language.split('-')[0]
const language = ref(transcriptionLanguages.includes(preferred) ? preferred : 'en')
const fileInput = ref<HTMLInputElement>()
const audio = shallowRef<Blob>()
const audioName = computed(() => audio.value instanceof File ? audio.value.name : 'Microphone recording')
const fileError = ref('')
const player = ref<HTMLAudioElement>()
const audioUrl = ref('')
const formats: TranscriptFormat[] = ['txt', 'srt', 'vtt']
const mic = useMicrophone()
const canRecord = !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'
const { transcribe, result, reset, cancel, isReady, isLoading, progress, error } = useTranscription({ model: 'Xenova/whisper-tiny' })
const busy = computed(() => isLoading.value || mic.isLoading.value)
const failure = computed(() => fileError.value || mic.error.value?.message || error.value?.message)

watch(audio, (value, _, onCleanup) => {
    const url = value ? URL.createObjectURL(value) : ''
    audioUrl.value = url
    if (url) {
        onCleanup(() => URL.revokeObjectURL(url))
    }
}, { flush: 'sync' })
watch([audio, language], () => void reset(), { flush: 'sync' })
const clear = () => {
    player.value?.pause()
    fileError.value = ''
    audio.value = undefined
    void mic.reset()
    void reset()
}
const selectFile = () => {
    const input = fileInput.value
    const selected = input?.files?.[0]
    if (!input || !selected || busy.value) {
        return
    }
    input.value = ''
    if (selected.size > MAX_AUDIO_BYTES || !selected.size) {
        fileError.value = 'Choose a non-empty audio file up to 25 MiB.'
        return
    }
    clear()
    audio.value = selected
}
const record = async () => {
    player.value?.pause()
    fileError.value = ''
    const clip = await mic.record()
    if (clip && mic.result.value === clip) {
        audio.value = clip
    }
}
const run = () => {
    if (audio.value && !busy.value) {
        fileError.value = ''
        void mic.reset()
        void transcribe(audio.value, { language: language.value })
    }
}
const seek = (start: number) => {
    if (player.value) {
        player.value.currentTime = start
    }
}
const time = (seconds: number) => new Date(Math.round(seconds * 1000)).toISOString().slice(14, 22)
const download = (format: TranscriptFormat) => {
    if (!result.value) {
        return
    }
    const text = formatTranscript(result.value, format)
    const type = format === 'vtt' ? 'text/vtt' : 'text/plain'
    const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }))
    const link = document.createElement('a')
    link.href = url
    link.download = `transcript.${format}`
    try {
        link.click()
    }
    finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
}
onMounted(() => window.addEventListener('pagehide', clear))
onScopeDispose(() => window.removeEventListener('pagehide', clear))
</script>

<template>
    <div class="transcription-demo w-full max-w-screen-md mx-auto p-md">
        <PjHeader section="Examples" title="Audio transcription" description="Turn speech into text and timed subtitles on your device." />
        <div class="flex flex-col gap-md">
            <section aria-labelledby="audio-heading" class="flex flex-col gap-sm">
                <h2 id="audio-heading" class="text-18 font-semibold">
                    Audio source
                </h2>
                <p class="text-14 text-word-2">
                    Choose a browser-supported audio file (up to 25 MiB and 5 minutes) or record up to 2 minutes. Audio stays in this tab.
                </p>
                <div class="flex flex-wrap gap-sm items-center">
                    <label class="none" for="audio-file">Local audio file</label>
                    <input id="audio-file" ref="fileInput" class="none" type="file" accept="audio/*" @change="selectFile">
                    <template v-if="mic.isLoading.value">
                        <output>{{ mic.isRecording.value ? 'Recording…' : 'Waiting for microphone access…' }}</output>
                        <VvButton v-if="mic.isRecording.value" label="Stop recording" @click="mic.stop" />
                        <VvButton modifiers="secondary" label="Discard" @click="mic.cancel" />
                    </template>
                    <template v-else>
                        <VvButton label="Open audio" icon="upload" modifiers="secondary" :disabled="busy" @click="fileInput?.click()" />
                        <VvButton v-if="canRecord" label="Record audio" modifiers="secondary" :disabled="busy" @click="record" />
                    </template>
                </div>
                <p v-if="!canRecord" class="text-14 text-word-2">
                    Recording requires a secure context and a browser with MediaRecorder support.
                </p>
                <template v-if="audioUrl && !mic.isLoading.value">
                    <div class="flex items-center justify-between gap-sm">
                        <span class="text-14">{{ audioName }}</span>
                        <VvButton label="Clear" icon="close" modifiers="action-quiet" :disabled="busy" @click="clear" />
                    </div>
                    <audio ref="player" controls :src="audioUrl" aria-label="Audio preview" class="w-full" />
                </template>
            </section>
            <VvSelect v-model="language" name="spoken-language" label="Spoken language" class="mb-0" :options="languages" :disabled="busy" />
            <p v-if="!isReady" class="text-14 text-word-2">
                Transcribe loads multilingual Whisper Tiny (about 44 MB plus WebAssembly on first use). Check the language before starting.
            </p>
            <div class="flex flex-wrap gap-sm items-center">
                <template v-if="isLoading">
                    <VvButton label="Cancel transcription" modifiers="secondary" @click="cancel" />
                    <output>{{ isReady ? 'Transcribing…' : 'Preparing audio and model…' }}</output>
                </template>
                <VvButton v-else label="Transcribe" :disabled="!audio || busy" @click="run" />
            </div>
            <PjProgress v-if="isLoading && !isReady" :progress />
            <p v-if="failure" role="alert" class="text-danger-readable">
                {{ failure }}
            </p>
            <section v-if="result" class="flex flex-col gap-md" aria-labelledby="transcript-heading">
                <div class="flex flex-wrap gap-sm justify-between items-center">
                    <h2 id="transcript-heading" class="text-18 font-semibold">
                        Transcript
                    </h2>
                    <div class="flex flex-wrap gap-sm">
                        <VvButton
                            v-for="format in formats" :key="format" :label="format.toUpperCase()" icon="download" modifiers="secondary"
                            :disabled="format === 'txt' ? !result.text : !result.segments.length" @click="download(format)"
                        />
                    </div>
                </div>
                <p>{{ result.text || 'No speech recognized.' }}</p>
                <details v-if="result.segments.length">
                    <summary class="font-semibold">
                        Timed segments ({{ result.segments.length }})
                    </summary>
                    <p class="text-14 text-word-2 my-sm">
                        Select a time to seek in the audio. Check the words and timing before exporting.
                    </p>
                    <ol>
                        <li v-for="segment in result.segments" :key="segment.start" class="flex flex-wrap items-center gap-sm border-t border-solid border-surface-3 py-sm">
                            <VvButton class="font-mono" modifiers="action" :label="time(segment.start)" @click="seek(segment.start)" />
                            <span class="flex-1">{{ segment.text }}</span>
                        </li>
                    </ol>
                </details>
            </section>
        </div>
        <PjFooter class="mt-xl" />
    </div>
</template>

<style scoped>
.transcription-demo {
    --vv-button-element-label-white-space: normal;

    overflow-wrap: anywhere;
}
</style>
