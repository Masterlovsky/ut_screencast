var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};

// src/preload/localOutput.cjs
var require_localOutput = __commonJS({
  "src/preload/localOutput.cjs"(exports2, module2) {
    var fs2 = require("node:fs/promises");
    var path2 = require("node:path");
    var blockedExtensions = new Set(
      "action app appimage apk bash bat bin cmd com command cpl csh deb desktop dll dmg exe fish gadget hta jar js jse ksh lnk mjs msi msp pkg pl ps1 psd1 psm1 py rb reg rpm run scr scpt scptd sh sys url vb vbe vbs workflow wsc wsf wsh zsh".split(" ")
    );
    function checkedAbsolutePath(value) {
      if (typeof value !== "string" || !path2.isAbsolute(value) || /[\x00-\x1f]/.test(value) || value.split(/[\\/]/).includes("..")) {
        throw new Error("\u672C\u5730\u4FDD\u5B58\u8DEF\u5F84\u65E0\u6548");
      }
      if (process.platform === "win32") {
        const root = path2.parse(value).root;
        if (!/^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+[\\/])/i.test(root) || /^[\\/]{2}[?.][\\/]/.test(value) || value.slice(root.length).split(/[\\/]/).some((part) => /[<>:"|?*]|[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))) {
          throw new Error("\u672C\u5730\u4FDD\u5B58\u8DEF\u5F84\u65E0\u6548");
        }
      }
      return path2.resolve(value);
    }
    var isWithin = (base, target) => {
      const relative = path2.relative(base, target);
      return !path2.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path2.sep);
    };
    function rejectSystemDirectory(directory) {
      const root = path2.parse(directory).root;
      const parts = path2.relative(root, directory).toLowerCase().split(path2.sep);
      const deniedRoots = process.platform === "win32" ? [
        path2.join(root, "Windows"),
        path2.join(root, "Program Files"),
        path2.join(root, "Program Files (x86)"),
        path2.join(root, "ProgramData"),
        path2.join(root, "System Volume Information"),
        path2.join(root, "$Recycle.Bin"),
        ...[process.env.SystemRoot, process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.ProgramData].filter((value) => value && path2.isAbsolute(value))
      ] : [
        "/bin",
        "/sbin",
        "/lib",
        "/lib32",
        "/lib64",
        "/usr",
        "/etc",
        "/boot",
        "/proc",
        "/sys",
        "/dev",
        "/root",
        "/opt",
        "/run",
        "/var/lib",
        "/var/log",
        "/var/run",
        "/var/spool",
        "/System",
        "/Library",
        "/Applications",
        "/private/etc",
        "/private/var/db",
        "/private/var/log",
        "/private/var/root",
        "/private/var/run",
        "/private/var/spool"
      ];
      const startupDir = /(?:^|\/)(?:\.ssh|\.config\/(?:autostart|systemd)|library\/launchagents|start menu\/programs\/startup)(?:\/|$)/;
      if (directory === root || deniedRoots.some((base) => isWithin(base, directory)) || parts.some((part) => part.endsWith(".app")) || startupDir.test(parts.join("/"))) {
        throw new Error("\u4E0D\u80FD\u4FDD\u5B58\u5230\u7CFB\u7EDF\u6216\u542F\u52A8\u76EE\u5F55");
      }
    }
    async function getOutputDirectory(value) {
      const requested = checkedAbsolutePath(value);
      rejectSystemDirectory(requested);
      let canonical;
      try {
        canonical = await fs2.realpath(requested);
      } catch (err) {
        if (err.code === "ENOENT" || err.code === "ENOTDIR") throw new Error("\u8BF7\u9009\u62E9\u5DF2\u5B58\u5728\u7684\u4FDD\u5B58\u76EE\u5F55");
        throw err;
      }
      checkedAbsolutePath(canonical);
      rejectSystemDirectory(canonical);
      const stat = await fs2.stat(canonical, { bigint: true });
      if (!stat.isDirectory()) throw new Error("\u8BF7\u9009\u62E9\u5DF2\u5B58\u5728\u7684\u4FDD\u5B58\u76EE\u5F55");
      return { path: canonical, dev: stat.dev, ino: stat.ino };
    }
    async function verifyOutputDirectory(directory) {
      const current = await getOutputDirectory(directory.path);
      if (directory.path !== current.path || directory.dev !== current.dev || directory.ino !== current.ino)
        throw new Error("\u4FDD\u5B58\u76EE\u5F55\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u9009\u62E9");
    }
    function checkOutputFilename(name, kind) {
      const dot = name.lastIndexOf(".");
      const extension = dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
      if (kind === "recording" && (dot <= 0 || extension !== "mp4")) throw new Error("\u5F55\u50CF\u53EA\u80FD\u4FDD\u5B58\u4E3A .mp4 \u6587\u4EF6");
      if (kind === "download" && blockedExtensions.has(extension)) throw new Error("\u4E0D\u80FD\u4FDD\u5B58\u4E3A\u53EF\u6267\u884C\u6587\u4EF6\u6216\u811A\u672C");
    }
    async function getOutputFile(value, kind, directory) {
      const requested = checkedAbsolutePath(value);
      const filename = path2.basename(requested);
      checkOutputFilename(filename, kind);
      directory ??= await getOutputDirectory(path2.dirname(requested));
      return { path: path2.join(directory.path, filename), directory };
    }
    async function verifyOutputFile(destination) {
      await verifyOutputDirectory(destination.directory);
      const existing = await fs2.lstat(destination.path).catch((err) => {
        if (err.code !== "ENOENT") throw err;
      });
      if (existing && !existing.isFile()) throw new Error("\u76EE\u6807\u5FC5\u987B\u662F\u666E\u901A\u6587\u4EF6");
    }
    async function stageOutput(directory, write) {
      await verifyOutputDirectory(directory);
      const staging = await fs2.mkdtemp(path2.join(directory.path, ".screencast-"));
      try {
        return await write(path2.join(staging, "payload"));
      } finally {
        await fs2.rm(staging, { recursive: true, force: true });
      }
    }
    module2.exports = { checkOutputFilename, getOutputDirectory, getOutputFile, stageOutput, verifyOutputFile, verifyOutputDirectory };
  }
});

