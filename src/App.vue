<script lang="ts" setup>
import { onBeforeUnmount, onMounted, ref } from "vue";
import ScreenMirror from "./ScreenMirror/index.vue";

const query = new URLSearchParams(window.location.search);
const isMirrorWindow = query.get("view") === "screenMirror";
const mirrorDevice = query.get("device") || "";
const route = ref(isMirrorWindow ? "screenMirror" : "");
const cleanupMirrorWindow = () => window.services?.killAll?.();

onMounted(() => {
    window.addEventListener("beforeunload", cleanupMirrorWindow);
    if (isMirrorWindow) {
        return;
    }
    if (!window.utools) {
        // 纯浏览器开发预览：直接渲染功能视图
        route.value = "screenMirror";
        return;
    }
    window.utools.onPluginEnter((action) => {
        route.value = action.code;
    });
    window.utools.onPluginOut((isKill) => {
        if (!isKill) return;
        // 退出插件时终止 adb 子进程并断开投屏会话。
        if (window.services && window.services.killAll) {
            window.services.killAll();
        }
        route.value = "";
    });
});
onBeforeUnmount(() => window.removeEventListener("beforeunload", cleanupMirrorWindow));
</script>

<template>
    <ScreenMirror
        v-if="route === 'screenMirror'"
        :standalone="isMirrorWindow"
        :initial-device="mirrorDevice"
    />
</template>
