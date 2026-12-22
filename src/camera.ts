import { scanSize } from './documentGeometry'
import { releaseTracks, waitForMedia } from './media'

export type CameraOptions = {
    facingMode?: 'environment' | 'user'
    signal?: AbortSignal
}

export type CameraSession = {
    signal: AbortSignal
    capture: () => Promise<Blob>
    stop: () => void
}

const previews = new WeakSet<HTMLVideoElement>()

type CameraInput = { stream: MediaStream, tracks: MediaStreamTrack[], videoTracks: MediaStreamTrack[] }

const checkPreview = (video: HTMLVideoElement, input?: CameraInput) => {
    const tracks = input?.stream.getVideoTracks()
    // Calling track.stop() directly changes readyState without dispatching an ended event.
    if (!input || !tracks?.length || video.srcObject !== input.stream || tracks.length !== input.videoTracks.length
        || tracks.some(track => !input.videoTracks.includes(track) || track.readyState !== 'live')) {
        throw new DOMException('The camera preview changed or ended', 'InvalidStateError')
    }
}

const frame = (video: HTMLVideoElement) => {
    const { videoWidth: width, videoHeight: height } = video
    if (!width || !height || video.readyState < 2) {
        throw new DOMException('No camera frame is available', 'InvalidStateError')
    }
    const size = scanSize(width, height)
    const canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    const context = canvas.getContext('2d')
    if (!context) {
        throw new Error('Cannot create a camera canvas')
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height)
    return canvas
}

export const startCamera = async (video: HTMLVideoElement, { facingMode = 'environment', signal: caller }: CameraOptions = {}): Promise<CameraSession> => {
    caller?.throwIfAborted()
    if (!globalThis.navigator?.mediaDevices?.getUserMedia || typeof document === 'undefined') {
        throw new DOMException('Camera access requires a secure context', 'NotSupportedError')
    }
    if (document.hidden || previews.has(video) || video.srcObject || video.src) {
        throw new DOMException('Use an unbound video in a visible page', 'InvalidStateError')
    }
    const lifetime = new AbortController()
    const signal = caller ? AbortSignal.any([lifetime.signal, caller]) : lifetime.signal
    let input: CameraInput | undefined
    let capturing = false
    const stop = () => lifetime.abort()
    const hide = () => {
        if (document.hidden) {
            stop()
        }
    }
    const release = () => {
        if (!input) {
            return
        }
        const { stream, tracks, videoTracks } = input
        input = undefined
        for (const track of videoTracks) {
            track.removeEventListener('ended', stop)
        }
        releaseTracks(tracks)
        if (video.srcObject === stream) {
            video.srcObject = null
        }
    }
    previews.add(video)
    const timer = setTimeout(stop, 120000)
    signal.addEventListener('abort', () => {
        clearTimeout(timer)
        document.removeEventListener('visibilitychange', hide)
        window.removeEventListener('pagehide', stop)
        previews.delete(video)
        release()
    }, { once: true })
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', stop)

    const capture = async () => {
        signal.throwIfAborted()
        if (capturing) {
            throw new DOMException('A capture is already in progress', 'InvalidStateError')
        }
        capturing = true
        let canvas: HTMLCanvasElement | undefined
        try {
            checkPreview(video, input)
            canvas = frame(video)
            // Stop the hardware before waiting for the asynchronous JPEG encoder.
            release()
            const pending = new Promise<Blob | null>(resolve => canvas!.toBlob(resolve, 'image/jpeg', 0.95))
            const blob = await waitForMedia(pending, signal)
            signal.throwIfAborted()
            if (!blob?.size) {
                throw new Error('The camera produced no image')
            }
            return blob
        }
        finally {
            stop()
            if (canvas) {
                canvas.width = 0
            }
        }
    }

    try {
        const pending = navigator.mediaDevices.getUserMedia({
            audio: false,
            video: { facingMode: { ideal: facingMode }, width: { ideal: 2560 }, height: { ideal: 1920 } },
        }).then((granted) => {
            // The browser may grant a pending permission after the page has closed.
            if (signal.aborted) {
                releaseTracks(granted)
                throw signal.reason
            }
            // The bound MediaStream is mutable, but the session owns only the original tracks.
            input = { stream: granted, tracks: granted.getTracks(), videoTracks: granted.getVideoTracks() }
            return input
        })
        const granted = await waitForMedia(pending, signal)
        signal.throwIfAborted()
        const tracks = granted.videoTracks
        if (!tracks.length || tracks.some(track => track.readyState !== 'live') || video.srcObject || video.src) {
            throw new DOMException('Cannot start the camera preview', 'InvalidStateError')
        }
        for (const track of tracks) {
            track.addEventListener('ended', stop)
        }
        video.srcObject = granted.stream
        await waitForMedia(video.play(), signal)
        signal.throwIfAborted()
        checkPreview(video, granted)
        return { capture, stop, signal }
    }
    catch (error) {
        stop()
        throw error
    }
}
