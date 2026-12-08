const fs = require("node:fs/promises");
const path = require("node:path");

const blockedExtensions = new Set(
    "action app appimage apk bash bat bin cmd com command cpl csh deb desktop dll dmg exe fish gadget hta jar js jse ksh lnk mjs msi msp pkg pl ps1 psd1 psm1 py rb reg rpm run scr scpt scptd sh sys url vb vbe vbs workflow wsc wsf wsh zsh".split(" "),
);

function checkedAbsolutePath(value) {
    if (typeof value !== "string" || !path.isAbsolute(value) || /[\x00-\x1f]/.test(value)
        || value.split(/[\\/]/).includes("..")) {
        throw new Error("本地保存路径无效");
    }
    if (process.platform === "win32") {
        const root = path.parse(value).root;
        if (!/^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+[\\/])/i.test(root)
            || /^[\\/]{2}[?.][\\/]/.test(value)
            || value.slice(root.length).split(/[\\/]/).some(part =>
                /[<>:"|?*]|[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))) {
            throw new Error("本地保存路径无效");
        }
    }
    return path.resolve(value);
}

const isWithin = (base, target) => {
    const relative = path.relative(base, target);
    return !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep);
};

function rejectSystemDirectory(directory) {
    const root = path.parse(directory).root;
    const parts = path.relative(root, directory).toLowerCase().split(path.sep);
    const deniedRoots = process.platform === "win32"
        ? [
            path.join(root, "Windows"), path.join(root, "Program Files"), path.join(root, "Program Files (x86)"),
            path.join(root, "ProgramData"), path.join(root, "System Volume Information"), path.join(root, "$Recycle.Bin"),
            ...[process.env.SystemRoot, process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.ProgramData]
                .filter(value => value && path.isAbsolute(value)),
        ]
        : [
            "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/usr", "/etc", "/boot", "/proc", "/sys", "/dev", "/root",
            "/opt", "/run", "/var/lib", "/var/log", "/var/run", "/var/spool", "/System", "/Library", "/Applications",
            "/private/etc", "/private/var/db", "/private/var/log", "/private/var/root", "/private/var/run", "/private/var/spool",
        ];
    const startupDir = /(?:^|\/)(?:\.ssh|\.config\/(?:autostart|systemd)|library\/launchagents|start menu\/programs\/startup)(?:\/|$)/;
    if (directory === root || deniedRoots.some(base => isWithin(base, directory))
        || parts.some(part => part.endsWith(".app")) || startupDir.test(parts.join("/"))) {
        throw new Error("不能保存到系统或启动目录");
    }
}

async function getOutputDirectory(value) {
    const requested = checkedAbsolutePath(value);
    rejectSystemDirectory(requested);
    let canonical;
    try {
        canonical = await fs.realpath(requested);
    } catch (err) {
        if (err.code === "ENOENT" || err.code === "ENOTDIR") throw new Error("请选择已存在的保存目录");
        throw err;
    }
    checkedAbsolutePath(canonical);
    rejectSystemDirectory(canonical);
    const stat = await fs.stat(canonical, { bigint: true });
    if (!stat.isDirectory()) throw new Error("请选择已存在的保存目录");
    return { path: canonical, dev: stat.dev, ino: stat.ino };
}

async function verifyOutputDirectory(directory) {
    const current = await getOutputDirectory(directory.path);
    if (directory.path !== current.path || directory.dev !== current.dev || directory.ino !== current.ino)
        throw new Error("保存目录已变化，请重新选择");
}

function checkOutputFilename(name, kind) {
    const dot = name.lastIndexOf(".");
    const extension = dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
    if (kind === "recording" && (dot <= 0 || extension !== "mp4")) throw new Error("录像只能保存为 .mp4 文件");
    if (kind === "download" && blockedExtensions.has(extension)) throw new Error("不能保存为可执行文件或脚本");
}

async function getOutputFile(value, kind, directory) {
    const requested = checkedAbsolutePath(value);
    const filename = path.basename(requested);
    checkOutputFilename(filename, kind);
    directory ??= await getOutputDirectory(path.dirname(requested));
    return { path: path.join(directory.path, filename), directory };
}

async function verifyOutputFile(destination) {
    await verifyOutputDirectory(destination.directory);
    const existing = await fs.lstat(destination.path).catch(err => {
        if (err.code !== "ENOENT") throw err;
    });
    if (existing && !existing.isFile()) throw new Error("目标必须是普通文件");
}

async function stageOutput(directory, write) {
    await verifyOutputDirectory(directory);
    const staging = await fs.mkdtemp(path.join(directory.path, ".screencast-"));
    try {
        return await write(path.join(staging, "payload"));
    } finally {
        await fs.rm(staging, { recursive: true, force: true });
    }
}

module.exports = { checkOutputFilename, getOutputDirectory, getOutputFile, stageOutput, verifyOutputFile, verifyOutputDirectory };