// src/preload/androidFiles.cjs
var require_androidFiles = __commonJS({
  "src/preload/androidFiles.cjs"(exports2, module2) {
    var fs2 = require("node:fs/promises");
    var path2 = require("node:path");
    var { constants } = require("node:fs");
    var { getOutputDirectory, getOutputFile, stageOutput, verifyOutputDirectory, verifyOutputFile } = require_localOutput();
    function localFilename(remotePath) {
      let name = path2.posix.basename(remotePath).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "") || "download";
      if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = "_" + name;
      const extension = path2.extname(name).slice(0, 20);
      return path2.basename(name, path2.extname(name)).slice(0, 160) + extension;
    }
    async function copyWithUniqueName(source, destination) {
      const extension = path2.extname(destination);
      const base = destination.slice(0, destination.length - extension.length);
      for (let index = 0; ; index++) {
        const candidate = index ? `${base} (${index})${extension}` : destination;
        try {
          await fs2.copyFile(source, candidate, constants.COPYFILE_EXCL);
          return candidate;
        } catch (err) {
          if (err.code !== "EEXIST") throw err;
        }
      }
    }
    function normalizeRemotePath(value) {
      const input = String(value || "/sdcard");
      if (input.includes("\0") || !input.startsWith("/"))
        throw new Error("\u624B\u673A\u6587\u4EF6\u8DEF\u5F84\u65E0\u6548");
      const normalized = path2.posix.normalize(input).replace(/\/$/, "");
      if (normalized !== "/sdcard" && !normalized.startsWith("/sdcard/"))
        throw new Error("\u4EC5\u652F\u6301\u6D4F\u89C8\u624B\u673A\u5185\u90E8\u5171\u4EAB\u5B58\u50A8");
      return normalized;
    }
    var quote = (value) => "'" + value.replace(/'/g, "'\\''") + "'";
    var IMAGE_TYPES = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", avif: "image/avif", ico: "image/x-icon" };
    var TEXT_TYPES = /* @__PURE__ */ new Set(["txt", "log", "json", "xml", "csv", "tsv", "md", "yaml", "yml", "ini", "conf", "cfg", "properties"]);
    function previewType(filename) {
      const extension = path2.posix.extname(filename).slice(1).toLowerCase();
      return IMAGE_TYPES[extension] ? "image" : TEXT_TYPES.has(extension) ? "text" : "";
    }
    function buildListCommand(remotePath) {
      const directory = normalizeRemotePath(remotePath);
      return `cd ${quote(directory)} && test -r . && test -x . || exit 1; for f in ./* ./.[!.]* ./..?*; do if [ -L "$f" ]; then continue; elif [ -d "$f" ]; then printf 'd\\000%s\\000' "\${f#./}"; elif [ -f "$f" ]; then printf 'f\\000%s\\000' "\${f#./}"; fi; done`;
    }
    function parseFileList(output, directory) {
      const root = normalizeRemotePath(directory);
      const fields = output.split("\0");
      const entries = [];
      for (let i = 0; i + 1 < fields.length; i += 2) {
        const [type, name] = fields.slice(i, i + 2);
        if (!["d", "f"].includes(type) || !name || name.includes("/") || name === "." || name === "..")
          throw new Error("\u65E0\u6CD5\u8BC6\u522B\u624B\u673A\u6587\u4EF6\u5217\u8868");
        entries.push({ name, path: root + "/" + name, isDirectory: type === "d", previewKind: type === "f" ? previewType(name) : "" });
      }
      return entries.sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name, "zh-CN"));
    }
    function createAndroidFileServices(runAdb) {
      const checkDevice = (deviceId) => {
        if (typeof deviceId !== "string" || !deviceId.trim() || deviceId.includes("\0"))
          throw new Error("\u8BF7\u5148\u8FDE\u63A5\u624B\u673A");
        return deviceId;
      };
      async function downloadFile(device, source, destination, signal, keepBoth) {
        if (!keepBoth) await verifyOutputFile(destination);
        if (signal?.aborted) throw new Error("\u4E0B\u8F7D\u5DF2\u53D6\u6D88");
        const check = await runAdb(["-s", device, "shell", `test -f ${quote(source)} && test -r ${quote(source)}`], signal);
        if (check.code !== 0) throw new Error(check.stderr.trim() || "\u6587\u4EF6\u4E0D\u5B58\u5728\u6216\u65E0\u6743\u8BFB\u53D6");
        return stageOutput(destination.directory, async (staged) => {
          const result = await runAdb(["-s", device, "pull", source, staged], signal);
          if (signal?.aborted) throw new Error("\u4E0B\u8F7D\u5DF2\u53D6\u6D88");
          if (result.code !== 0) throw new Error(result.stderr.trim() || "\u4E0B\u8F7D\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u8BBE\u5907\u8FDE\u63A5");
          const stat = await fs2.lstat(staged);
          if (!stat.isFile()) throw new Error("\u4E0B\u8F7D\u7ED3\u679C\u4E0D\u662F\u6587\u4EF6");
          if (process.platform !== "win32") await fs2.chmod(staged, stat.mode & 438);
          if (keepBoth) {
            await verifyOutputDirectory(destination.directory);
            if (signal?.aborted) throw new Error("\u4E0B\u8F7D\u5DF2\u53D6\u6D88");
            return { path: await copyWithUniqueName(staged, destination.path) };
          }
          await verifyOutputFile(destination);
          if (signal?.aborted) throw new Error("\u4E0B\u8F7D\u5DF2\u53D6\u6D88");
          await fs2.rename(staged, destination.path);
          return { path: destination.path };
        });
      }
      const services = {
        async downloadAndroidFiles(deviceId, remotePaths, outputDir, onProgress, signal) {
          const device = checkDevice(deviceId);
          if (!Array.isArray(remotePaths) || !remotePaths.length) throw new Error("\u8BF7\u5148\u52FE\u9009\u6587\u4EF6");
          const sources = [...new Set(remotePaths.map(normalizeRemotePath))];
          const directory = await getOutputDirectory(outputDir);
          const result = { total: sources.length, successes: [], failures: [], cancelled: false };
          for (const source of sources) {
            if (signal?.aborted) break;
            const completed = result.successes.length + result.failures.length;
            onProgress?.({ completed, total: sources.length, name: path2.posix.basename(source) });
            try {
              const destination = await getOutputFile(path2.join(directory.path, localFilename(source)), "download", directory);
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
          if (!kind) throw new Error("\u6B64\u683C\u5F0F\u6682\u4E0D\u652F\u6301\u9884\u89C8\uFF0C\u8BF7\u4E0B\u8F7D\u540E\u6253\u5F00");
          const limit = kind === "image" ? 20 * 1024 * 1024 : 256 * 1024;
          const controller = new AbortController();
          const abort = () => controller.abort();
          signal?.addEventListener("abort", abort, { once: true });
          if (signal?.aborted) abort();
          const timer = setTimeout(abort, 3e4);
          try {
            const command = `test -f ${quote(source)} && test -r ${quote(source)} || exit 1; head -c ${limit + 1} ${quote(source)} | base64`;
            const result = await runAdb(["-s", device, "shell", command], controller.signal);
            if (controller.signal.aborted) throw new Error("\u9884\u89C8\u5DF2\u53D6\u6D88\u6216\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5\u8BBE\u5907\u8FDE\u63A5");
            if (result.code !== 0 || result.stderr.trim()) throw new Error(result.stderr.trim() || "\u6587\u4EF6\u4E0D\u5B58\u5728\u6216\u65E0\u6743\u8BFB\u53D6");
            const encoded = result.stdout.replace(/\s/g, "");
            if (encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded))
              throw new Error("\u6587\u4EF6\u9884\u89C8\u4F20\u8F93\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5");
            const buffer = Buffer.from(encoded, "base64");
            const truncated = buffer.length > limit;
            if (kind === "image") {
              if (truncated) throw new Error("\u56FE\u7247\u8D85\u8FC7 20 MB\uFF0C\u8BF7\u4E0B\u8F7D\u540E\u67E5\u770B");
              const mime = IMAGE_TYPES[path2.posix.extname(source).slice(1).toLowerCase()];
              return { kind, dataUrl: `data:${mime};base64,${encoded}`, size: buffer.length };
            }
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
          const timer = setTimeout(abort, 15e3);
          try {
            const result = await runAdb(["-s", device, "shell", buildListCommand(directory)], controller.signal);
            if (controller.signal.aborted) throw new Error("\u8BFB\u53D6\u5DF2\u53D6\u6D88\u6216\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5\u8BBE\u5907\u8FDE\u63A5");
            if (result.code !== 0) throw new Error(result.stderr.trim() || "\u76EE\u5F55\u4E0D\u5B58\u5728\u6216\u65E0\u6743\u8BBF\u95EE");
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
        }
      };
      return services;
    }
    function createAndroidFileDialogServices2(runAdb, dialogs2) {
      const files = createAndroidFileServices(runAdb);
      return {
        listAndroidFiles: files.listAndroidFiles,
        previewAndroidFile: files.previewAndroidFile,
        async downloadAndroidFile(device, remotePath, signal, locale) {
          try {
            const source = normalizeRemotePath(remotePath);
            if (signal?.aborted) throw new Error("\u4E0B\u8F7D\u5DF2\u53D6\u6D88");
            const destination = await dialogs2.save({
              title: locale === "zh-CN" ? "\u4E0B\u8F7D\u624B\u673A\u6587\u4EF6" : "Download phone file",
              defaultPath: localFilename(source),
              properties: ["showOverwriteConfirmation"]
            });
            if (destination == null) return { code: 0, selectionCancelled: true };
            return { code: 0, ...await files.downloadAndroidFile(device, source, destination, signal) };
          } catch (err) {
            return { code: 1, error: err.message || String(err) };
          }
        },
        async downloadAndroidFiles(device, remotePaths, onProgress, signal, locale) {
          try {
            if (signal?.aborted) throw new Error("\u4E0B\u8F7D\u5DF2\u53D6\u6D88");
            const selection = await dialogs2.open({
              title: locale === "zh-CN" ? "\u9009\u62E9\u6279\u91CF\u4E0B\u8F7D\u4FDD\u5B58\u76EE\u5F55" : "Choose a folder for batch download",
              properties: ["openDirectory", "createDirectory"]
            });
            if (selection == null || Array.isArray(selection) && !selection.length)
              return { code: 0, selectionCancelled: true };
            if (!Array.isArray(selection)) throw new Error("\u672C\u5730\u4FDD\u5B58\u8DEF\u5F84\u65E0\u6548");
            const progress = typeof onProgress === "function" ? onProgress : void 0;
            return { code: 0, ...await files.downloadAndroidFiles(device, remotePaths, selection[0], progress, signal) };
          } catch (err) {
            return { code: 1, error: err.message || String(err) };
          }
        }
      };
    }
    module2.exports = { normalizeRemotePath, buildListCommand, parseFileList, createAndroidFileServices, createAndroidFileDialogServices: createAndroidFileDialogServices2 };
  }
});

// src/preload/recordingFiles.cjs
var require_recordingFiles = __commonJS({
  "src/preload/recordingFiles.cjs"(exports2, module2) {
    var fs2 = require("node:fs");
    var os2 = require("node:os");
    var path2 = require("node:path");
    var { randomUUID } = require("node:crypto");
    var { types } = require("node:util");
    var { getOutputFile, stageOutput, verifyOutputFile } = require_localOutput();
    var fileTypeBoxes = /* @__PURE__ */ new Set(["ftyp", "moov", "mdat", "free", "skip", "wide"]);
    function readBoxes(data, start, end) {
      const boxes = [];
      for (let offset = start; offset < end; ) {
        if (end - offset < 8 || boxes.length >= 64) return null;
        const type = data.toString("latin1", offset + 4, offset + 8);
        let length = data.readUInt32BE(offset);
        let header = 8;
        if (length === 1) {
          header = 16;
          if (end - offset < header) return null;
          length = Number(data.readBigUInt64BE(offset + 8));
        }
        if (length < header || length > end - offset) return null;
        boxes.push({ type, start: offset + header, end: offset + length });
        offset += length;
      }
      return boxes;
    }
    function isMirrorMp4(data) {
      const boxes = readBoxes(data, 0, data.length);
      if (boxes?.[0]?.type !== "ftyp" || boxes.some((box) => !fileTypeBoxes.has(box.type))) return false;
      const [ftyp] = boxes;
      if (ftyp.end - ftyp.start < 8 || (ftyp.end - ftyp.start) % 4 !== 0 || !/^(?:isom|iso[2-9]|mp4[12]|avc1)$/.test(data.toString("latin1", ftyp.start, ftyp.start + 4))) return false;
      const one = (list, type) => {
        const matches = list?.filter((box) => box.type === type);
        return matches?.length === 1 ? matches[0] : void 0;
      };
      const children = (box) => box && readBoxes(data, box.start, box.end);
      const movie = children(one(boxes, "moov"));
      const mediaData = one(boxes, "mdat");
      if (!one(boxes, "ftyp") || !mediaData || mediaData.start === mediaData.end || !one(movie, "mvhd")) return false;
      const track = children(one(movie, "trak"));
      const media = children(one(track, "mdia"));
      const handler = one(media, "hdlr");
      if (!handler || handler.end - handler.start < 12 || data.toString("latin1", handler.start + 8, handler.start + 12) !== "vide") return false;
      const mediaInfo = children(one(media, "minf"));
      const table = children(one(mediaInfo, "stbl"));
      const description = one(table, "stsd");
      if (!description || description.end - description.start < 8 || data.readUInt32BE(description.start + 4) !== 1) return false;
      const sampleEntries = readBoxes(data, description.start + 8, description.end);
      return sampleEntries?.length === 1 && one(sampleEntries, "avc1") !== void 0;
    }
    function createRecordingFiles2(dialogs2) {
      const captures = /* @__PURE__ */ new Map();
      function begin() {
        const id = randomUUID();
        const directory = fs2.mkdtempSync(path2.join(os2.tmpdir(), "softbus-mirror-"));
        const file = path2.join(directory, "recording.h264");
        const stream = fs2.createWriteStream(file, { flags: "wx", mode: 384 });
        const capture = { id, file, stream, closing: false };
        capture.closed = new Promise((resolve) => {
          stream.on("error", () => {
          });
          stream.once("close", resolve);
        });
        captures.set(id, capture);
        return capture;
      }
      function end(capture, retainForDiscard = true) {
        if (!retainForDiscard) captures.delete(capture.id);
        capture.closing = true;
        if (!capture.stream.destroyed) capture.stream.end();
        return capture.closed;
      }
      return {
        begin,
        end,
        async discard(id) {
          const capture = captures.get(id);
          if (!capture?.closing) return { code: 1, error: "\u5F55\u50CF\u4E34\u65F6\u6587\u4EF6\u65E0\u6548" };
          try {
            await capture.closed;
            await fs2.promises.rm(capture.file, { force: true });
            await fs2.promises.rmdir(path2.dirname(capture.file));
            captures.delete(id);
            return { code: 0 };
          } catch (err) {
            return { code: 1, error: err.message };
          }
        },
        async save(bytes, locale) {
          try {
            if (!types.isUint8Array(bytes)) throw new Error("\u5F55\u50CF\u5185\u5BB9\u4E0D\u662F\u6709\u6548\u7684 MP4 \u6587\u4EF6");
            const data = Buffer.from(new Uint8Array(bytes).buffer);
            if (!isMirrorMp4(data)) throw new Error("\u5F55\u50CF\u5185\u5BB9\u4E0D\u662F\u6709\u6548\u7684 MP4 \u6587\u4EF6");
            const selected = await dialogs2.save({
              title: locale === "zh-CN" ? "\u4FDD\u5B58\u6295\u5C4F\u5F55\u50CF" : "Save mirror recording",
              defaultPath: `screen-mirror-${(/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-")}.mp4`,
              filters: [{ name: "MP4", extensions: ["mp4"] }],
              properties: ["showOverwriteConfirmation"]
            });
            if (selected == null) return { code: 0, cancelled: true };
            const destination = await getOutputFile(selected, "recording");
            await verifyOutputFile(destination);
            await stageOutput(destination.directory, async (staged) => {
              await fs2.promises.writeFile(staged, data, { flag: "wx", mode: 384 });
              await verifyOutputFile(destination);
              await fs2.promises.rename(staged, destination.path);
            });
            return { code: 0 };
          } catch (err) {
            return { code: 1, error: err.message || String(err) };
          }
        }
      };
    }
    module2.exports = { createRecordingFiles: createRecordingFiles2 };
  }
});

// src/preload/mirrorWindowSize.cjs
var require_mirrorWindowSize = __commonJS({
  "src/preload/mirrorWindowSize.cjs"(exports2, module2) {
    var maxVideoDimension = 8192;
    function parseMirrorWindowSize2(payload) {
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
      const { device, width, height, sidebarCollapsed = false, sidebarTab = "controls" } = payload;
      if (typeof device !== "string" || device.length > 256 || !/^[^\s\x00-\x1f\x7f]+$/u.test(device)) return null;
      if (![width, height].every((value) => Number.isInteger(value) && value > 0 && value <= maxVideoDimension)) return null;
      if (typeof sidebarCollapsed !== "boolean" || !["controls", "files"].includes(sidebarTab)) return null;
      return { device, width, height, sidebarCollapsed, sidebarTab };
    }
    module2.exports = { parseMirrorWindowSize: parseMirrorWindowSize2 };
  }
});

// src/preload/scrcpyServer.cjs
var require_scrcpyServer = __commonJS({
  "src/preload/scrcpyServer.cjs"(exports2, module2) {
    var path2 = require("node:path");
    var SCRCPY_VERSION2 = "4.1";
    var SCRCPY_SERVER_REMOTE_PATH2 = "/data/local/tmp/scrcpy-server";
    function formatScid(scid) {
      if (!Number.isInteger(scid) || scid < -1 || scid > 2147483647) {
        throw new RangeError("scrcpy scid must be -1 or a 31-bit non-negative integer");
      }
      return scid === -1 ? "-1" : scid.toString(16).padStart(8, "0");
    }
    function buildSocketName2(scid = -1) {
      return scid === -1 ? "scrcpy" : "scrcpy_" + formatScid(scid);
    }
    function buildServerArgs2({ maxSize = 0, maxFps = 0, videoBitRate = 8e6, scid = -1 } = {}) {
      const args = [
        SCRCPY_VERSION2,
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
        `video_bit_rate=${Math.round(videoBitRate)}`
      ];
      if (maxSize > 0) args.push(`max_size=${Math.round(maxSize)}`);
      if (maxFps > 0) args.push(`max_fps=${Math.round(maxFps)}`);
      return args;
    }
    function resolveServerPath2(preloadDir) {
      return path2.join(preloadDir, "..", "scrcpy", "scrcpy-server");
    }
    function parseWmSizeOutput2(text) {
      const source = String(text || "");
      const match = /Override size:\s*(\d+)\s*x\s*(\d+)/i.exec(source) || /Physical size:\s*(\d+)\s*x\s*(\d+)/i.exec(source);
      if (!match) return null;
      const width = Number(match[1]);
      const height = Number(match[2]);
      if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return null;
      return { width, height };
    }
    module2.exports = {
      SCRCPY_VERSION: SCRCPY_VERSION2,
      SCRCPY_SERVER_REMOTE_PATH: SCRCPY_SERVER_REMOTE_PATH2,
      buildServerArgs: buildServerArgs2,
      buildSocketName: buildSocketName2,
      formatScid,
      resolveServerPath: resolveServerPath2,
      parseWmSizeOutput: parseWmSizeOutput2
    };
  }
});

// src/preload/adbBinary.cjs
var require_adbBinary = __commonJS({
  "src/preload/adbBinary.cjs"(exports2, module2) {
    var fs2 = require("node:fs");
    var path2 = require("node:path");
    var ADB_BUNDLE_FILES = ["adb.exe", "AdbWinApi.dll", "AdbWinUsbApi.dll"];
    function resolveBundledAdbDir2(preloadDir) {
      return path2.join(preloadDir, "..", "adb");
    }
    function adbSizes(bundledDir) {
      return ADB_BUNDLE_FILES.map((f) => fs2.statSync(path2.join(bundledDir, f)).size);
    }
    function materializeDir(tmpDir, sizes) {
      return path2.join(tmpDir, "ut-screencast-adb-" + sizes.join("-"));
    }
    function materializeAdb2(bundledDir, tmpDir) {
      const sizes = adbSizes(bundledDir);
      const dir = materializeDir(tmpDir, sizes);
      fs2.mkdirSync(dir, { recursive: true });
      for (let i = 0; i < ADB_BUNDLE_FILES.length; i++) {
        const dst = path2.join(dir, ADB_BUNDLE_FILES[i]);
        let ok = false;
        try {
          ok = fs2.statSync(dst).size === sizes[i];
        } catch (e) {
          ok = false;
        }
        if (ok) continue;
        const tmp = dst + ".tmp";
        fs2.copyFileSync(path2.join(bundledDir, ADB_BUNDLE_FILES[i]), tmp);
        try {
          fs2.renameSync(tmp, dst);
        } catch (e) {
          try {
            fs2.unlinkSync(tmp);
          } catch (x) {
          }
        }
      }
      return path2.join(dir, "adb.exe");
    }
    module2.exports = {
      ADB_BUNDLE_FILES,
      resolveBundledAdbDir: resolveBundledAdbDir2,
      adbSizes,
      materializeDir,
      materializeAdb: materializeAdb2
    };
  }
});

// src/preload/adbServer.cjs
var require_adbServer = __commonJS({
  "src/preload/adbServer.cjs"(exports2, module2) {
    function createAdbServerGate2(startServer) {
      let ready = false;
      let pending = null;
      return async function ensureAdbServerReady2() {
        if (ready) return { code: 0, stdout: "", stderr: "" };
        if (!pending) {
          pending = Promise.resolve().then(startServer).then((result) => {
            if (result.code === 0) ready = true;
            return result;
          }).finally(() => {
            pending = null;
          });
        }
        return pending;
      };
    }
    module2.exports = { createAdbServerGate: createAdbServerGate2 };
  }
});

// src/preload/adbWireless.cjs
var require_adbWireless = __commonJS({
  "src/preload/adbWireless.cjs"(exports2, module2) {
    var net2 = require("node:net");
    var MDNS_SERVICE_PATTERN = /^([^\s]+)\s+(_adb-tls-(connect|pairing)\._tcp\.?)\s+(.+)$/;
    function invalidAddress(error) {
      return { ok: false, error };
    }
    function normalizeAdbAddress2(input) {
      const raw = String(input || "").trim();
      if (!raw) return invalidAddress("\u8BF7\u8F93\u5165\u8BBE\u5907\u5730\u5740");
      let host = "";
      let portText = "";
      if (raw.startsWith("[")) {
        const match = raw.match(/^\[([^\]]+)]:(\d+)$/);
        if (!match) return invalidAddress("IPv6 \u5730\u5740\u683C\u5F0F\u5E94\u4E3A [\u5730\u5740]:\u7AEF\u53E3");
        host = match[1];
        portText = match[2];
        if (net2.isIP(host) !== 6) return invalidAddress("IPv6 \u5730\u5740\u65E0\u6548");
      } else {
        const separator = raw.lastIndexOf(":");
        if (separator <= 0 || raw.indexOf(":") !== separator) {
          return invalidAddress("\u8BBE\u5907\u5730\u5740\u683C\u5F0F\u5E94\u4E3A IP:\u7AEF\u53E3");
        }
        host = raw.slice(0, separator);
        portText = raw.slice(separator + 1);
        if (net2.isIP(host) === 6) return invalidAddress("IPv6 \u5730\u5740\u9700\u8981\u4F7F\u7528\u65B9\u62EC\u53F7");
        if (!net2.isIP(host) && !/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/i.test(host)) {
          return invalidAddress("\u4E3B\u673A\u540D\u6216 IP \u5730\u5740\u65E0\u6548");
        }
      }
      if (!/^\d+$/.test(portText)) return invalidAddress("\u7AEF\u53E3\u5FC5\u987B\u662F\u6570\u5B57");
      const port = Number(portText);
      if (port < 1 || port > 65535) return invalidAddress("\u7AEF\u53E3\u5FC5\u987B\u5728 1 \u5230 65535 \u4E4B\u95F4");
      const address = net2.isIP(host) === 6 ? `[${host}]:${port}` : `${host.toLowerCase()}:${port}`;
      return { ok: true, address, host, port };
    }
    function validatePairingCode2(input) {
      const pairingCode = String(input || "").trim();
      return /^\d{6}$/.test(pairingCode) ? { ok: true, pairingCode } : { ok: false, error: "\u914D\u5BF9\u7801\u5FC5\u987B\u662F 6 \u4F4D\u6570\u5B57" };
    }
    function validateQrPairingCredentials2(serviceNameInput, passwordInput) {
      const serviceName = String(serviceNameInput || "").trim();
      const password = String(passwordInput || "");
      if (!/^studio-[A-Za-z0-9]{10}$/.test(serviceName)) {
        return { ok: false, error: "\u4E8C\u7EF4\u7801\u914D\u5BF9\u670D\u52A1\u540D\u79F0\u65E0\u6548" };
      }
      if (!/^[A-Za-z0-9]{20}$/.test(password)) {
        return { ok: false, error: "\u4E8C\u7EF4\u7801\u914D\u5BF9\u5BC6\u94A5\u65E0\u6548" };
      }
      return { ok: true, serviceName, password };
    }
    function parseAdbMdnsServices2(output) {
      const services = [];
      const warnings = [];
      const seen = /* @__PURE__ */ new Set();
      for (const rawLine of String(output || "").split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || /^List of discovered mdns services$/i.test(line)) continue;
        const match = line.match(MDNS_SERVICE_PATTERN);
        if (!match) {
          warnings.push(line);
          continue;
        }
        const parsedAddress = normalizeAdbAddress2(match[4]);
        if (!parsedAddress.ok) {
          warnings.push(line);
          continue;
        }
        const type = match[3] === "connect" ? "connect" : "pairing";
        const key = `${type}:${parsedAddress.address}`;
        if (seen.has(key)) continue;
        seen.add(key);
        services.push({
          name: match[1],
          type,
          serviceType: match[2].replace(/\.$/, ""),
          address: parsedAddress.address,
          host: parsedAddress.host,
          port: parsedAddress.port
        });
      }
      return { services, warnings };
    }
    function interpretAdbWirelessResult2(action, result) {
      const stdout = String(result?.stdout || "").trim();
      const stderr = String(result?.stderr || "").trim();
      const detail = [stdout, stderr].filter(Boolean).join("\n");
      if (result?.code !== 0 || /^(?:failed|unable|cannot|error)/im.test(detail)) {
        return { code: 1, error: detail || `${action} failed` };
      }
      if (action === "connect" && !/(?:already )?connected to /i.test(detail)) {
        return { code: 1, error: detail || "\u8FDE\u63A5\u8BBE\u5907\u5931\u8D25" };
      }
      if (action === "pair" && !/successfully paired to /i.test(detail)) {
        return { code: 1, error: detail || "\u65E0\u7EBF\u914D\u5BF9\u5931\u8D25" };
      }
      if (action === "disconnect" && !/disconnected/i.test(detail)) {
        return { code: 1, error: detail || "\u65AD\u5F00\u65E0\u7EBF\u8BBE\u5907\u5931\u8D25" };
      }
      return { code: 0, detail };
    }
    module2.exports = {
      interpretAdbWirelessResult: interpretAdbWirelessResult2,
      normalizeAdbAddress: normalizeAdbAddress2,
      parseAdbMdnsServices: parseAdbMdnsServices2,
      validatePairingCode: validatePairingCode2,
      validateQrPairingCredentials: validateQrPairingCredentials2
    };
  }
});

