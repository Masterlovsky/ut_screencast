// src/preload/adbBinary.cjs
// 内置 adb 的路径解析与物化（纯 fs 帮助函数，node --test 可测）。
const fs = require("node:fs");
const path = require("node:path");

const ADB_BUNDLE_FILES = ["adb.exe", "AdbWinApi.dll", "AdbWinUsbApi.dll"];

// 包根 adb 目录（preload 打包后位于 public/preload/，adb 三件套位于 public/adb/）
function resolveBundledAdbDir(preloadDir) {
    return path.join(preloadDir, "..", "adb");
}

function adbSizes(bundledDir) {
    return ADB_BUNDLE_FILES.map((f) => fs.statSync(path.join(bundledDir, f)).size);
}

// 以三个文件的体积做签名：升级内置 adb 后自动落到新目录，
// 避免覆盖正被运行中的 adb server 锁定的 exe
function materializeDir(tmpDir, sizes) {
    return path.join(tmpDir, "ut-screencast-adb-" + sizes.join("-"));
}

// 插件可能被装进 asar：Electron 的 fs 读得到 exe，但 spawn 无法从 asar 内执行。
// 按尺寸校验后物化到 %TEMP%（DLL 必须与 exe 同目录），返回 exe 绝对路径。
// 已存在且尺寸一致时跳过拷贝；失败抛错，由调用方回退 PATH 中的 adb。
function materializeAdb(bundledDir, tmpDir) {
    const sizes = adbSizes(bundledDir);
    const dir = materializeDir(tmpDir, sizes);
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 0; i < ADB_BUNDLE_FILES.length; i++) {
        const dst = path.join(dir, ADB_BUNDLE_FILES[i]);
        let ok = false;
        try {
            ok = fs.statSync(dst).size === sizes[i];
        } catch (e) {
            ok = false;
        }
        if (ok) continue;
        // 先写 .tmp 再改名，避免并发窗口读到写了一半的 exe；
        // 改名失败（目标被占用等）保留现有文件，下次启动按尺寸重试
        const tmp = dst + ".tmp";
        fs.copyFileSync(path.join(bundledDir, ADB_BUNDLE_FILES[i]), tmp);
        try {
            fs.renameSync(tmp, dst);
        } catch (e) {
            try { fs.unlinkSync(tmp); } catch (x) { /* ignore */ }
        }
    }
    return path.join(dir, "adb.exe");
}

module.exports = {
    ADB_BUNDLE_FILES, resolveBundledAdbDir, adbSizes, materializeDir, materializeAdb,
};
