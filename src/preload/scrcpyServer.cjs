const path = require("node:path");

const SCRCPY_VERSION = "4.1";
const SCRCPY_SERVER_REMOTE_PATH = "/data/local/tmp/scrcpy-server";

function formatScid(scid) {
    if (!Number.isInteger(scid) || scid < -1 || scid > 0x7fffffff) {
        throw new RangeError("scrcpy scid must be -1 or a 31-bit non-negative integer");
    }
    return scid === -1 ? "-1" : scid.toString(16).padStart(8, "0");
}

function buildSocketName(scid = -1) {
    return scid === -1 ? "scrcpy" : "scrcpy_" + formatScid(scid);
}

function buildServerArgs({ maxSize = 0, maxFps = 0, videoBitRate = 8000000, scid = -1 } = {}) {
    const args = [
        SCRCPY_VERSION,
        "video_codec=h264",
        // Request real-time encoding without frame reordering; retain frequent recovery points.
        "video_codec_options=priority=0,latency=1,max-bframes=0,i-frame-interval=1",
        "audio=false",
        "tunnel_forward=true",
        "stay_awake=true",
        "clipboard_autosync=false",
        // Keep the pushed server jar available across quality switches.
        "cleanup=false",
        `scid=${formatScid(scid)}`,
        "log_level=info",
        "send_device_meta=true",
        "send_frame_meta=true",
        "send_stream_meta=true",
        "send_dummy_byte=true",
        `video_bit_rate=${Math.round(videoBitRate)}`,
    ];
    if (maxSize > 0) args.push(`max_size=${Math.round(maxSize)}`);
    if (maxFps > 0) args.push(`max_fps=${Math.round(maxFps)}`);
    return args;
}

function resolveServerPath(preloadDir) {
    return path.join(preloadDir, "..", "scrcpy", "scrcpy-server");
}

function parseWmSizeOutput(text) {
    const source = String(text || "");
    const match = /Override size:\s*(\d+)\s*x\s*(\d+)/i.exec(source)
        || /Physical size:\s*(\d+)\s*x\s*(\d+)/i.exec(source);
    if (!match) return null;
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return null;
    return { width, height };
}

module.exports = {
    SCRCPY_VERSION, SCRCPY_SERVER_REMOTE_PATH,
    buildServerArgs, buildSocketName, formatScid, resolveServerPath, parseWmSizeOutput,
};