// src/preload/nativeMirror.cjs
var require_nativeMirror = __commonJS({
  "src/preload/nativeMirror.cjs"(exports2, module2) {
    var fs2 = require("node:fs");
    var os2 = require("node:os");
    var path2 = require("node:path");
    var NATIVE_MIRROR_RELEASE = "scrcpy-win64-v5.0.1";
    var NATIVE_MIRROR_FILES = [
      "scrcpy.exe",
      "scrcpy-server",
      "scrcpy.png",
      "disconnected.png",
      "LICENSE.txt",
      "avcodec-63.dll",
      "avformat-63.dll",
      "avutil-61.dll",
      "swresample-7.dll",
      "SDL3.dll",
      "libusb-1.0.dll"
    ];
    function nativeMirrorArgs(device, bufferMs = 0, bitrateMbps = 8) {
      return [
        `--serial=${device}`,
        "--video-codec=h265",
        "--video-codec-options=priority=0,latency=1,max-bframes=0,i-frame-interval=10",
        "--hwdec=d3d11va",
        "--max-size=1920",
        "--max-fps=60",
        `--video-bit-rate=${bitrateMbps === 6 ? 6e6 : 8e6}`,
        `--video-buffer=${[16, 32].includes(bufferMs) ? bufferMs : 0}`,
        "--no-audio",
        "--no-clipboard-autosync",
        "--window-title=\u5B89\u5353\u539F\u751F\u6295\u5C4F"
      ];
    }
    function hasComponents(directory) {
      return NATIVE_MIRROR_FILES.every((file) => fs2.existsSync(path2.join(directory, file)));
    }
    function extractComponents(source) {
      const target = path2.join(os2.tmpdir(), "ut-screencast-" + NATIVE_MIRROR_RELEASE);
      if (hasComponents(target))
        return target;
      const staging = fs2.mkdtempSync(target + "-");
      try {
        for (const file of NATIVE_MIRROR_FILES)
          fs2.copyFileSync(path2.join(source, file), path2.join(staging, file));
        fs2.renameSync(staging, target);
      } catch (error) {
        fs2.rmSync(staging, { recursive: true, force: true });
        if (!hasComponents(target))
          throw error;
      }
      return target;
    }
    function createNativeMirrorServices2({
      preloadDir,
      spawn: spawn2,
      activeProcesses: activeProcesses2,
      ensureAdbServerReady: ensureAdbServerReady2,
      getAdbCommand: getAdbCommand2 = () => "adb.exe",
      platform = process.platform
    }) {
      const source = path2.join(preloadDir, "..", "bin", "scrcpy-native", NATIVE_MIRROR_RELEASE);
      const unpacked = source.replace(/\.asar(?=[\\/])/i, ".asar.unpacked");
      const sessions = /* @__PURE__ */ new Map();
      const available = () => platform === "win32" && (hasComponents(unpacked) || source !== unpacked && hasComponents(source));
      return {
        nativeMirrorAvailable: available,
        nativeMirrorRunning: (device) => sessions.has(device),
        async startNativeMirror(device, onLog, onEnded, bufferMs = 0, bitrateMbps = 8) {
          const serial = typeof device === "string" ? device.trim() : "";
          if (!serial || /\s/.test(serial))
            return { code: 1, error: "\u8BF7\u9009\u62E9\u5DF2\u8FDE\u63A5\u7684 Android \u8BBE\u5907" };
          if (!available())
            return { code: 1, error: "\u5F53\u524D\u7248\u672C\u7F3A\u5C11 Windows \u539F\u751F\u6295\u5C4F\u7EC4\u4EF6" };
          const adb = await ensureAdbServerReady2();
          if (adb.code !== 0)
            return { code: 1, error: adb.stderr?.trim() || "ADB \u542F\u52A8\u5931\u8D25" };
          if (sessions.has(serial))
            return { code: 1, error: "\u6B64\u8BBE\u5907\u7684\u539F\u751F\u6295\u5C4F\u5DF2\u6253\u5F00" };
          const directory = hasComponents(unpacked) ? unpacked : extractComponents(source);
          return new Promise((resolve) => {
            const proc = spawn2(path2.join(directory, "scrcpy.exe"), nativeMirrorArgs(serial, bufferMs, bitrateMbps), {
              cwd: directory,
              // Reuse the device selector's bundled adb.
              env: { ...process.env, ADB: getAdbCommand2(), SCRCPY_SERVER_PATH: path2.join(directory, "scrcpy-server") },
              stdio: ["ignore", "pipe", "pipe"],
              windowsHide: true
            });
            sessions.set(serial, proc);
            activeProcesses2.add(proc);
            const unregister = () => {
              if (sessions.get(serial) === proc)
                sessions.delete(serial);
              activeProcesses2.delete(proc);
            };
            let running = false;
            let stderr = "";
            proc.stdout.setEncoding("utf8").on("data", (chunk) => onLog?.(chunk));
            proc.stderr.setEncoding("utf8").on("data", (chunk) => {
              stderr = (stderr + chunk).slice(-3e3);
              onLog?.(chunk);
            });
            proc.once("spawn", () => {
              running = true;
              resolve({ code: 0 });
            });
            proc.once("error", (error) => {
              unregister();
              resolve({ code: 1, error: `\u542F\u52A8\u539F\u751F\u6295\u5C4F\u5931\u8D25\uFF1A${error.message}` });
            });
            proc.once("close", (code) => {
              unregister();
              if (running) {
                const error = code === 2 ? "\u8BBE\u5907\u5DF2\u65AD\u5F00" : stderr.trim().split(/\r?\n/).at(-1);
                onEnded?.({ code, error });
              }
            });
          });
        }
      };
    }
    module2.exports = { NATIVE_MIRROR_RELEASE, NATIVE_MIRROR_FILES, createNativeMirrorServices: createNativeMirrorServices2, nativeMirrorArgs };
  }
});

