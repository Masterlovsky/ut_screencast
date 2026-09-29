<script setup>
import { t, localizeError } from "../i18n.js";
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import AndroidFileThumbnail from "./AndroidFileThumbnail.vue";

const props = defineProps({ device: { type: String, required: true } });
const locations = [
    ["内部存储", "/sdcard"], ["相机", "/sdcard/DCIM"],
    ["图片", "/sdcard/Pictures"], ["下载", "/sdcard/Download"],
    ["文档", "/sdcard/Documents"],
];
const directory = ref("/sdcard");
const entries = ref([]);
const loading = ref(false);
const error = ref("");
const downloading = ref("");
const savedPath = ref("");
const notice = ref("");
const filter = ref("");
const showThumbnails = ref(false);
const selectedPaths = ref(new Set());
const batchFailures = ref([]);
const batchProgress = ref(null);
const visibleEntries = computed(() => entries.value.filter(entry => entry.name.toLocaleLowerCase().includes(filter.value.toLocaleLowerCase())));
const visibleFiles = computed(() => visibleEntries.value.filter(entry => !entry.isDirectory));
const selectedVisibleCount = computed(() => visibleFiles.value.filter(entry => selectedPaths.value.has(entry.path)).length);
const allVisibleSelected = computed(() => visibleFiles.value.length > 0 && selectedVisibleCount.value === visibleFiles.value.length);

function toggleFile(path, checked) {
    if (checked) selectedPaths.value.add(path);
    else selectedPaths.value.delete(path);
}

function selectVisible(checked) {
    for (const entry of visibleFiles.value) toggleFile(entry.path, checked);
}
let listController;
let downloadController;
let previewController;
const previewDialog = ref(null);
const previewEntry = ref(null);
const preview = ref(null);
const previewLoading = ref(false);
const previewError = ref("");
const originalSize = ref(false);
const imageDimensions = ref("");
const imageEntries = computed(() => visibleEntries.value.filter(entry => entry.previewKind === "image"));
const imageIndex = computed(() => imageEntries.value.findIndex(entry => entry.path === previewEntry.value?.path));

function closePreview() {
    previewController?.abort();
    previewDialog.value?.close();
    previewEntry.value = null;
    preview.value = null;
}

async function openPreview(entry) {
    previewController?.abort();
    const controller = new AbortController();
    previewController = controller;
    previewEntry.value = entry;
    preview.value = null;
    previewError.value = "";
    previewLoading.value = true;
    originalSize.value = false;
    imageDimensions.value = "";
    await nextTick();
    if (controller.signal.aborted) return;
    if (!previewDialog.value.open) previewDialog.value.showModal();
    try {
        const result = await window.services.previewAndroidFile(props.device, entry.path, controller.signal);
        if (!controller.signal.aborted) preview.value = result;
    } catch (err) {
        if (!controller.signal.aborted) previewError.value = localizeError(err.message || String(err));
    } finally {
        if (previewController === controller) previewLoading.value = false;
    }
}

function stepImage(offset) {
    const entry = imageEntries.value[imageIndex.value + offset];
    if (entry) openPreview(entry);
}

function imageLoaded(event) {
    imageDimensions.value = `${event.target.naturalWidth} × ${event.target.naturalHeight}`;
}

async function browse(target = directory.value) {
    if (downloading.value) return;
    closePreview();
    listController?.abort();
    const controller = new AbortController();
    listController = controller;
    loading.value = true;
    error.value = "";
    try {
        const result = await window.services.listAndroidFiles(props.device, target, controller.signal);
        if (controller.signal.aborted) return;
        directory.value = result.path;
        entries.value = result.entries;
        selectedPaths.value = new Set();
        filter.value = "";
    } catch (err) {
        if (!controller.signal.aborted) error.value = localizeError(err.message || String(err));
    } finally {
        if (listController === controller) loading.value = false;
    }
}

function parent() {
    browse(directory.value.slice(0, directory.value.lastIndexOf("/")) || "/sdcard");
}

function revealDownload() {
    window.utools.shellShowItemInFolder(savedPath.value);
}

async function download(entry) {
    if (downloading.value) return;
    const controller = new AbortController();
    downloadController = controller;
    downloading.value = entry.name;
    error.value = "";
    notice.value = "";
    savedPath.value = "";
    batchFailures.value = [];
    batchProgress.value = null;
    try {
        // Android names may contain characters Windows cannot save.
        let name = entry.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "") || "download";
        if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = "_" + name;
        const destination = await window.utools.showSaveDialog({ title: t("下载手机文件"), defaultPath: name });
        if (!destination || controller.signal.aborted) return;
        const result = await window.services.downloadAndroidFile(props.device, entry.path, destination, controller.signal);
        if (!controller.signal.aborted) {
            savedPath.value = result.path;
            notice.value = t("下载完成");
        }
    } catch (err) {
        if (downloadController !== controller) return;
        if (controller.signal.aborted) notice.value = t("下载已取消");
        else error.value = localizeError(err.message || String(err));
    } finally {
        if (downloadController === controller) downloading.value = "";
    }
}

