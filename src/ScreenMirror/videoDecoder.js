// src/ScreenMirror/videoDecoder.js
// WebCodecs 解码：Annex-B 直喂（不配 description），首帧前从 SPS 推导 codec string。
import { splitAnnexBNalus } from "../utils/scrcpy/streamParser.js";

const NALU_SPS = 7;

export function createMirrorDecoder({ canvas, onSize }) {
    const ctx = canvas.getContext("2d");
    let decoder = null;
    let sps = null;
    let codecConfig = null;
    let lastTs = -1;

    const codecStringFromSps = (s) =>
        "avc1." + [s[1], s[2], s[3]].map((b) => b.toString(16).padStart(2, "0")).join("");

    return {
        push(frame) {
            if (frame.config) {
                // scrcpy/MediaCodec 将 SPS/PPS 放在独立 config 包中；部分编码器（例如
                // c2.qti.avc.encoder）的后续 IDR 只有 NAL 5，不会重复参数集。
                // WebCodecs 未配置 description 时按 Annex-B 解码，因此关键帧前也必须带上
                // SPS/PPS，否则 configure 虽成功但始终没有可输出的画面。
                codecConfig = frame.data.slice();
                for (const nalu of splitAnnexBNalus(frame.data)) {
                    if ((nalu[0] & 0x1f) === NALU_SPS) sps = nalu;
                }
                return;
            }
            if (!sps) return; // 没有 SPS 前无法 configure，丢弃
            if (!decoder) {
                decoder = new VideoDecoder({
                    output: (videoFrame) => {
                        if (canvas.width !== videoFrame.displayWidth || canvas.height !== videoFrame.displayHeight) {
                            canvas.width = videoFrame.displayWidth;
                            canvas.height = videoFrame.displayHeight;
                            onSize?.({ width: videoFrame.displayWidth, height: videoFrame.displayHeight });
                        }
                        ctx.drawImage(videoFrame, 0, 0, canvas.width, canvas.height);
                        videoFrame.close();
                    },
                    error: (e) => console.error("[mirror] decode error", e),
                });
                decoder.configure({ codec: codecStringFromSps(sps), optimizeForLatency: true });
            }
            // WebCodecs 要求 timestamp 单调递增（µs）；scrcpy pts 即 µs，异常时 clamp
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

        reset() {
            try { decoder?.close(); } catch (e) { /* ignore */ }
            decoder = null;
            sps = null;
            codecConfig = null;
            lastTs = -1;
            ctx.clearRect(0, 0, canvas.width, canvas.height);
        },
    };
}
