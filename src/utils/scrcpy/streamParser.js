// src/utils/scrcpy/streamParser.js
// scrcpy v4.1 视频通道增量解析：dummy(1B) → deviceName(64B) → codecId(4B) → [sessionMeta(12B) | frame(12B+size)]*
export function createVideoStreamParser({ onDeviceName, onCodecId, onSessionMeta, onFrame }) {
    let buffer = new Uint8Array(0);
    // 状态：0=dummy, 1=deviceName, 2=codecId, 3=header/sessionMeta, 4=frame payload
    let state = 0;
    let need = 1;
    let header = null; // {pts, keyFrame, config}

    function step() {
        if (buffer.length < need) return false;
        if (state === 0) {
            buffer = buffer.subarray(1);
            state = 1; need = 64;
        } else if (state === 1) {
            const raw = buffer.subarray(0, 64);
            let end = 64;
            while (end > 0 && raw[end - 1] === 0) end--;
            onDeviceName?.(new TextDecoder().decode(raw.subarray(0, end)));
            buffer = buffer.subarray(64);
            state = 2; need = 4;
        } else if (state === 2) {
            const dv = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
            onCodecId?.(dv.getInt32(0));
            buffer = buffer.subarray(4);
            state = 3; need = 12;
        } else if (state === 3) {
            const dv = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
            const hi = dv.getUint32(0);
            const lo = dv.getUint32(4);
            if (hi & 0x80000000) {
                // session meta：12B = flags(4) + width(4) + height(4)
                onSessionMeta?.({ width: dv.getInt32(4), height: dv.getInt32(8), clientResize: (hi & 1) === 1 });
                buffer = buffer.subarray(12);
                // 仍是 header 循环
            } else {
                const config = (hi & 0x40000000) !== 0;
                const keyFrame = !config && (hi & 0x20000000) !== 0;
                const pts = (hi & 0x1fffffff) * 4294967296 + lo;
                const size = dv.getInt32(8);
                header = { pts, keyFrame, config };
                buffer = buffer.subarray(12);
                state = 4; need = size;
            }
        } else if (state === 4) {
            const data = buffer.subarray(0, need);
            onFrame?.({ ...header, data });
            buffer = buffer.subarray(need);
            header = null;
            state = 3; need = 12;
        }
        return true;
    }

    return {
        push(bytes) {
            const merged = new Uint8Array(buffer.length + bytes.length);
            merged.set(buffer);
            merged.set(bytes, buffer.length);
            buffer = merged;
            while (step()) { /* 解到数据不足为止 */ }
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
