import { splitAnnexBNalus } from "../utils/scrcpy/streamParser.js";

const NALU_SPS = 7;

export function createMirrorDecoder({ canvas, onSize, onFirstFrame }) {
    const ctx = canvas.getContext("2d");
    let decoder = null;
    let sps = null;
    let codecConfig = null;
    let lastTs = -1;
    let frameDrawn = false;

    const codecStringFromSps = (s) =>
        "avc1." + [s[1], s[2], s[3]].map((b) => b.toString(16).padStart(2, "0")).join("");

    return {
        push(frame) {
            if (frame.config) {
                // Some encoders send SPS/PPS only in config packets. Prepend them to Annex-B keyframes.
                codecConfig = frame.data.slice();
                for (const nalu of splitAnnexBNalus(frame.data)) {
                    if ((nalu[0] & 0x1f) === NALU_SPS) sps = nalu;
                }
                return;
            }
            if (!sps) return;
            if (!decoder) {
                const nextDecoder = new VideoDecoder({
                    output: (videoFrame) => {
                        const { displayWidth: width, displayHeight: height } = videoFrame;
                        const resized = canvas.width !== width || canvas.height !== height;
                        try {
                            if (decoder !== nextDecoder) return;
                            if (resized) {
                                canvas.width = width;
                                canvas.height = height;
                            }
                            ctx.drawImage(videoFrame, 0, 0, width, height);
                        } finally {
                            videoFrame.close();
                        }
                        if (resized) onSize?.({ width, height });
                        if (!frameDrawn) {
                            frameDrawn = true;
                            onFirstFrame?.();
                        }
                    },
                    error: (e) => console.error("[mirror] decode error", e),
                });
                decoder = nextDecoder;
                decoder.configure({ codec: codecStringFromSps(sps), optimizeForLatency: true });
            }
            // WebCodecs requires monotonically increasing timestamps in microseconds.
            const ts = frame.pts > lastTs ? frame.pts : lastTs + 1;
            lastTs = ts;
            let data = frame.data;
            if (frame.keyFrame && codecConfig) {
                data = new Uint8Array(codecConfig.length + frame.data.length);
                data.set(codecConfig);
                data.set(frame.data, codecConfig.length);
            }
            decoder.decode(new EncodedVideoChunk({
                type: frame.keyFrame ? "key" : "delta",
                timestamp: ts,
                duration: 0,
                data,
            }));
        },

        reset({ preserveFrame = false } = {}) {
            if (decoder && decoder.state !== "closed") decoder.close();
            decoder = null;
            sps = null;
            codecConfig = null;
            lastTs = -1;
            frameDrawn = false;
            if (!preserveFrame) ctx.clearRect(0, 0, canvas.width, canvas.height);
        },
    };
}
