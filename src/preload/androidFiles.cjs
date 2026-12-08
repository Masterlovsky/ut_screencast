const fs = require("node:fs/promises");
const path = require("node:path");
const { constants } = require("node:fs");
const { getOutputDirectory, getOutputFile, stageOutput, verifyOutputDirectory, verifyOutputFile } = require("./localOutput.cjs");

function localFilename(remotePath) {
    let name = path.posix.basename(remotePath).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "") || "download";
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = "_" + name;
    const extension = path.extname(name).slice(0, 20);
    return path.basename(name, path.extname(name)).slice(0, 160) + extension;
}

async function copyWithUniqueName(source, destination) {
    const extension = path.extname(destination);
    const base = destination.slice(0, destination.length - extension.length);
    for (let index = 0; ; index++) {
        const candidate = index ? `${base} (${index})${extension}` : destination;
        try {
            // Exclusive creation also protects against concurrent downloads to this directory.
            await fs.copyFile(source, candidate, constants.COPYFILE_EXCL);
            return candidate;
        } catch (err) {
            if (err.code !== "EEXIST") throw err;
        }
    }
}

function normalizeRemotePath(value) {
    const input = String(value || "/sdcard");
    if (input.includes("\0") || !input.startsWith("/"))
        throw new Error("手机文件路径无效");
    const normalized = path.posix.normalize(input).replace(/\/$/, "");
    if (normalized !== "/sdcard" && !normalized.startsWith("/sdcard/"))
        throw new Error("仅支持浏览手机内部共享存储");
    return normalized;
}

const quote = (value) => "'" + value.replace(/'/g, "'\\''") + "'";

const IMAGE_TYPES = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", avif: "image/avif", ico: "image/x-icon" };
const TEXT_TYPES = new Set(["txt", "log", "json", "xml", "csv", "tsv", "md", "yaml", "yml", "ini", "conf", "cfg", "properties"]);
function previewType(filename) {
    const extension = path.posix.extname(filename).slice(1).toLowerCase();
    return IMAGE_TYPES[extension] ? "image" : TEXT_TYPES.has(extension) ? "text" : "";
}

function buildListCommand(remotePath) {
    const directory = normalizeRemotePath(remotePath);
    // NUL records preserve spaces, tabs, newlines and shell metacharacters in names.
    return `cd ${quote(directory)} && test -r . && test -x . || exit 1; ` +
        `for f in ./* ./.[!.]* ./..?*; do ` +
        `if [ -L "$f" ]; then continue; ` +
        "elif [ -d \"$f\" ]; then printf 'd\\000%s\\000' \"${f#./}\"; " +
        "elif [ -f \"$f\" ]; then printf 'f\\000%s\\000' \"${f#./}\"; fi; done";
}

function parseFileList(output, directory) {
    const root = normalizeRemotePath(directory);
    const fields = output.split("\0");
    const entries = [];
    for (let i = 0; i + 1 < fields.length; i += 2) {
        const [type, name] = fields.slice(i, i + 2);
        if (!["d", "f"].includes(type) || !name || name.includes("/") || name === "." || name === "..")
            throw new Error("无法识别手机文件列表");
        entries.push({ name, path: root + "/" + name, isDirectory: type === "d", previewKind: type === "f" ? previewType(name) : "" });
    }
    return entries.sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name, "zh-CN"));
}

