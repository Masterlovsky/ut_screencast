<script setup>
import { t, localizeError } from "../i18n.js";
import { onBeforeUnmount, onMounted, ref } from "vue";
import { enqueueThumbnail } from "../utils/thumbnailQueue.js";
const props = defineProps({ device: String, path: String, name: String });
const host = ref(null);
const thumbnail = ref("");
const error = ref("");
let observer;
let controller;

async function load() {
    if (thumbnail.value || error.value || controller) return;
    const current = new AbortController();
    controller = current;
    try {
        const dataUrl = await enqueueThumbnail(async () => {
            if (current.signal.aborted) throw new Error("Cancelled");
            const result = await window.services.previewAndroidFile(props.device, props.path, current.signal);
            if (current.signal.aborted) throw new Error("Cancelled");
            const image = new Image();
            image.src = result.dataUrl;
            try {
                await image.decode();
                if (current.signal.aborted) throw new Error("Cancelled");
                const scale = Math.min(1, 112 / Math.max(image.naturalWidth, image.naturalHeight));
                const canvas = document.createElement("canvas");
                canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
                canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
                canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
                return canvas.toDataURL("image/png");
            } finally { image.src = ""; }
        }, current.signal);
        if (!current.signal.aborted) thumbnail.value = dataUrl;
    } catch (err) {
        if (!current.signal.aborted) error.value = localizeError(err.message) || t("缩略图不可用");
    } finally {
        if (controller === current) controller = null;
    }
}

onMounted(() => {
    observer = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting) load();
        else { controller?.abort(); controller = null; }
    }, { root: host.value.closest(".file-list") });
    observer.observe(host.value);
});
onBeforeUnmount(() => { observer?.disconnect(); controller?.abort(); });
</script>

<template>
    <span ref="host" class="thumbnail" :title="error || name">
        <img v-if="thumbnail" :src="thumbnail" :alt="name" />
        <span v-else aria-hidden="true">{{ error ? '▧' : '…' }}</span>
    </span>
</template>

<style scoped>
.thumbnail { display: flex; align-items: center; justify-content: center; width: 56px; height: 56px; margin-bottom: 5px; border-radius: 5px; background: #0c1118; overflow: hidden; color: #8aa9c5; }
.thumbnail img { max-width: 100%; max-height: 100%; object-fit: contain; }
</style>
