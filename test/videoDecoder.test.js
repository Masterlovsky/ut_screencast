import test from "node:test";
import assert from "node:assert/strict";
import { createMirrorDecoder } from "../src/ScreenMirror/videoDecoder.js";

const annexB = (...nalus) => Uint8Array.from(nalus.flatMap((nalu) => [0, 0, 0, 1, ...nalu]));

test("Annex-B 关键帧前补入独立的 SPS/PPS config 包", () => {
    const decoded = [];
    const configured = [];

    globalThis.VideoDecoder = class {
        constructor(callbacks) { this.callbacks = callbacks; }
        configure(config) { configured.push(config); }
        decode(chunk) { decoded.push(chunk); }
        close() {}
    };
    globalThis.EncodedVideoChunk = class {
        constructor(init) { Object.assign(this, init); }
    };

    const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage() {}, clearRect() {} }),
    };
    const decoder = createMirrorDecoder({ canvas });
    const config = annexB([0x67, 0x64, 0x00, 0x33], [0x68, 0xee, 0x3c, 0x80]);
    const idr = annexB([0x65, 0x01, 0x02]);
    const delta = annexB([0x41, 0x03, 0x04]);

    decoder.push({ config: true, keyFrame: false, pts: 0, data: config });
    decoder.push({ config: false, keyFrame: true, pts: 1, data: idr });
    decoder.push({ config: false, keyFrame: false, pts: 2, data: delta });

    assert.equal(configured[0].codec, "avc1.640033");
    assert.deepEqual(Array.from(decoded[0].data), Array.from(new Uint8Array([...config, ...idr])));
    assert.deepEqual(Array.from(decoded[1].data), Array.from(delta));
});
