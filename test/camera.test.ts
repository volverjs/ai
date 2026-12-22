import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, watch } from 'vue'
import { startCamera } from '../src'
import { useCamera } from '../src/vue'

const abort = { name: 'AbortError' }
const videoFixture = () => {
    const video = document.createElement('video')
    const play = vi.fn().mockResolvedValue(undefined)
    Object.defineProperties(video, {
        srcObject: { writable: true, value: null },
        play: { value: play },
        readyState: { value: 4, configurable: true },
        videoWidth: { value: 4000 },
        videoHeight: { value: 3000 },
    })
    const track = Object.assign(new EventTarget(), { readyState: 'live', stop: vi.fn() })
    const extra = { stop: vi.fn() }
    const stream = { getTracks: () => [track, extra], getVideoTracks: () => [track] }
    const request = vi.fn().mockResolvedValue(stream)
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: request } })
    const draw = vi.fn()
    const jpeg = new Blob(['image'], { type: 'image/jpeg' })
    const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback(jpeg))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: draw } as unknown as CanvasRenderingContext2D)
    const released = () => {
        expect(track.stop).toHaveBeenCalledOnce()
        expect(extra.stop).toHaveBeenCalledOnce()
        expect(video.srcObject).not.toBe(stream)
    }
    return { video, play, track, stream, request, draw, encode, jpeg, released }
}

afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

it('takes a single bounded photo, requests no audio and stops the stream before encoding', async () => {
    const { video, request, stream, draw, encode, jpeg, released } = videoFixture()
    const session = await startCamera(video)
    expect(request).toHaveBeenCalledExactlyOnceWith({ audio: false, video: expect.objectContaining({ facingMode: { ideal: 'environment' } }) })
    expect(video.srcObject).toBe(stream)
    encode.mockImplementationOnce((callback) => {
        released()
        callback(jpeg)
    })
    await expect(session.capture()).resolves.toBe(jpeg)
    expect(encode).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.95)
    const [, , , width, height] = draw.mock.calls[0]
    expect(width * height).toBeLessThanOrEqual(4000000)
    expect(width).toBeLessThanOrEqual(2560)
    expect(width / height).toBeCloseTo(4 / 3, 2)
    expect(session.signal.aborted).toBe(true)
    expect(video.srcObject).toBeNull()
    await expect(session.capture()).rejects.toMatchObject(abort)
    session.stop()
    released()
})

it.each(['stop', 'hide', 'pagehide', 'ended', 'timeout', 'abort'])('releases every track on %s and disallows further captures', async (action) => {
    vi.useFakeTimers()
    const { video, track, released, draw } = videoFixture()
    const controller = new AbortController()
    const session = await startCamera(video, { signal: controller.signal })
    if (action === 'hide') {
        vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
        document.dispatchEvent(new Event('visibilitychange'))
    }
    else if (action === 'pagehide') {
        window.dispatchEvent(new Event('pagehide'))
    }
    else if (action === 'ended') {
        track.dispatchEvent(new Event('ended'))
    }
    else if (action === 'timeout') {
        vi.advanceTimersByTime(120000)
    }
    else if (action === 'abort') {
        controller.abort()
    }
    else {
        session.stop()
    }
    await expect(session.capture()).rejects.toMatchObject(abort)
    expect(draw).not.toHaveBeenCalled()
    released()
})

it('prevents a second binding during a permission prompt and releases a late grant', async () => {
    const { video, stream, request, released, play } = videoFixture()
    const permission = Promise.withResolvers<typeof stream>()
    request.mockReturnValueOnce(permission.promise)
    const controller = new AbortController()
    const opening = startCamera(video, { signal: controller.signal })
    await expect(startCamera(video)).rejects.toMatchObject({ name: 'InvalidStateError' })
    controller.abort()
    await expect(opening).rejects.toMatchObject(abort)
    permission.resolve(stream)
    await Promise.resolve()
    expect(request).toHaveBeenCalledOnce()
    expect(play).not.toHaveBeenCalled()
    released()
})

it('stops a granted stream if the preview never starts playing', async () => {
    const { video, play, released } = videoFixture()
    const playing = Promise.withResolvers<void>()
    play.mockReturnValueOnce(playing.promise)
    const controller = new AbortController()
    const opening = startCamera(video, { signal: controller.signal })
    await vi.waitFor(() => expect(play).toHaveBeenCalledOnce())
    controller.abort()
    await expect(opening).rejects.toMatchObject(abort)
    released()
    playing.reject(new Error('late play failure'))
    await Promise.resolve()
})

it.each(['replacement', 'ended'])('rechecks the preview after playback starts: %s', async (scenario) => {
    const { video, play, track, released } = videoFixture()
    const replacement = {} as MediaStream
    play.mockImplementationOnce(async () => {
        if (scenario === 'replacement') {
            video.srcObject = replacement
        }
        else {
            track.readyState = 'ended'
        }
    })
    const opening = startCamera(video)
    try {
        await expect(opening).rejects.toMatchObject({ name: 'InvalidStateError' })
        expect(video.srcObject).toBe(scenario === 'replacement' ? replacement : null)
        released()
    }
    finally {
        (await opening.catch(() => undefined))?.stop()
    }
})

it('never encodes a stale frame if a track was stopped without an ended event', async () => {
    const { video, track, draw, released } = videoFixture()
    const camera = await startCamera(video)
    track.readyState = 'ended'
    await expect(camera.capture()).rejects.toMatchObject({ name: 'InvalidStateError' })
    expect(draw).not.toHaveBeenCalled()
    released()
})

