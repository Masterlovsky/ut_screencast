<script lang="ts" setup>
import { computed, nextTick, ref, watch } from "vue";
import { t } from "../i18n.js";

const props = withDefaults(
    defineProps<{
        content: string;
        status?: string;
        maxHeight?: string;
    }>(),
    { status: "idle" },
);

const emit = defineEmits<{
    clear: [];
}>();

const logRef = ref<HTMLElement | null>(null);
const expanded = ref(false);

const lineCount = computed(() => {
    if (!props.content) return 0;
    return props.content.split(/\r?\n/).length;
});

watch(
    () => props.status,
    (status) => {
        if (status === "running" || status === "error") expanded.value = true;
        if (status === "success") expanded.value = false;
    },
    { immediate: true },
);

watch(
    () => props.content,
    () => {
        if (!expanded.value) return;
        nextTick(() => {
            if (logRef.value) {
                logRef.value.scrollTop = logRef.value.scrollHeight;
            }
        });
    },
);

const copyLog = () => {
    if (!props.content) return;
    if (window.utools?.copyText) {
        window.utools.copyText(props.content);
        window.utools.showNotification?.(t("日志已复制"));
        return;
    }
    navigator.clipboard?.writeText(props.content);
};
</script>

<template>
    <section v-if="content" class="log-panel">
        <div class="log-toolbar">
            <button
                class="log-toggle"
                type="button"
                :aria-expanded="expanded"
                @click="expanded = !expanded"
            >
                <span class="chevron" :class="{ expanded }" aria-hidden="true"
                    >›</span
                >
                <span>{{ t('执行日志') }}</span>
                <span class="log-count">{{ lineCount }} {{ t('行') }}</span>
            </button>
            <div class="log-actions">
                <button type="button" @click="copyLog">{{ t('复制') }}</button>
                <button type="button" @click="emit('clear')">{{ t('清空') }}</button>
            </div>
        </div>
        <pre
            v-show="expanded"
            ref="logRef"
            class="log-content"
            :style="maxHeight ? { maxHeight } : undefined"
        >{{ content }}</pre>
    </section>
</template>

<style scoped>
.log-panel {
    min-height: 0;
    overflow: hidden;
    border: 1px solid var(--border-default);
    border-radius: var(--radius-card);
    background: var(--surface-card);
    box-shadow: var(--shadow-card);
}

.log-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 42px;
    padding: 0 10px 0 6px;
}

.log-toggle,
.log-actions button {
    border: 0;
    background: transparent;
    color: var(--text-secondary);
}

.log-toggle {
    display: flex;
    align-items: center;
    flex: 1;
    gap: 7px;
    min-width: 0;
    padding: 8px;
    text-align: left;
    font-size: 12px;
    font-weight: 650;
}

.chevron {
    color: var(--text-tertiary);
    font-size: 19px;
    line-height: 1;
    transition: transform 0.18s;
}

.chevron.expanded {
    transform: rotate(90deg);
}

.log-count {
    padding: 2px 6px;
    border-radius: 999px;
    background: var(--surface-muted);
    color: var(--text-tertiary);
    font-size: 10px;
    font-weight: 500;
}

.log-actions {
    display: flex;
    gap: 2px;
}

.log-actions button {
    padding: 6px 8px;
    border-radius: 6px;
    font-size: 11px;
}

.log-actions button:hover {
    background: var(--surface-muted);
    color: var(--text-primary);
}

.log-content {
    max-height: 240px;
    margin: 0;
    padding: 14px;
    overflow: auto;
    border-top: 1px solid var(--border-default);
    background: var(--surface-muted);
    color: var(--text-secondary);
    font-family: Consolas, "Cascadia Mono", monospace;
    font-size: 12px;
    line-height: 1.55;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
}
</style>
