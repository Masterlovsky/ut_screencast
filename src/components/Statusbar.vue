<script lang="ts" setup>
defineProps<{
    status: string;
    statusText: string;
    title?: string;
    description?: string;
    eyebrow?: string;
    /** 平台子 logo 路径，缺省用主 logo */
    logo?: string;
}>();
</script>

<template>
    <header class="page-header">
        <div class="page-title-group">
            <img
                class="page-logo"
                :src="logo ?? 'main_logo.svg'"
                alt=""
                aria-hidden="true"
            />
            <div class="page-heading">
                <span v-if="eyebrow" class="page-eyebrow">{{ eyebrow }}</span>
                <h1 v-if="title">{{ title }}</h1>
                <p v-if="description">{{ description }}</p>
            </div>
        </div>
        <div class="status-side">
            <div
                class="status-badge"
                :class="status"
                role="status"
                aria-live="polite"
            >
                <span class="status-icon" aria-hidden="true">
                    <span v-if="status === 'running'" class="spinner"></span>
                    <span v-else-if="status === 'success'">✓</span>
                    <span v-else-if="status === 'error'">!</span>
                    <span v-else>○</span>
                </span>
                <span>{{ statusText }}</span>
            </div>
            <!-- 状态徽章下方的可选扩展区，如帮助入口 -->
            <slot name="status-extra"></slot>
        </div>
    </header>
</template>

<style scoped>
.page-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 18px;
    width: min(100%, 1080px);
    margin: 0 auto;
    padding: 22px var(--page-padding) 17px;
    border-bottom: 1px solid var(--border-default);
    background: linear-gradient(
        135deg,
        var(--surface-card),
        color-mix(in srgb, var(--color-primary-soft) 32%, var(--surface-card))
    );
}

.page-title-group {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
}

.page-logo {
    flex-shrink: 0;
    width: 64px;
    height: 64px;
    box-shadow: var(--shadow-card);
}

.page-heading {
    min-width: 0;
}

.page-eyebrow {
    display: block;
    margin-bottom: 4px;
    color: var(--color-primary);
    font-size: 10px;
    font-weight: 750;
    letter-spacing: 0.09em;
    text-transform: uppercase;
}

h1 {
    margin: 0;
    color: var(--text-primary);
    font-size: 21px;
    line-height: 1.25;
}

p {
    margin: 5px 0 0;
    color: var(--text-secondary);
    font-size: 12px;
    line-height: 1.5;
}

.status-side {
    display: flex;
    flex-shrink: 0;
    flex-direction: column;
    align-items: flex-end;
    gap: 8px;
}

.status-badge {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    gap: 7px;
    min-height: 30px;
    padding: 5px 10px;
    border: 1px solid var(--border-default);
    border-radius: 999px;
    background: var(--surface-muted);
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 600;
}

.status-badge.running {
    border-color: color-mix(in srgb, var(--color-primary) 35%, transparent);
    background: var(--color-primary-soft);
    color: var(--color-primary);
}

.status-badge.success {
    border-color: color-mix(in srgb, var(--color-success) 35%, transparent);
    background: var(--color-success-soft);
    color: var(--color-success);
}

.status-badge.error {
    border-color: color-mix(in srgb, var(--color-danger) 35%, transparent);
    background: var(--color-danger-soft);
    color: var(--color-danger);
}

.status-icon {
    display: grid;
    width: 14px;
    height: 14px;
    place-items: center;
    font-weight: 800;
}

.spinner {
    width: 12px;
    height: 12px;
    border: 2px solid color-mix(in srgb, currentColor 28%, transparent);
    border-top-color: currentColor;
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
}

@keyframes spin {
    to {
        transform: rotate(360deg);
    }
}

@media (max-width: 520px) {
    .page-header {
        padding-top: 17px;
    }

    h1 {
        font-size: 19px;
    }

    p {
        max-width: 34ch;
    }
}
</style>