it('does not capture or detach a replacement stream', async () => {
    const { video, released, draw } = videoFixture()
    const session = await startCamera(video)
    const replacement = {} as MediaStream
    video.srcObject = replacement
    await expect(session.capture()).rejects.toMatchObject({ name: 'InvalidStateError' })
    expect(draw).not.toHaveBeenCalled()
    expect(video.srcObject).toBe(replacement)
    released()
})

it('never captures or stops a foreign track swapped into the original stream', async () => {
    const { video, stream, draw, released } = videoFixture()
    const session = await startCamera(video)
    const foreign = Object.assign(new EventTarget(), { readyState: 'live', stop: vi.fn() })
    stream.getVideoTracks = () => [foreign]
    stream.getTracks = () => [foreign]
    await expect(session.capture()).rejects.toMatchObject({ name: 'InvalidStateError' })
    expect(draw).not.toHaveBeenCalled()
    expect(foreign.stop).not.toHaveBeenCalled()
    released()
})

it('releases the original hardware even after all tracks are removed from the stream', async () => {
    const { video, stream, released } = videoFixture()
    const session = await startCamera(video)
    stream.getVideoTracks = () => []
    stream.getTracks = () => []
    session.stop()
    released()
})

it('does not replace another video source when permission arrives', async () => {
    const { video, released } = videoFixture()
    const pending = startCamera(video)
    const other = {} as MediaStream
    video.srcObject = other
    await expect(pending).rejects.toMatchObject({ name: 'InvalidStateError' })
    expect(video.srcObject).toBe(other)
    released()
})

it('rejects a pre-abort, an unsupported browser and a denied request without retrying', async () => {
    const { video, request, play } = videoFixture()
    await expect(startCamera(video, { signal: AbortSignal.abort() })).rejects.toMatchObject(abort)
    expect(request).not.toHaveBeenCalled()
    request.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'))
    await expect(startCamera(video)).rejects.toMatchObject({ name: 'NotAllowedError' })
    expect(request).toHaveBeenCalledOnce()
    expect(play).not.toHaveBeenCalled()
    vi.stubGlobal('navigator', {})
    await expect(startCamera(video)).rejects.toMatchObject({ name: 'NotSupportedError' })
})

it.each(['play', 'no frame', 'draw', 'encode'])('stops the hardware on %s failure', async (failure) => {
    const { video, play, draw, encode, released } = videoFixture()
    if (failure === 'play') {
        play.mockRejectedValueOnce(new Error('play failed'))
        await expect(startCamera(video)).rejects.toThrow('play failed')
    }
    else {
        const session = await startCamera(video)
        if (failure === 'no frame') {
            Object.defineProperty(video, 'readyState', { value: 0 })
        }
        if (failure === 'draw') {
            draw.mockImplementationOnce(() => {
                throw new Error('draw failed')
            })
        }
        if (failure === 'encode') {
            encode.mockImplementationOnce(callback => callback(null))
        }
        await expect(session.capture()).rejects.toBeDefined()
    }
    released()
})

it('drops a late encoded photo on cancel and never encodes two shots from the same preview', async () => {
    const { video, encode, released, jpeg } = videoFixture()
    let deliver!: BlobCallback
    encode.mockImplementationOnce(callback => deliver = callback)
    const camera = await startCamera(video)
    const first = camera.capture()
    released()
    await expect(camera.capture()).rejects.toMatchObject({ name: 'InvalidStateError' })
    camera.stop()
    await expect(first).rejects.toMatchObject(abort)
    deliver(jpeg)
    expect(encode).toHaveBeenCalledOnce()
})

it('does not open on mount, and prevents access after Vue scope disposal', async () => {
    const { video, request, released } = videoFixture()
    const scope = effectScope()
    const camera = scope.run(useCamera)!
    expect(request).not.toHaveBeenCalled()
    await camera.start(video)
    expect(camera.isReady.value).toBe(true)
    scope.stop()
    expect(camera.isReady.value).toBe(false)
    await camera.start(video)
    expect(request).toHaveBeenCalledOnce()
    released()
})

it('does not leave the UI loading if a synchronous watcher cancels a camera retry', async () => {
    const { video, request } = videoFixture()
    const scope = effectScope()
    const camera = scope.run(useCamera)!
    try {
        request.mockRejectedValueOnce(new Error('denied'))
        await camera.start(video)
        scope.run(() => watch(camera.error, () => camera.stop(), { flush: 'sync' }))
        await camera.start(video)
        expect(request).toHaveBeenCalledOnce()
        expect(camera.isLoading.value).toBe(false)
    }
    finally {
        scope.stop()
    }
})

it('keeps Vue stop effective during a permission request and during encoding', async () => {
    const { video, request, stream, released } = videoFixture()
    const scope = effectScope()
    const camera = scope.run(useCamera)!
    const permission = Promise.withResolvers<typeof stream>()
    request.mockReturnValueOnce(permission.promise)
    const opening = camera.start(video)
    camera.stop()
    await opening
    permission.resolve(stream)
    await Promise.resolve()
    released()
    const next = videoFixture()
    await camera.start(next.video)
    const shot = camera.capture()
    scope.stop()
    expect(await shot).toBeUndefined()
    expect(camera.isReady.value).toBe(false)
    next.released()
})