// src/preload/services.js
var fs = require("node:fs");
var { createAndroidFileDialogServices } = require_androidFiles();
var { createRecordingFiles } = require_recordingFiles();
var { parseMirrorWindowSize } = require_mirrorWindowSize();
var path = require("node:path");
var os = require("node:os");
var net = require("node:net");
var { spawn } = require("node:child_process");
var ipcRenderer = null;
try {
  ({ ipcRenderer } = require("electron"));
} catch (_) {
}
var {
  SCRCPY_VERSION,
  SCRCPY_SERVER_REMOTE_PATH,
  buildServerArgs,
  buildSocketName,
  resolveServerPath,
  parseWmSizeOutput
} = require_scrcpyServer();
var {
  resolveBundledAdbDir,
  materializeAdb
} = require_adbBinary();
var { createAdbServerGate } = require_adbServer();
var {
  interpretAdbWirelessResult,
  normalizeAdbAddress,
  parseAdbMdnsServices,
  validatePairingCode,
  validateQrPairingCredentials
} = require_adbWireless();
var { createNativeMirrorServices } = require_nativeMirror();
var activeProcesses = /* @__PURE__ */ new Set();
var showSaveDialog = window.utools?.showSaveDialog?.bind(window.utools);
var showOpenDialog = window.utools?.showOpenDialog?.bind(window.utools);
var dialogs = {
  save(options) {
    if (!showSaveDialog) throw new Error("\u5F53\u524D\u73AF\u5883\u4E0D\u652F\u6301\u672C\u5730\u6587\u4EF6\u9009\u62E9");
    return showSaveDialog(options);
  },
  open(options) {
    if (!showOpenDialog) throw new Error("\u5F53\u524D\u73AF\u5883\u4E0D\u652F\u6301\u672C\u5730\u6587\u4EF6\u9009\u62E9");
    return showOpenDialog(options);
  }
};
var recordingFiles = createRecordingFiles(dialogs);
var adbCommand = null;
function getAdbCommand() {
  if (adbCommand) return adbCommand;
  adbCommand = "adb";
  if (process.platform !== "win32") return adbCommand;
  try {
    const bundledDir = resolveBundledAdbDir(__dirname);
    if (fs.existsSync(path.join(bundledDir, "adb.exe"))) {
      adbCommand = materializeAdb(bundledDir, os.tmpdir());
    }
  } catch (e) {
  }
  return adbCommand;
}
function throwIfAborted(signal) {
  if (signal && signal.aborted) {
    throw new Error("Aborted");
  }
}
var mirrorSession = null;
var mirrorStarting = false;
function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}
function stopMirrorSessionInternal() {
  const session = mirrorSession;
  if (!session) return;
  mirrorSession = null;
  if (session.onAbort && session.signal) {
    try {
      session.signal.removeEventListener("abort", session.onAbort);
    } catch (e) {
    }
  }
  try {
    session.videoSocket?.destroy();
  } catch (e) {
  }
  try {
    session.controlSocket?.destroy();
  } catch (e) {
  }
  try {
    session.serverProcess?.kill();
  } catch (e) {
  }
  activeProcesses.delete(session.serverProcess);
  if (session.port) {
    spawnAsync(getAdbCommand(), ["forward", "--remove", "tcp:" + session.port], {}, null, null);
  }
  if (session.capture) recordingFiles.end(session.capture, false);
}
async function stopMirrorSessionAndWait() {
  const session = mirrorSession;
  if (!session) return;
  const proc = session.serverProcess;
  const processClosed = proc && proc.exitCode == null && proc.signalCode == null ? new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, 2e3);
    proc.once("close", finish);
    proc.once("error", finish);
  }) : Promise.resolve();
  stopMirrorSessionInternal();
  await processClosed;
  await new Promise((resolve) => setTimeout(resolve, 120));
}
function teardownMirror(reason) {
  if (!mirrorSession) return;
  const cb = mirrorSession.onEnded;
  stopMirrorSessionInternal();
  if (typeof cb === "function") cb(reason);
}
function killAllProcesses() {
  stopMirrorSessionInternal();
  for (const proc of activeProcesses) {
    try {
      proc.kill();
    } catch (e) {
    }
  }
  activeProcesses.clear();
}
function spawnAsync(cmd, args, opts, onLog, signal, stdinInput) {
  const { waitForCloseOnAbort = false, ...spawnOptions } = opts || {};
  return new Promise((resolve) => {
    if (signal && signal.aborted) {
      return resolve({ code: -1, stdout: "", stderr: "Aborted" });
    }
    const hasStdinInput = typeof stdinInput === "string";
    const proc = spawn(cmd, args, {
      stdio: [hasStdinInput ? "pipe" : "ignore", "pipe", "pipe"],
      ...spawnOptions
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.setEncoding("utf-8");
    proc.stdout.on("data", (d) => {
      stdout += d;
    });
    proc.stderr.setEncoding("utf-8");
    proc.stderr.on("data", (d) => {
      stderr += d;
      if (onLog) onLog(d);
    });
    if (hasStdinInput && proc.stdin) {
      proc.stdin.on("error", () => {
      });
      proc.stdin.end(stdinInput, "utf-8");
    }
    activeProcesses.add(proc);
    proc.on("close", () => {
      activeProcesses.delete(proc);
    });
    proc.on("close", (code) => resolve({ code, stdout, stderr }));
    proc.on("error", (err) => {
      activeProcesses.delete(proc);
      resolve({ code: -1, stdout: "", stderr: err.message });
    });
    if (signal) {
      const onAbort = () => {
        proc.kill();
        activeProcesses.delete(proc);
        if (!waitForCloseOnAbort)
          resolve({ code: -1, stdout, stderr: "Aborted" });
      };
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener("abort", onAbort, { once: true });
        proc.on("close", () => {
          signal.removeEventListener("abort", onAbort);
        });
      }
    }
  });
}
var ensureAdbServerReady = createAdbServerGate(
  () => spawnAsync(getAdbCommand(), ["start-server"], { windowsHide: true }, null, null)
);
async function spawnAdbAsync(args, opts, onLog, signal, stdinInput) {
  const startup = await ensureAdbServerReady();
  if (startup.code !== 0) return startup;
  return spawnAsync(getAdbCommand(), args, opts, onLog, signal, stdinInput);
}
async function getAdbDevices(onLog, signal) {
  const listResult = await spawnAdbAsync(["devices"], {}, onLog, signal);
  if (listResult.code !== 0) {
    throw new Error(listResult.stderr || "adb devices failed");
  }
  const lines = listResult.stdout.trim().split("\n");
  const devices = [];
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].trim().split(/\s+/);
    if (parts.length >= 2 && parts[1] === "device") {
      devices.push(parts[0]);
    }
  }
  return devices;
}
async function getDeviceInfo(device, onLog, signal) {
  const info = {
    id: device,
    model: "",
    name: "",
    androidVersion: ""
  };
  try {
    const modelResult = await spawnAdbAsync(
      ["-s", device, "shell", "getprop ro.product.model"],
      {},
      null,
      signal
    );
    info.model = modelResult.stdout.trim();
  } catch (e) {
  }
  try {
    const nameResult = await spawnAdbAsync(
      ["-s", device, "shell", "getprop ro.product.device"],
      {},
      null,
      signal
    );
    info.name = nameResult.stdout.trim();
  } catch (e) {
  }
  try {
    const versionResult = await spawnAdbAsync(
      ["-s", device, "shell", "getprop ro.build.version.release"],
      {},
      null,
      signal
    );
    info.androidVersion = versionResult.stdout.trim();
  } catch (e) {
  }
  info.displayName = info.model || info.name || device;
  return info;
}
async function runAdbWithTimeout(args, timeoutMs = 1e4) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const result = await spawnAdbAsync(
      args,
      { windowsHide: true },
      null,
      controller.signal
    );
    return timedOut ? { code: -1, stdout: result.stdout, stderr: "\u64CD\u4F5C\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5\u8BBE\u5907\u5730\u5740\u548C\u5C40\u57DF\u7F51\u8FDE\u63A5" } : result;
  } finally {
    clearTimeout(timer);
  }
}
async function runWirelessAction(action, args, timeoutMs) {
  const result = await runAdbWithTimeout(args, timeoutMs);
  return interpretAdbWirelessResult(action, result);
}
window.services = {
  ...createNativeMirrorServices({ preloadDir: __dirname, spawn, activeProcesses, ensureAdbServerReady, getAdbCommand }),
  ...createAndroidFileDialogServices((args, signal) => spawnAdbAsync(
    args,
    { windowsHide: true, waitForCloseOnAbort: true },
    null,
    signal
  ), dialogs),
  getPreloadPath() {
    return __filename;
  },
  onMirrorWindowSizeRequest(callback) {
    if (!ipcRenderer || typeof callback !== "function") return () => {
    };
    const listener = (_event, payload) => {
      const size = parseMirrorWindowSize(payload);
      if (size) callback(size);
    };
    ipcRenderer.on("mirror-window-size", listener);
    return () => ipcRenderer.removeListener("mirror-window-size", listener);
  },
  // 区分「adb 不可用」与「无设备连接」：跑一次 adb version，供 UI 显示引导。
  async checkAdbAvailable() {
    const cmd = getAdbCommand();
    const result = await spawnAsync(cmd, ["version"], {}, null, null);
    const available = result.code === 0 && /android/i.test(result.stdout);
    return {
      code: 0,
      available,
      source: cmd === "adb" ? "path" : "bundled",
      detail: available ? result.stdout.split("\n")[0].trim() : (result.stderr || "").trim() || "adb \u4E0D\u53EF\u7528"
    };
  },
  async getConnectedDevices(onLog, signal) {
    try {
      const deviceIds = await getAdbDevices(onLog, signal);
      const devices = await Promise.all(
        deviceIds.map((id) => getDeviceInfo(id, onLog, signal))
      );
      throwIfAborted(signal);
      return { code: 0, devices };
    } catch (e) {
      return { code: 1, devices: [], error: e.message };
    }
  },
  async discoverAdbMdnsServices() {
    const result = await runAdbWithTimeout(["mdns", "services"], 8e3);
    if (result.code !== 0) {
      return {
        code: 1,
        services: [],
        warnings: [],
        error: (result.stderr || result.stdout || "mDNS \u53D1\u73B0\u5931\u8D25").trim()
      };
    }
    const parsed = parseAdbMdnsServices(result.stdout);
    return { code: 0, ...parsed };
  },
  async pairAdbDevice(address, pairingCode) {
    const parsedAddress = normalizeAdbAddress(address);
    if (!parsedAddress.ok) return { code: 1, error: parsedAddress.error };
    const parsedCode = validatePairingCode(pairingCode);
    if (!parsedCode.ok) return { code: 1, error: parsedCode.error };
    const result = await runWirelessAction(
      "pair",
      ["pair", parsedAddress.address, parsedCode.pairingCode],
      3e4
    );
    return { ...result, address: parsedAddress.address, host: parsedAddress.host };
  },
  async pairAdbQrService(serviceName, password) {
    const credentials = validateQrPairingCredentials(serviceName, password);
    if (!credentials.ok) return { code: 1, error: credentials.error };
    const result = await runWirelessAction(
      "pair",
      ["pair", credentials.serviceName, credentials.password],
      3e4
    );
    return { ...result, serviceName: credentials.serviceName };
  },
  async connectAdbDevice(address) {
    const parsedAddress = normalizeAdbAddress(address);
    if (!parsedAddress.ok) return { code: 1, error: parsedAddress.error };
    const result = await runWirelessAction(
      "connect",
      ["connect", parsedAddress.address],
      1e4
    );
    return { ...result, address: parsedAddress.address };
  },
  async disconnectAdbDevice(address) {
    const parsedAddress = normalizeAdbAddress(address);
    if (!parsedAddress.ok) return { code: 1, error: parsedAddress.error };
    const result = await runWirelessAction(
      "disconnect",
      ["disconnect", parsedAddress.address],
      1e4
    );
    return { ...result, address: parsedAddress.address };
  },
  async getDeviceScreenSize(device) {
    if (!device) return { code: 1, error: "\u672A\u6307\u5B9A\u8BBE\u5907" };
    const result = await spawnAdbAsync(
      ["-s", String(device), "shell", "wm", "size"],
      { windowsHide: true },
      null,
      AbortSignal.timeout(5e3)
    );
    if (result.code !== 0) return { code: 1, error: (result.stderr || "").trim() || "wm size \u6267\u884C\u5931\u8D25" };
    const size = parseWmSizeOutput(result.stdout);
    if (!size) return { code: 1, error: "\u65E0\u6CD5\u89E3\u6790\u8BBE\u5907\u5206\u8FA8\u7387: " + String(result.stdout || "").trim() };
    return { code: 0, ...size };
  },
  async startScreenMirror(device, options, onVideoData, onEnded, onLog, signal) {
    const log = typeof onLog === "function" ? onLog : () => {
    };
    const push = typeof onVideoData === "function" ? onVideoData : () => {
    };
    if (mirrorStarting) return { code: 1, error: "\u6295\u5C4F\u6B63\u5728\u542F\u52A8\u4E2D" };
    mirrorStarting = true;
    try {
      if (mirrorSession) await stopMirrorSessionAndWait();
      const serverPath = resolveServerPath(__dirname);
      if (!fs.existsSync(serverPath)) {
        return { code: 1, error: "\u672A\u627E\u5230 scrcpy-server: " + serverPath };
      }
      const jarSize = fs.statSync(serverPath).size;
      const realServerPath = path.join(os.tmpdir(), "scrcpy-server-" + SCRCPY_VERSION);
      if (!fs.existsSync(realServerPath) || fs.statSync(realServerPath).size !== jarSize) {
        try {
          fs.writeFileSync(realServerPath, fs.readFileSync(serverPath));
        } catch (e) {
          return { code: 1, error: "\u91CA\u653E scrcpy-server \u5230\u4E34\u65F6\u76EE\u5F55\u5931\u8D25: " + e.message };
        }
      }
      globalThis.__mirrorPushedKeys ||= /* @__PURE__ */ new Set();
      const pushKey = device + ":" + jarSize;
      if (!globalThis.__mirrorPushedKeys.has(pushKey)) {
        log("[mirror] pushing scrcpy-server...\n");
        const pushResult = await spawnAdbAsync(
          ["-s", device, "push", realServerPath, SCRCPY_SERVER_REMOTE_PATH],
          {},
          log,
          signal
        );
        if (pushResult.code !== 0) {
          return { code: 1, error: "push scrcpy-server \u5931\u8D25: " + (pushResult.stderr || "").trim() };
        }
        globalThis.__mirrorPushedKeys.add(pushKey);
      }
      const scid = Math.floor(Math.random() * 2147483648);
      const socketName = buildSocketName(scid);
      const port = await findFreePort();
      const fwd = await spawnAdbAsync(
        ["-s", device, "forward", "tcp:" + port, "localabstract:" + socketName],
        {},
        log,
        signal
      );
      if (fwd.code !== 0) {
        return { code: 1, error: "adb forward \u5931\u8D25: " + (fwd.stderr || "").trim() };
      }
      const args = buildServerArgs({ ...options || {}, scid });
      const serverProcess = spawn(
        getAdbCommand(),
        [
          "-s",
          device,
          "shell",
          "CLASSPATH=" + SCRCPY_SERVER_REMOTE_PATH,
          "app_process",
          "/",
          "com.genymobile.scrcpy.Server",
          ...args
        ],
        { stdio: ["ignore", "pipe", "pipe"], windowsHide: true }
      );
      activeProcesses.add(serverProcess);
      let serverErr = "";
      serverProcess.stdout.setEncoding("utf8");
      serverProcess.stderr.setEncoding("utf8");
      serverProcess.stdout.on("data", (d) => {
        serverErr += d;
        log(d);
      });
      serverProcess.stderr.on("data", (d) => {
        serverErr += d;
        log(d);
      });
      serverProcess.on("error", () => {
        activeProcesses.delete(serverProcess);
      });
      const connectSocket = () => new Promise((resolve, reject) => {
        const sock = net.connect(port, "127.0.0.1");
        const timer = setTimeout(() => {
          sock.destroy();
          reject(new Error("connect timeout"));
        }, 1e4);
        sock.once("connect", () => {
          clearTimeout(timer);
          resolve(sock);
        });
        sock.once("error", (e) => {
          clearTimeout(timer);
          reject(e);
        });
      });
      const connectServerSockets = async () => {
        for (let i = 0; i < 40; i++) {
          let video, control;
          const pendingVideoChunks = [];
          const collectVideo = (chunk) => pendingVideoChunks.push(chunk);
          try {
            video = await connectSocket();
            video.on("data", collectVideo);
          } catch (e) {
            try {
              video?.destroy();
            } catch (x) {
            }
            await new Promise((r) => setTimeout(r, 150));
            continue;
          }
          const verdict = await new Promise((resolve) => {
            let done = false;
            const fin = (v) => {
              if (done) return;
              done = true;
              clearTimeout(timer);
              video.off("data", onReady);
              video.off("close", onClosed);
              video.off("error", onClosed);
              resolve(v);
            };
            const timer = setTimeout(() => fin("timeout"), 1500);
            const onReady = () => fin("ready");
            const onClosed = () => fin("closed");
            video.once("data", onReady);
            video.once("close", onClosed);
            video.once("error", onClosed);
            if (pendingVideoChunks.length) fin("ready");
          });
          if (verdict !== "ready") {
            try {
              video.destroy();
            } catch (x) {
            }
            await new Promise((r) => setTimeout(r, 120));
            continue;
          }
          try {
            control = await connectSocket();
            control.setNoDelay(true);
            control.on("data", () => {
            });
          } catch (e) {
            try {
              video.destroy();
            } catch (x) {
            }
            try {
              control?.destroy();
            } catch (x) {
            }
            await new Promise((r) => setTimeout(r, 120));
            continue;
          }
          const forwardVideo = (chunk) => {
            push(new Uint8Array(chunk));
            const capture = mirrorSession?.videoSocket === video ? mirrorSession.capture : null;
            if (capture && !capture.stream.destroyed) capture.stream.write(chunk);
          };
          video.off("data", collectVideo);
          for (const chunk of pendingVideoChunks) forwardVideo(chunk);
          video.on("data", forwardVideo);
          return { videoSocket: video, controlSocket: control };
        }
        throw new Error("connect retries exhausted");
      };
      let videoSocket, controlSocket;
      try {
        ({ videoSocket, controlSocket } = await connectServerSockets());
      } catch (e) {
        try {
          videoSocket?.destroy();
        } catch (x) {
        }
        serverProcess.kill();
        activeProcesses.delete(serverProcess);
        spawnAsync(getAdbCommand(), ["forward", "--remove", "tcp:" + port], {}, null, null);
        const detail = serverErr.trim().split("\n").pop();
        return { code: 1, error: "\u8FDE\u63A5 scrcpy \u5931\u8D25: " + e.message + (detail ? "\uFF1B" + detail : "") };
      }
      mirrorSession = {
        device,
        port,
        serverProcess,
        videoSocket,
        controlSocket,
        onEnded,
        screenPoweredOff: false,
        capture: null,
        onAbort: null,
        signal: null
      };
      const session = mirrorSession;
      serverProcess.on("close", () => {
        activeProcesses.delete(serverProcess);
        if (mirrorSession === session) {
          teardownMirror("server-exited" + (serverErr ? ": " + serverErr.trim().split("\n").pop() : ""));
        }
      });
      videoSocket.once("close", () => {
        if (mirrorSession === session) teardownMirror("video-socket-closed");
      });
      controlSocket.once("close", () => {
        if (mirrorSession === session) teardownMirror("control-socket-closed");
      });
      if (signal) {
        const onAbort = () => {
          if (mirrorSession === session) stopMirrorSessionInternal();
        };
        if (signal.aborted) {
          onAbort();
          return { code: 1, error: "\u5DF2\u53D6\u6D88" };
        }
        signal.addEventListener("abort", onAbort, { once: true });
        session.onAbort = onAbort;
        session.signal = signal;
      }
      log("[mirror] session established on port " + port + "\n");
      return { code: 0, port };
    } finally {
      mirrorStarting = false;
    }
  },
  sendMirrorControl(u8) {
    const session = mirrorSession;
    if (!session) return false;
    if (u8 && u8[0] === 10 && u8.length === 2) session.screenPoweredOff = u8[1] === 0;
    const sock = session.controlSocket;
    if (!sock || sock.destroyed) return false;
    return sock.write(Buffer.from(u8));
  },
  async stopScreenMirror() {
    const session = mirrorSession;
    if (session?.screenPoweredOff) {
      const powerOn = Uint8Array.of(10, 1);
      await new Promise((resolve) => {
        let settled = false;
        const fin = () => {
          if (!settled) {
            settled = true;
            resolve();
          }
        };
        setTimeout(fin, 500);
        try {
          session.controlSocket?.write(Buffer.from(powerOn), fin);
        } catch (e) {
          fin();
        }
      });
    }
    if (mirrorSession === session) await stopMirrorSessionAndWait();
    return { code: 0 };
  },
  startMirrorRecording() {
    const session = mirrorSession;
    if (!session) return { code: 1, error: "\u6295\u5C4F\u672A\u542F\u52A8" };
    if (session.capture) return { code: 1, error: "\u5DF2\u5728\u5F55\u5236\u4E2D" };
    try {
      const capture = recordingFiles.begin();
      session.capture = capture;
      return { code: 0, id: capture.id, path: capture.file };
    } catch (err) {
      return { code: 1, error: err.message || String(err) };
    }
  },
  async stopMirrorRecording(id) {
    const session = mirrorSession;
    const capture = session?.capture;
    if (!capture || capture.id !== id) return { code: 1, error: "\u672A\u5728\u5F55\u5236" };
    session.capture = null;
    await recordingFiles.end(capture);
    return { code: 0 };
  },
  saveMirrorRecording(bytes, locale) {
    return recordingFiles.save(bytes, locale);
  },
  discardMirrorRecording(id) {
    return recordingFiles.discard(id);
  },
  killAll() {
    killAllProcesses();
  }
};