async function downloadSelected() {
    if (downloading.value || !selectedPaths.value.size) return;
    const paths = [...selectedPaths.value];
    const device = props.device;
    const controller = new AbortController();
    downloadController = controller;
    downloading.value = t("选择保存目录…");
    error.value = "";
    notice.value = "";
    savedPath.value = "";
    batchFailures.value = [];
    batchProgress.value = null;
    try {
        const directories = await window.utools.showOpenDialog({ title: t("选择批量下载保存目录"), properties: ["openDirectory", "createDirectory"] });
        if (!directories?.[0] || controller.signal.aborted) return;
        const result = await window.services.downloadAndroidFiles(device, paths, directories[0], progress => {
            if (controller.signal.aborted || props.device !== device) return;
            batchProgress.value = progress;
            downloading.value = progress.name || t("正在保存文件…");
        }, controller.signal);
        if (props.device !== device) return;
        for (const item of result.successes) selectedPaths.value.delete(item.source);
        savedPath.value = result.successes[0]?.path || "";
        batchFailures.value = result.failures;
        const remaining = result.total - result.successes.length - result.failures.length;
        notice.value = `${t(result.cancelled ? '已取消' : '批量下载完成')}: ${t('成功')} ${result.successes.length}, ${t('失败')} ${result.failures.length}${remaining ? `, ${t('未完成')} ${remaining}` : ''}`;
    } catch (err) {
        if (props.device !== device) return;
        if (controller.signal.aborted) notice.value = t("批量下载已取消");
        else error.value = localizeError(err.message || String(err));
    } finally {
        if (downloadController === controller) {
            downloading.value = "";
            batchProgress.value = null;
        }
    }
}

watch(() => props.device, () => {
    downloadController?.abort();
    downloadController = null;
    downloading.value = "";
    selectedPaths.value = new Set();
    batchFailures.value = [];
    batchProgress.value = null;
    savedPath.value = "";
    notice.value = "";
    entries.value = [];
    directory.value = "/sdcard";
    browse();
}, { immediate: true });
onBeforeUnmount(() => {
    closePreview();
    listController?.abort();
    downloadController?.abort();
});
</script>

