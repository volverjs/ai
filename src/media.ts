export const waitForMedia = <T>(pending: Promise<T>, signal: AbortSignal) => new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    if (signal.aborted) {
        abort()
    }
    else {
        signal.addEventListener('abort', abort, { once: true })
    }
    void pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
})

// Only blobs returned by our recorder may be trimmed to compensate for a late stop timer.
export const recordingLimits = new WeakMap<Blob, number>()

export const releaseTracks = (source: MediaStream | MediaStreamTrack[]) => {
    const tracks = Array.isArray(source) ? source : source.getTracks()
    for (const track of tracks) {
        track.stop()
    }
}
