// src/preload/scrcpyServer.cjs
// scrcpy-server v4.1 启动参数与路径解析（纯函数，node --test 可测）。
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
        "audio=false",
        "tunnel_forward=true",
        "stay_awake=true",
        "clipboard_autosync=false",
        // 插件会缓存已推送状态并在同一生命周期内反复重启画质；禁止 server 退出时删掉自身 jar。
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

module.exports = {
    SCRCPY_VERSION, SCRCPY_SERVER_REMOTE_PATH,
    buildServerArgs, buildSocketName, formatScid, resolveServerPath,
};
