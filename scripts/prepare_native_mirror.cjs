const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const Zip = require("adm-zip");
const { NATIVE_MIRROR_RELEASE, NATIVE_MIRROR_FILES } = require("../src/preload/nativeMirror.cjs");

const SHA256 = "b12a2c4ee8be317422451fc7dcf8ee20a71b5ea7ef9ad73ddd825a25316227a5";
const root = path.join(__dirname, "..");
const archiveName = `${NATIVE_MIRROR_RELEASE}.zip`;
const archivePath = path.join(root, "release", archiveName);
const directory = path.join(root, "public", "bin", "scrcpy-native", NATIVE_MIRROR_RELEASE);

async function prepare()
{
    if (process.platform !== "win32" || process.arch !== "x64")
        return;
    const installed = await Promise.allSettled(NATIVE_MIRROR_FILES.map((file) => fs.access(path.join(directory, file))));
    if (installed.every((result) => result.status === "fulfilled"))
        return;

    let archive = await fs.readFile(archivePath).catch((error) => {
        if (error.code !== "ENOENT")
            throw error;
        return null;
    });
    if (!archive) {
        const version = NATIVE_MIRROR_RELEASE.split("-v").at(-1);
        const url = `https://github.com/Genymobile/scrcpy/releases/download/v${version}/${archiveName}`;
        const response = await fetch(url, { signal : AbortSignal.timeout(90000) });
        if (!response.ok)
            throw new Error(`HTTP ${response.status} from ${url}`);
        archive = Buffer.from(await response.arrayBuffer());
    }
    if (createHash("sha256").update(archive).digest("hex") !== SHA256)
        throw new Error(`${archiveName} SHA-256 mismatch`);

    const zip = new Zip(archive);
    const files = NATIVE_MIRROR_FILES.map((file) => {
        const entry = zip.getEntry(`${NATIVE_MIRROR_RELEASE}/${file}`);
        if (!entry || entry.isDirectory)
            throw new Error(`${file} missing from ${archiveName}`);
        return [file, entry.getData()];
    });
    await fs.mkdir(directory, { recursive : true });
    await Promise.all(files.map(([file, bytes]) => fs.writeFile(path.join(directory, file), bytes)));
    console.log(`Prepared ${NATIVE_MIRROR_RELEASE} for native Android mirroring`);
}

prepare().catch((error) => {
    console.error(`Native mirror setup failed: ${error.message}. Offline archive: ${archivePath}`);
    process.exitCode = 1;
});
