// 录制封装：Annex-B 帧 → AVCC（4 字节长度前缀）→ mp4-muxer。
import { Muxer, ArrayBufferTarget } from "mp4-muxer";
import { splitAnnexBNalus } from "./streamParser.js";

const NALU_SPS = 7;
const NALU_PPS = 8;
const nalType = (nalu) => nalu[0] & 0x1f;

const defaultCreateChunk = ({ type, timestamp, data }) =>
    new EncodedVideoChunk({ type, timestamp, data });

export function createMp4Recorder({ width, height, createChunk = defaultCreateChunk }) {
    let sps = null;
    let pps = null;
    let muxer = null;
    let basePts = null;
    let pendingSample = null;
    let lastDuration = null;
    let done = false;

    // scrcpy 的 PTS 是微秒。最后一帧没有下一帧可供推导时长，因此沿用最近一帧
    // 的间隔；只有单帧录像才回落到约 30fps，避免生成 duration=0 的无效轨道。
    const FALLBACK_FRAME_DURATION = 33333;

    const buildAvcC = () => {
        if (!sps || !pps) throw new Error("录制缺少 SPS/PPS，无法封装 MP4");
        const buf = new Uint8Array(11 + sps.length + pps.length);
        buf[0] = 1;
        buf[1] = sps[1]; // profile_idc
        buf[2] = sps[2]; // constraint flags
        buf[3] = sps[3]; // level_idc
        buf[4] = 0xff;   // 11111 + reserved(11)
        buf[5] = 0xe1;   // reserved + numOfSPS=1
        buf[6] = (sps.length >> 8) & 0xff;
        buf[7] = sps.length & 0xff;
        buf.set(sps, 8);
        const ppsOff = 8 + sps.length;
        buf[ppsOff] = 1;
        buf[ppsOff + 1] = (pps.length >> 8) & 0xff;
        buf[ppsOff + 2] = pps.length & 0xff;
        buf.set(pps, ppsOff + 3);
        return buf;
    };

    const ensureMuxer = () => {
        if (muxer) return;
        const target = new ArrayBufferTarget();
        muxer = new Muxer({
            target,
            video: { codec: "avc", width, height },
            fastStart: "in-memory",
        });
        muxer.__target = target;
    };

    const writePendingSample = (duration) => {
        if (!pendingSample) return;
        const safeDuration = Math.max(1, Math.round(duration));
        const { avcc, type, timestamp, decoderConfig } = pendingSample;
        const chunk = createChunk({ type, timestamp, duration: safeDuration, data: avcc });
        muxer.addVideoChunkRaw(avcc, chunk.type, chunk.timestamp, safeDuration,
            decoderConfig ? { decoderConfig } : undefined);
        lastDuration = safeDuration;
        pendingSample = null;
    };

    return {
        addFrame(frame) {
            if (done) throw new Error("recorder already finalized");
            const nalus = splitAnnexBNalus(frame.data);
            if (frame.config) {
                for (const nalu of nalus) {
                    if (nalType(nalu) === NALU_SPS) sps = nalu;
                    if (nalType(nalu) === NALU_PPS) pps = nalu;
                }
                return;
            }
            // 中途开始录制时通常先收到 delta 帧。MP4 若从不可独立解码的帧开始，
            // Windows 等播放器可能直接判定文件损坏，所以等首个 IDR 再建立时间轴。
            if (basePts === null && !frame.keyFrame) return;
            // AVCC：非 SPS/PPS 的 NALU 全部加 4 字节长度前缀
            const media = nalus.filter((n) => nalType(n) !== NALU_SPS && nalType(n) !== NALU_PPS);
            if (media.length === 0) return;
            ensureMuxer();
            if (basePts === null) basePts = frame.pts;
            let total = 0;
            for (const n of media) total += 4 + n.length;
            const avcc = new Uint8Array(total);
            let off = 0;
            for (const n of media) {
                avcc[off] = (n.length >> 24) & 0xff;
                avcc[off + 1] = (n.length >> 16) & 0xff;
                avcc[off + 2] = (n.length >> 8) & 0xff;
                avcc[off + 3] = n.length & 0xff;
                avcc.set(n, off + 4);
                off += 4 + n.length;
            }
            const rawTimestamp = Math.max(0, Math.round(frame.pts - basePts));
            // 某些编码器会给相邻帧相同 PTS；MP4 的 decode timeline 不能出现零间隔。
            const timestamp = pendingSample
                ? Math.max(pendingSample.timestamp + 1, rawTimestamp)
                : rawTimestamp;
            if (pendingSample) {
                // mp4-muxer 会从下一帧修正前一帧的 sample delta，但无法推导末帧。
                // 显式提供每帧时长可使 mdhd/mvhd 与 stts 一致，播放器才不会报错。
                writePendingSample(timestamp - pendingSample.timestamp);
            }
            pendingSample = {
                type: frame.keyFrame ? "key" : "delta",
                timestamp,
                avcc,
                // decoderConfig（avcC）挂在首个实际写入的样本上。配置缺失仍由
                // finalize() 给出统一、可读的错误。
                decoderConfig: sps && pps ? { description: buildAvcC() } : null,
            };
        },

        finalize() {
            if (done) throw new Error("recorder already finalized");
            if (!sps || !pps) throw new Error("录制缺少 SPS/PPS，无法封装 MP4");
            if (!muxer || !pendingSample) throw new Error("录制没有可用的关键帧，无法封装 MP4");
            done = true;
            writePendingSample(lastDuration || FALLBACK_FRAME_DURATION);
            muxer.finalize();
            return new Uint8Array(muxer.__target.buffer);
        },
    };
}
