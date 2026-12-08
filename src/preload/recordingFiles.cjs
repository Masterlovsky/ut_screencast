const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { types } = require("node:util");
const { getOutputFile, stageOutput, verifyOutputFile } = require("./localOutput.cjs");

const fileTypeBoxes = new Set(["ftyp", "moov", "mdat", "free", "skip", "wide"]);

function readBoxes(data, start, end) {
    const boxes = [];
    for (let offset = start; offset < end;) {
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
    if (boxes?.[0]?.type !== "ftyp" || boxes.some(box => !fileTypeBoxes.has(box.type))) return false;
    const [ftyp] = boxes;
    if (ftyp.end - ftyp.start < 8 || (ftyp.end - ftyp.start) % 4 !== 0
        || !/^(?:isom|iso[2-9]|mp4[12]|avc1)$/.test(data.toString("latin1", ftyp.start, ftyp.start + 4))) return false;
    const one = (list, type) => {
        const matches = list?.filter(box => box.type === type);
        return matches?.length === 1 ? matches[0] : undefined;
    };
    const children = box => box && readBoxes(data, box.start, box.end);
    const movie = children(one(boxes, "moov"));
    const mediaData = one(boxes, "mdat");
    if (!one(boxes, "ftyp") || !mediaData || mediaData.start === mediaData.end || !one(movie, "mvhd")) return false;
    const track = children(one(movie, "trak"));
    const media = children(one(track, "mdia"));
    const handler = one(media, "hdlr");
    if (!handler || handler.end - handler.start < 12
        || data.toString("latin1", handler.start + 8, handler.start + 12) !== "vide") return false;
    const mediaInfo = children(one(media, "minf"));
    const table = children(one(mediaInfo, "stbl"));
    const description = one(table, "stsd");
    if (!description || description.end - description.start < 8 || data.readUInt32BE(description.start + 4) !== 1) return false;
    const sampleEntries = readBoxes(data, description.start + 8, description.end);
    return sampleEntries?.length === 1 && one(sampleEntries, "avc1") !== undefined;
}

function createRecordingFiles(dialogs) {
    const captures = new Map();

    function begin() {
        const id = randomUUID();
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "softbus-mirror-"));
        const file = path.join(directory, "recording.h264");
        const stream = fs.createWriteStream(file, { flags: "wx", mode: 0o600 });
        const capture = { id, file, stream, closing: false };
        capture.closed = new Promise(resolve => {
            stream.on("error", () => {});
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
            if (!capture?.closing) return { code: 1, error: "录像临时文件无效" };
            try {
                await capture.closed;
                await fs.promises.rm(capture.file, { force: true });
                await fs.promises.rmdir(path.dirname(capture.file));
                captures.delete(id);
                return { code: 0 };
            } catch (err) {
                return { code: 1, error: err.message };
            }
        },
        async save(bytes, locale) {
            try {
                if (!types.isUint8Array(bytes)) throw new Error("录像内容不是有效的 MP4 文件");
                const data = Buffer.from(new Uint8Array(bytes).buffer);
                if (!isMirrorMp4(data)) throw new Error("录像内容不是有效的 MP4 文件");
                const selected = await dialogs.save({
                    title: locale === "zh-CN" ? "保存投屏录像" : "Save mirror recording",
                    defaultPath: `screen-mirror-${new Date().toISOString().replace(/[:.]/g, "-")}.mp4`,
                    filters: [{ name: "MP4", extensions: ["mp4"] }],
                    properties: ["showOverwriteConfirmation"],
                });
                if (selected == null) return { code: 0, cancelled: true };
                const destination = await getOutputFile(selected, "recording");
                await verifyOutputFile(destination);
                await stageOutput(destination.directory, async staged => {
                    await fs.promises.writeFile(staged, data, { flag: "wx", mode: 0o600 });
                    await verifyOutputFile(destination);
                    await fs.promises.rename(staged, destination.path);
                });
                return { code: 0 };
            } catch (err) {
                return { code: 1, error: err.message || String(err) };
            }
        },
    };
}

module.exports = { createRecordingFiles };
