// src/utils/scrcpy/streamParser.js
// scrcpy v4.1 视频通道增量解析：dummy(1B) → deviceName(64B) → codecId(4B) → [sessionMeta(12B) | frame(12B+size)]*
export function createVideoStreamParser({ onDeviceName, onCodecId, onSessionMeta, onFrame, onError }) {
    // Only incomplete fields retain chunk views. Complete fields are read directly;
    // a field spanning chunks is copied once, after all of its bytes have arrived.
    let parts = [];
    let buffered = 0;
    // 状态：0=dummy, 1=deviceName, 2=codecId, 3=header/sessionMeta, 4=frame payload
    let state = 0;
    let need = 1;
    let header = null; // {pts, keyFrame, config}

    function consume(data) {
        if (state === 0) {
            state = 1; need = 64;
        } else if (state === 1) {
            let end = 64;
            while (end > 0 && data[end - 1] === 0) end--;
            onDeviceName?.(new TextDecoder().decode(data.subarray(0, end)));
            state = 2; need = 4;
        } else if (state === 2) {
            const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
            onCodecId?.(dv.getInt32(0));
            state = 3; need = 12;
        } else if (state === 3) {
            const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
            const hi = dv.getUint32(0);
            const lo = dv.getUint32(4);
            if (hi & 0x80000000) {
                // session meta：12B = flags(4) + width(4) + height(4)
                onSessionMeta?.({ width: dv.getInt32(4), height: dv.getInt32(8), clientResize: (hi & 1) === 1 });
                // 仍是 header 循环
            } else {
                const config = (hi & 0x40000000) !== 0;
                const keyFrame = !config && (hi & 0x20000000) !== 0;
                const pts = (hi & 0x1fffffff) * 4294967296 + lo;
                const size = dv.getInt32(8);
                if (size < 0) {
                    // A negative payload length cannot advance the parser. Stop processing this stream.
                    state = -1;
                    const error = new RangeError("Invalid scrcpy video packet size");
                    if (onError) onError(error);
                    else throw error;
                    return;
                }
                header = { pts, keyFrame, config };
                state = 4; need = size;
            }
        } else if (state === 4) {
            onFrame?.({ ...header, data });
            header = null;
            state = 3; need = 12;
        }
    }

    return {
        // The preload supplies fresh Uint8Arrays; input chunks must remain immutable.
        push(bytes) {
            let offset = 0;
            while (state >= 0 && (offset < bytes.length || need === 0)) {
                const count = Math.min(need - buffered, bytes.length - offset);
                const part = bytes.subarray(offset, offset + count);
                offset += count;
                if (!buffered && count === need) {
                    // Avoid retaining a larger chunk for a long-lived codec config.
                    consume(state === 4 && header.config ? part.slice() : part);
                    continue;
                }
                if (count)
                    parts.push(part);
                buffered += count;
                if (buffered < need)
                    break;
                const data = new Uint8Array(need);
                let written = 0;
                for (const fragment of parts) {
                    data.set(fragment, written);
                    written += fragment.length;
                }
                parts = [];
                buffered = 0;
                consume(data);
            }
        },
    };
}

export function splitAnnexBNalus(bytes) {
    const nalus = [];
    let starts = [];
    for (let i = 0; i + 2 < bytes.length; i++) {
        if (bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 1) {
            starts.push({ pos: i, scLen: 3 });
            i += 2;
        }
    }
    // 4 字节起始码（00 00 00 01）包含 3 字节前缀，去重保留最长匹配
    starts = starts
        .map((s) => (s.pos > 0 && bytes[s.pos - 1] === 0 ? { pos: s.pos - 1, scLen: 4 } : s))
        .filter((s, i, arr) => i === 0 || s.pos !== arr[i - 1].pos);
    for (let i = 0; i < starts.length; i++) {
        const start = starts[i].pos + starts[i].scLen;
        const end = i + 1 < starts.length ? starts[i + 1].pos : bytes.length;
        if (end > start) nalus.push(bytes.subarray(start, end));
    }
    return nalus;
}