<template>
    <section class="phone-files" :aria-label="t('手机文件')">
        <div class="locations">
            <button v-for="[label, path] in locations" :key="path" type="button"
                :class="{ active: directory === path }" :disabled="loading || !!downloading" @click="browse(path)">{{ t(label) }}</button>
        </div>
        <p class="current-path" :title="directory">{{ directory }}</p>
        <div class="file-actions">
            <button type="button" :disabled="loading || !!downloading || directory === '/sdcard'" @click="parent">{{ t('上一级') }}</button>
            <button type="button" :disabled="loading || !!downloading" @click="browse()">{{ t('刷新') }}</button>
        </div>
        <input v-model="filter" class="text-input" :aria-label="t('筛选当前目录')" :placeholder="t('筛选当前目录')" />
        <label class="selection-label"><input v-model="showThumbnails" type="checkbox" role="switch" />{{ t('显示图片缩略图') }}</label>
        <div class="batch-toolbar">
            <label class="selection-label"><input type="checkbox" :checked="allVisibleSelected"
                :indeterminate="selectedVisibleCount > 0 && !allVisibleSelected" :disabled="loading || !!downloading || !visibleFiles.length"
                @change="selectVisible($event.target.checked)" />{{ t('全选当前列表') }}</label>
            <span class="file-note">{{ t('已选') }} {{ selectedPaths.size }} {{ t('个文件') }}</span>
            <div class="file-actions">
                <button type="button" :disabled="loading || !!downloading || !selectedPaths.size" @click="downloadSelected">{{ t('批量下载') }}</button>
                <button type="button" :disabled="!!downloading || !selectedPaths.size" @click="selectedPaths.clear()">{{ t('清空') }}</button>
            </div>
        </div>
        <p v-if="loading" class="file-note" role="status">{{ t('正在读取文件…') }}</p>
        <ul v-else class="file-list">
            <li v-for="entry in visibleEntries" :key="entry.path">
                <button v-if="entry.isDirectory" class="file-directory" type="button" :title="entry.name"
                    :disabled="!!downloading" @click="browse(entry.path)"><span aria-hidden="true">📁</span><span>{{ entry.name }}</span><span aria-hidden="true">›</span></button>
                <template v-else>
                    <input class="file-checkbox" type="checkbox" :checked="selectedPaths.has(entry.path)" :disabled="!!downloading"
                        :aria-label="`${t('选择')} ${entry.name}`" @change="toggleFile(entry.path, $event.target.checked)" />
                    <button v-if="entry.previewKind" class="file-name preview-link" type="button" :title="`${t('预览')} ${entry.name}`"
                        :aria-label="`${t('预览')} ${entry.name}`" @click="openPreview(entry)">
                        <AndroidFileThumbnail v-if="showThumbnails && entry.previewKind === 'image'" :key="`${device}:${entry.path}`" :device="device" :path="entry.path" :name="entry.name" />
                        <span v-else aria-hidden="true">{{ entry.previewKind === 'image' ? '▧' : '▤' }}</span> {{ entry.name }}
                        <small>{{ t('点击预览') }}</small>
                    </button>
                    <span v-else class="file-name" :title="entry.name">{{ entry.name }}</span>
                    <button type="button" :disabled="!!downloading" :aria-label="`${t('下载')} ${entry.name}`" @click="download(entry)">{{ t('下载') }}</button>
                </template>
            </li>
            <li v-if="!visibleEntries.length" class="file-note">{{ t(filter ? '没有匹配的文件' : '此目录为空') }}</li>
        </ul>
        <div v-if="downloading" class="download-state" role="status">
            <template v-if="batchProgress">
                <span>{{ t('已处理') }} {{ batchProgress.completed }} / {{ batchProgress.total }}</span>
                <progress :value="batchProgress.completed" :max="batchProgress.total" :aria-label="t('批量下载进度')"></progress>
            </template>
            <span>{{ t('正在准备或下载：') }} {{ downloading }}</span>
            <button type="button" @click="downloadController?.abort()">{{ t('取消下载') }}</button>
        </div>
        <p v-if="error" class="file-error" role="alert">{{ error }}</p>
        <div v-if="notice" class="file-note" role="status">{{ notice }}</div>
        <details v-if="batchFailures.length" class="batch-failures">
            <summary>{{ t('失败文件') }} ({{ batchFailures.length }})</summary>
            <p v-for="failure in batchFailures" :key="failure.source">{{ failure.source.split('/').pop() }}：{{ localizeError(failure.error) }}</p>
        </details>
        <button v-if="savedPath" type="button" :title="savedPath" @click="revealDownload">{{ t('打开所在文件夹') }}</button>
        <p class="file-note">{{ t('点击图片或文本文件名可预览；其他格式请下载后打开。仅显示可访问的共享存储文件。') }}</p>
        <Teleport to="body">
            <dialog ref="previewDialog" class="file-preview-dialog" aria-labelledby="file-preview-title" @cancel.prevent="closePreview"
                @click="($event.target === previewDialog) && closePreview()"
                @keydown.left="previewEntry?.previewKind === 'image' && stepImage(-1)"
                @keydown.right="previewEntry?.previewKind === 'image' && stepImage(1)">
                <div class="preview-layout">
                    <header class="preview-header">
                        <div><strong id="file-preview-title">{{ previewEntry?.name }}</strong><span>{{ imageDimensions }}</span></div>
                        <button type="button" @click="closePreview" autofocus>{{ t('关闭') }}</button>
                    </header>
                    <div class="preview-body" :class="{ 'original-size': originalSize }" :aria-busy="previewLoading">
                        <p v-if="previewLoading" role="status">{{ t('正在读取文件…') }}</p>
                        <div v-else-if="previewError" class="preview-failure" role="alert">
                            <p>{{ previewError }}</p><button type="button" @click="openPreview(previewEntry)">{{ t('重试') }}</button>
                        </div>
                        <img v-else-if="preview?.kind === 'image'" :src="preview.dataUrl" :alt="previewEntry?.name"
                            @load="imageLoaded" @error="previewError = t('无法解码这张图片，请下载后使用本地应用打开')" />
                        <pre v-else-if="preview?.kind === 'text'">{{ preview.text || t('（空文件）') }}</pre>
                    </div>
                    <footer class="preview-footer">
                        <div v-if="previewEntry?.previewKind === 'image'" class="preview-buttons">
                            <button type="button" :disabled="imageIndex <= 0" @click="stepImage(-1)">{{ t('上一张') }}</button>
                            <span>{{ imageIndex + 1 }} / {{ imageEntries.length }}</span>
                            <button type="button" :disabled="imageIndex >= imageEntries.length - 1" @click="stepImage(1)">{{ t('下一张') }}</button>
                            <button type="button" :disabled="!preview || !!previewError" @click="originalSize = !originalSize">{{ t(originalSize ? '适应窗口' : '原尺寸') }}</button>
                        </div>
                        <p v-if="preview?.truncated" class="file-note">{{ t('仅显示前 256 KB，下载可查看完整内容。文本按 UTF-8 解码。') }}</p>
                        <div class="preview-buttons">
                            <button type="button" :disabled="!!downloading || !previewEntry" @click="download(previewEntry)">{{ t(downloading ? '下载中…' : '下载此文件') }}</button>
                            <button v-if="downloading" type="button" @click="downloadController?.abort()">{{ t('取消下载') }}</button>
                            <button v-if="savedPath" type="button" @click="revealDownload">{{ t('打开所在文件夹') }}</button>
                            <span role="status">{{ notice }}</span>
                        </div>
                        <p v-if="error" class="file-error" role="alert">{{ error }}</p>
                    </footer>
                </div>
            </dialog>
        </Teleport>
    </section>
