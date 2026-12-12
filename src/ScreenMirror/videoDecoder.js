// src/ScreenMirror/videoDecoder.js
// WebCodecs decoding: feed Annex-B without description and derive the codec string from SPS before the first frame.
import {splitAnnexBNalus} from "../utils/scrcpy/streamParser.js";

const NALU_SPS = 7;
const BACKLOG_FRAME_COUNT = 8;
const MAX_PENDING_FRAMES = 24;
const MAX_BACKLOG_AGE_MS = 180;
const KEY_FRAME_WAIT_MS = 1500;

export function createMirrorDecoder({canvas, onSize, onFirstFrame, onKeyFrameNeeded, bufferMs = 0, onFrameRate})
{
    const ctx = canvas.getContext("2d", { alpha : false });
    let decoder = null;
    let sps = null;
    let codecConfig = null;
    let lastTs = -1;
    let frameDrawn = false;
    const pendingFrames = [];
    const pictures = [];
    let clockOffset = null;
    let interactiveUntil = 0;
    let statsTimer = null;
    let received = 0;
    let drawn = 0;
    let drawRequest = null;
    let keyFrameRequest = null;

    const codecStringFromSps = (s) =>
        "avc1." + [ s[1], s[2], s[3] ].map((b) => b.toString(16).padStart(2, "0")).join("");

    const closeDecoder = () => {
        const previous = decoder;
        decoder = null;
        pendingFrames.length = 0;
        if (previous && previous.state !== "closed")
            previous.close();
    };

    const clearPendingDraw = () => {
        if (drawRequest !== null)
            cancelAnimationFrame(drawRequest);
        drawRequest = null;
        for (const frame of pictures)
            frame.close();
        pictures.length = 0;
        clockOffset = null;
    };

    const drawNextFrame = () => {
        drawRequest = null;
        const now = performance.now();
        // Use the phone's timeline to separate pictures delivered in one wireless burst.
        // Advance the deadline during direct manipulation without changing the playback clock.
        const advance = now < interactiveUntil ? Math.min(bufferMs, 8) : 0;
        const due = bufferMs ? Math.round((now + advance - clockOffset) * 1000) : Infinity;
        while (pictures.length > 1 && pictures[1].timestamp <= due)
            pictures.shift().close();
        if (pictures.length > 1 || pictures[0].timestamp > due)
            drawRequest = requestAnimationFrame(drawNextFrame);
        if (pictures[0].timestamp > due)
            return;
        const frame = pictures.shift();
        const { displayWidth : width, displayHeight : height } = frame;
        const resized = canvas.width !== width || canvas.height !== height;
        try {
            if (resized) {
                canvas.width = width;
                canvas.height = height;
            }
            ctx.drawImage(frame, 0, 0, width, height);
            drawn++;
        } finally {
            frame.close();
        }
        if (resized)
            onSize?.({ width, height });
        if (!frameDrawn) {
            frameDrawn = true;
            onFirstFrame?.();
        }
    };

    const cancelKeyFrameRequest = () => {
        if (keyFrameRequest !== null)
            clearTimeout(keyFrameRequest);
        keyFrameRequest = null;
    };

    const waitForKeyFrame = () => {
        if (!onKeyFrameNeeded || keyFrameRequest !== null)
            return;
        // Scrcpy restarts screen capture for RESET_VIDEO. Give the encoder time to send a regular IDR first.
        keyFrameRequest = setTimeout(() => {
            keyFrameRequest = null;
            onKeyFrameNeeded();
        }, KEY_FRAME_WAIT_MS);
    };

    const recoverDecoder = (error) => {
        console.error("[mirror] decode error", error);
        closeDecoder();
        waitForKeyFrame();
    };

    const openDecoder = () => {
        const current = new VideoDecoder({
            output : (frame) => {
                if (decoder !== current) {
                    frame.close();
                    return;
                }
                while (pendingFrames.length && pendingFrames[0].timestamp <= frame.timestamp)
                    pendingFrames.shift();
                if (bufferMs) {
                    const offset = performance.now() - frame.timestamp / 1000;
                    // Re-anchor after idle periods and bound the wait for early frames.
                    if (clockOffset === null || offset > clockOffset + 32)
                        clockOffset = offset + bufferMs;
                    else
                        clockOffset = Math.min(clockOffset, offset + bufferMs);
                }
                const limit = bufferMs ? 3 : 1;
                if (pictures.length >= limit)
                    pictures.shift().close();
                pictures.push(frame);
                drawRequest ??= requestAnimationFrame(drawNextFrame);
            },
            error : (error) => {
                if (decoder === current)
                    recoverDecoder(error);
            },
        });
        decoder = current;
        current.configure({ codec : codecStringFromSps(sps), optimizeForLatency : true });
    };

    return {
        notifyInput() {
            interactiveUntil = performance.now() + 120;
        },

        push(frame) {
            if (frame.config) {
                // scrcpy/MediaCodec sends SPS/PPS in separate config packets; some encoders such as
                // c2.qti.avc.encoder emit later IDRs with only NAL type 5 and do not repeat parameter sets.
                // WebCodecs uses Annex-B without description, so keyframes must also include
                // SPS/PPS; otherwise configure succeeds but no decoded frames become available.
                codecConfig = frame.data.slice();
                for (const nalu of splitAnnexBNalus(frame.data)) {
                    if ((nalu[0] & 0x1f) === NALU_SPS && nalu.length >= 4) {
                        sps = nalu;
                        // A new config can change the coded size or profile after rotation.
                        closeDecoder();
                        clearPendingDraw();
                        break;
                    }
                }
                return;
            }
            if (!sps)
                return;  // Drop frames until SPS is available for configuration.
            // WebCodecs can hand a chunk to the platform decoder before its picture is ready.
            const now = performance.now();
            if (onFrameRate && statsTimer === null) {
                let statsStart = now;
                statsTimer = setInterval(() => {
                    const end = performance.now();
                    const elapsed = end - statsStart;
                    onFrameRate(Math.round(received * 1000 / elapsed), Math.round(drawn * 1000 / elapsed));
                    statsStart = end;
                    received = drawn = 0;
                }, 1000);
            }
            received++;
            const pendingCount = Math.max(pendingFrames.length, decoder?.decodeQueueSize ?? 0);
            const lagging = pendingCount >= BACKLOG_FRAME_COUNT && pendingFrames.length > 0 &&
                            now - pendingFrames[0].receivedAt >= MAX_BACKLOG_AGE_MS;
            if (pendingCount >= MAX_PENDING_FRAMES || lagging)
                closeDecoder();
            // A discarded packet can break later delta frames. Restart only at a keyframe.
            if (!decoder && !frame.keyFrame) {
                waitForKeyFrame();
                return;
            }
            if (frame.keyFrame)
                cancelKeyFrameRequest();
            // WebCodecs requires monotonically increasing microsecond timestamps; scrcpy PTS uses the same units. Clamp
            // anomalies.
            const ts = frame.pts > lastTs ? frame.pts : lastTs + 1;
            lastTs = ts;
            let data = frame.data;
            if (frame.keyFrame && codecConfig) {
                data = new Uint8Array(codecConfig.length + frame.data.length);
                data.set(codecConfig);
                data.set(frame.data, codecConfig.length);
            }
            try {
                if (!decoder)
                    openDecoder();
                pendingFrames.push({ timestamp : ts, receivedAt : now });
                decoder.decode(new EncodedVideoChunk({
                    type : frame.keyFrame ? "key" : "delta",
                    timestamp : ts,
                    duration : 0,
                    data,
                }));
            } catch (error) {
                recoverDecoder(error);
            }
        },

        reset({ preserveFrame = false } = {}) {
            closeDecoder();
            clearPendingDraw();
            cancelKeyFrameRequest();
            sps = null;
            codecConfig = null;
            lastTs = -1;
            interactiveUntil = 0;
            clearInterval(statsTimer);
            statsTimer = null;
            received = drawn = 0;
            frameDrawn = false;
            if (!preserveFrame)
                ctx.clearRect(0, 0, canvas.width, canvas.height);
        },
    };
}