function createAndroidFileServices(runAdb) {
    const checkDevice = (deviceId) => {
        if (typeof deviceId !== "string" || !deviceId.trim() || deviceId.includes("\0"))
            throw new Error("请先连接手机");
        return deviceId;
    };

    async function downloadFile(device, source, destination, signal, keepBoth) {
        if (!keepBoth) await verifyOutputFile(destination);
        if (signal?.aborted) throw new Error("下载已取消");
        const check = await runAdb(["-s", device, "shell", `test -f ${quote(source)} && test -r ${quote(source)}`], signal);
        if (check.code !== 0) throw new Error(check.stderr.trim() || "文件不存在或无权读取");
        return stageOutput(destination.directory, async staged => {
            const result = await runAdb(["-s", device, "pull", source, staged], signal);
            if (signal?.aborted) throw new Error("下载已取消");
            if (result.code !== 0) throw new Error(result.stderr.trim() || "下载失败，请检查设备连接");
            const stat = await fs.lstat(staged);
            if (!stat.isFile()) throw new Error("下载结果不是文件");
            if (process.platform !== "win32") await fs.chmod(staged, stat.mode & 0o666);
            if (keepBoth) {
                await verifyOutputDirectory(destination.directory);
                if (signal?.aborted) throw new Error("下载已取消");
                return { path: await copyWithUniqueName(staged, destination.path) };
            }
            await verifyOutputFile(destination);
            if (signal?.aborted) throw new Error("下载已取消");
            await fs.rename(staged, destination.path);
            return { path: destination.path };
        });
    }

    const services = {
        async downloadAndroidFiles(deviceId, remotePaths, outputDir, onProgress, signal) {
            const device = checkDevice(deviceId);
            if (!Array.isArray(remotePaths) || !remotePaths.length) throw new Error("请先勾选文件");
            const sources = [...new Set(remotePaths.map(normalizeRemotePath))];
            const directory = await getOutputDirectory(outputDir);
            const result = { total: sources.length, successes: [], failures: [], cancelled: false };
            for (const source of sources) {
                if (signal?.aborted) break;
                const completed = result.successes.length + result.failures.length;
                onProgress?.({ completed, total: sources.length, name: path.posix.basename(source) });
                try {
                    const destination = await getOutputFile(path.join(directory.path, localFilename(source)), "download", directory);
                    const downloaded = await downloadFile(device, source, destination, signal, true);
                    result.successes.push({ source, path: downloaded.path });
                } catch (err) {
                    if (signal?.aborted) break;
                    result.failures.push({ source, error: err.message || String(err) });
                }
                onProgress?.({ completed: result.successes.length + result.failures.length, total: sources.length, name: "" });
            }
            result.cancelled = Boolean(signal?.aborted);
            return result;
        },
        async previewAndroidFile(deviceId, remotePath, signal) {
            const device = checkDevice(deviceId);
            const source = normalizeRemotePath(remotePath);
            const kind = previewType(source);
            if (!kind) throw new Error("此格式暂不支持预览，请下载后打开");
            const limit = kind === "image" ? 20 * 1024 * 1024 : 256 * 1024;
            const controller = new AbortController();
            const abort = () => controller.abort();
            signal?.addEventListener("abort", abort, { once: true });
            if (signal?.aborted) abort();
            const timer = setTimeout(abort, 30000);
            try {
                // Bound the read on the device, even if the file grows during transfer.
                // Base64 keeps binary bytes intact through the shared UTF-8 ADB runner.
                const command = `test -f ${quote(source)} && test -r ${quote(source)} || exit 1; head -c ${limit + 1} ${quote(source)} | base64`;
                const result = await runAdb(["-s", device, "shell", command], controller.signal);
                if (controller.signal.aborted) throw new Error("预览已取消或超时，请检查设备连接");
                if (result.code !== 0 || result.stderr.trim()) throw new Error(result.stderr.trim() || "文件不存在或无权读取");
                const encoded = result.stdout.replace(/\s/g, "");
                if (encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded))
                    throw new Error("文件预览传输失败，请重试");
                const buffer = Buffer.from(encoded, "base64");
                const truncated = buffer.length > limit;
                if (kind === "image") {
                    if (truncated) throw new Error("图片超过 20 MB，请下载后查看");
                    const mime = IMAGE_TYPES[path.posix.extname(source).slice(1).toLowerCase()];
                    return { kind, dataUrl: `data:${mime};base64,${encoded}`, size: buffer.length };
                }
                // Streaming decode avoids a replacement character at a truncated UTF-8 boundary.
                const text = new TextDecoder("utf-8").decode(buffer.subarray(0, limit), { stream: truncated });
                return { kind, text, truncated, size: Math.min(buffer.length, limit) };
            } finally {
                clearTimeout(timer);
                signal?.removeEventListener("abort", abort);
            }
        },
        async listAndroidFiles(deviceId, remotePath, signal) {
            const device = checkDevice(deviceId);
            const directory = normalizeRemotePath(remotePath);
            const controller = new AbortController();
            const abort = () => controller.abort();
            signal?.addEventListener("abort", abort, { once: true });
            if (signal?.aborted) abort();
            const timer = setTimeout(abort, 15000);
            try {
                const result = await runAdb(["-s", device, "shell", buildListCommand(directory)], controller.signal);
                if (controller.signal.aborted) throw new Error("读取已取消或超时，请检查设备连接");
                if (result.code !== 0) throw new Error(result.stderr.trim() || "目录不存在或无权访问");
                return { path: directory, entries: parseFileList(result.stdout, directory) };
            } finally {
                clearTimeout(timer);
                signal?.removeEventListener("abort", abort);
            }
        },
        async downloadAndroidFile(deviceId, remotePath, destination, signal) {
            const device = checkDevice(deviceId);
            const source = normalizeRemotePath(remotePath);
            return downloadFile(device, source, await getOutputFile(destination, "download"), signal, false);
        },
    };
    return services;
}

function createAndroidFileDialogServices(runAdb, dialogs) {
    const files = createAndroidFileServices(runAdb);
    return {
        listAndroidFiles: files.listAndroidFiles,
        previewAndroidFile: files.previewAndroidFile,
        async downloadAndroidFile(device, remotePath, signal, locale) {
            try {
                const source = normalizeRemotePath(remotePath);
                if (signal?.aborted) throw new Error("下载已取消");
                const destination = await dialogs.save({
                    title: locale === "zh-CN" ? "下载手机文件" : "Download phone file",
                    defaultPath: localFilename(source),
                    properties: ["showOverwriteConfirmation"],
                });
                if (destination == null) return { code: 0, selectionCancelled: true };
                return { code: 0, ...await files.downloadAndroidFile(device, source, destination, signal) };
            } catch (err) {
                return { code: 1, error: err.message || String(err) };
            }
        },
        async downloadAndroidFiles(device, remotePaths, onProgress, signal, locale) {
            try {
                if (signal?.aborted) throw new Error("下载已取消");
                const selection = await dialogs.open({
                    title: locale === "zh-CN" ? "选择批量下载保存目录" : "Choose a folder for batch download",
                    properties: ["openDirectory", "createDirectory"],
                });
                if (selection == null || (Array.isArray(selection) && !selection.length))
                    return { code: 0, selectionCancelled: true };
                if (!Array.isArray(selection)) throw new Error("本地保存路径无效");
                const progress = typeof onProgress === "function" ? onProgress : undefined;
                return { code: 0, ...await files.downloadAndroidFiles(device, remotePaths, selection[0], progress, signal) };
            } catch (err) {
                return { code: 1, error: err.message || String(err) };
            }
        },
    };
}

module.exports = { normalizeRemotePath, buildListCommand, parseFileList, createAndroidFileServices, createAndroidFileDialogServices };
