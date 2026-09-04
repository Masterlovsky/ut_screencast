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
    let done = false;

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
            ensureMuxer();
            if (basePts === null) basePts = frame.pts;
            // AVCC：非 SPS/PPS 的 NALU 全部加 4 字节长度前缀
            const media = nalus.filter((n) => nalType(n) !== NALU_SPS && nalType(n) !== NALU_PPS);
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
            const chunk = createChunk({
                type: frame.keyFrame ? "key" : "delta",
                timestamp: Math.max(0, Math.round(frame.pts - basePts)),
                data: avcc,
            });
            // mp4-muxer 5.x 的 addVideoChunk 要求浏览器全局 EncodedVideoChunk（instanceof 校验），
            // Node/Deno 中不可用，故用其文档指定的 addVideoChunkRaw（sample 间时长由相邻时间戳推得）。
            // decoderConfig（avcC）仅在拿到 SPS/PPS 后附带；首个媒体帧缺失 config 时不在此处报错，
            // 由 finalize() 统一校验。
            muxer.addVideoChunkRaw(avcc, chunk.type, chunk.timestamp, 0,
                sps && pps ? { decoderConfig: { description: buildAvcC() } } : undefined);
        },

        finalize() {
            if (done) throw new Error("recorder already finalized");
            if (!sps || !pps) throw new Error("录制缺少 SPS/PPS，无法封装 MP4");
            if (!muxer) throw new Error("录制没有任何画面帧，无法封装 MP4"); // 静态画面只来 config 不来媒体帧
            done = true;
            muxer.finalize();
            return new Uint8Array(muxer.__target.buffer);
        },
    };
}