</template>

<style scoped>
.phone-files { display: flex; flex-direction: column; gap: 10px; min-width: 0; font-size: 12px; }
button { border: 1px solid #364657; border-radius: 5px; background: #202e3c; color: #e7edf4; padding: 6px 8px; cursor: pointer; font: inherit; }
button:hover:not(:disabled), button.active { background: #2c4763; border-color: #5687b5; }
button:disabled { opacity: .45; cursor: default; }
.locations, .file-actions { display: flex; flex-wrap: wrap; gap: 5px; }
.selection-label { display: flex; align-items: center; gap: 6px; cursor: pointer; }
.selection-label input, .file-checkbox { width: 14px; height: 14px; margin: 0; flex-shrink: 0; accent-color: #64b5ff; }
.batch-toolbar { display: flex; flex-direction: column; gap: 7px; padding: 9px 0; border-block: 1px solid #283544; }
.batch-failures { color: #ffb0b0; overflow-wrap: anywhere; }
.download-state progress { width: 100%; }
.current-path { margin: 0; overflow-wrap: anywhere; color: #b6cde2; }
.phone-files .text-input { width: 100%; min-width: 0; box-sizing: border-box; }
.file-list { list-style: none; padding: 0; margin: 0; max-height: 380px; overflow-y: auto; }
.file-list li { display: flex; align-items: center; gap: 6px; padding: 7px 0; border-bottom: 1px solid #283544; }
.file-name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.file-list li > button:not(.file-directory) { flex-shrink: 0; }
.file-directory { display: flex; align-items: center; gap: 6px; text-align: left; width: 100%; border: 0; background: transparent; padding: 3px 0; }
.file-directory span:nth-child(2) { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.file-note { margin: 0; color: #a9b8c8; line-height: 1.6; }
.file-error { margin: 0; color: #ff9e9e; overflow-wrap: anywhere; }
.download-state { display: flex; flex-direction: column; gap: 8px; overflow-wrap: anywhere; color: #91cbff; }
.file-list .preview-link { flex-shrink: 1; padding: 2px 0; text-align: left; border: none; background: transparent; color: #b8dcff; }
.preview-link small { display: block; margin-top: 3px; color: #8aa9c5; font-size: 10px; }
.file-preview-dialog { width: min(1000px, 92vw); height: min(820px, 90vh); max-width: 92vw; max-height: 90vh; padding: 0; border: 1px solid #40546b; border-radius: 12px; background: #151d26; color: #e7edf4; box-shadow: 0 20px 70px #0008; font-size: 13px; }
.file-preview-dialog::backdrop { background: #060b12cc; }
.preview-layout { display: flex; flex-direction: column; height: 100%; }
.preview-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 18px; border-bottom: 1px solid #2c3b4c; }
.preview-header div { min-width: 0; }
.preview-header strong { display: block; overflow-wrap: anywhere; }
.preview-header span { display: block; margin-top: 4px; color: #a9b8c8; }
.preview-header button { flex-shrink: 0; }
.preview-body { flex: 1; min-height: 0; overflow: auto; display: flex; align-items: center; justify-content: center; padding: 12px; background: #0c1118; }
.preview-body img { display: block; max-width: 100%; max-height: 100%; object-fit: contain; }
.preview-body.original-size { display: block; }
.preview-body.original-size img { max-width: none; max-height: none; margin: auto; }
.preview-body pre { align-self: stretch; flex: 1; margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font: 13px/1.6 Consolas, monospace; }
.preview-failure { text-align: center; overflow-wrap: anywhere; color: #ffb0b0; }
.preview-footer { display: flex; flex-direction: column; gap: 8px; padding: 12px 18px; border-top: 1px solid #2c3b4c; }
.preview-buttons { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
</style>
