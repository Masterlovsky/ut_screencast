<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

const props = defineProps({
    modelValue: {
        type: [String, Number],
        required: true,
    },
    options: {
        type: Array,
        required: true,
    },
    disabled: {
        type: Boolean,
        default: false,
    },
    id: {
        type: String,
        default: "",
    },
});

const emit = defineEmits(["update:modelValue", "change"]);
const rootElement = ref<HTMLElement | null>(null);
const isOpen = ref(false);
const activeIndex = ref(-1);
const generatedId = `app-select-${Math.random().toString(36).slice(2, 10)}`;
const triggerId = computed(() => props.id || generatedId);
const listboxId = computed(() => `${triggerId.value}-listbox`);
const typedOptions = computed(() =>
    props.options as Array<{ label: string; value: string | number }>,
);
const selectedIndex = computed(() =>
    typedOptions.value.findIndex(
        (option) => option.value === props.modelValue,
    ),
);
const selectedOption = computed(
    () => typedOptions.value[selectedIndex.value] || typedOptions.value[0],
);

const closeMenu = () => {
    isOpen.value = false;
    activeIndex.value = -1;
};

const openMenu = () => {
    if (props.disabled || !typedOptions.value.length) return;
    isOpen.value = true;
    activeIndex.value = selectedIndex.value >= 0 ? selectedIndex.value : 0;
};

const toggleMenu = () => {
    if (isOpen.value) {
        closeMenu();
    } else {
        openMenu();
    }
};

const selectOption = (index: number) => {
    const option = typedOptions.value[index];
    if (!option || props.disabled) return;
    emit("update:modelValue", option.value);
    emit("change", option.value);
    closeMenu();
};

const moveActiveOption = (step: number) => {
    const optionCount = typedOptions.value.length;
    if (!optionCount) return;
    if (!isOpen.value) {
        openMenu();
        return;
    }
    activeIndex.value =
        (activeIndex.value + step + optionCount) % optionCount;
};

const handleKeydown = (event: KeyboardEvent) => {
    if (props.disabled) return;
    if (event.key === "ArrowDown") {
        event.preventDefault();
        moveActiveOption(1);
        return;
    }
    if (event.key === "ArrowUp") {
        event.preventDefault();
        moveActiveOption(-1);
        return;
    }
    if (event.key === "Home" && isOpen.value) {
        event.preventDefault();
        activeIndex.value = 0;
        return;
    }
    if (event.key === "End" && isOpen.value) {
        event.preventDefault();
        activeIndex.value = typedOptions.value.length - 1;
        return;
    }
    if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        if (isOpen.value) {
            selectOption(activeIndex.value);
        } else {
            openMenu();
        }
        return;
    }
    if (event.key === "Escape") {
        event.preventDefault();
        closeMenu();
    }
};

const handleDocumentPointerDown = (event: PointerEvent) => {
    const target = event.target;
    if (
        isOpen.value &&
        target instanceof Node &&
        !rootElement.value?.contains(target)
    ) {
        closeMenu();
    }
};

watch(
    () => props.disabled,
    (disabled) => {
        if (disabled) closeMenu();
    },
);

watch(
    () => props.modelValue,
    () => {
        if (isOpen.value) {
            activeIndex.value = selectedIndex.value;
        }
    },
);

onMounted(() => {
    document.addEventListener("pointerdown", handleDocumentPointerDown);
});

onBeforeUnmount(() => {
    document.removeEventListener("pointerdown", handleDocumentPointerDown);
});
</script>

<template>
    <div
        ref="rootElement"
        class="app-select"
        :class="{ 'is-open': isOpen, 'is-disabled': disabled }"
    >
        <button
            :id="triggerId"
            class="select-trigger"
            type="button"
            role="combobox"
            aria-haspopup="listbox"
            :aria-expanded="isOpen"
            :aria-controls="listboxId"
            :aria-activedescendant="
                isOpen && activeIndex >= 0
                    ? `${listboxId}-option-${activeIndex}`
                    : undefined
            "
            :disabled="disabled"
            @click="toggleMenu"
            @keydown="handleKeydown"
        >
            <span class="selected-label">{{ selectedOption?.label }}</span>
            <span class="select-arrow" aria-hidden="true"></span>
        </button>

        <div v-if="isOpen" :id="listboxId" class="select-menu" role="listbox">
            <button
                v-for="(option, index) in typedOptions"
                :id="`${listboxId}-option-${index}`"
                :key="String(option.value)"
                class="select-option"
                :class="{
                    'is-selected': option.value === modelValue,
                    'is-active': index === activeIndex,
                }"
                type="button"
                role="option"
                tabindex="-1"
                :aria-selected="option.value === modelValue"
                @mouseenter="activeIndex = index"
                @click="selectOption(index)"
            >
                <span class="option-label">{{ option.label }}</span>
                <span
                    v-if="option.value === modelValue"
                    class="selected-check"
                    aria-hidden="true"
                >
                    ✓
                </span>
            </button>
        </div>
    </div>
</template>

<style scoped>
.app-select {
    position: relative;
    min-width: 0;
}

.app-select.is-open {
    z-index: 30;
}

.select-trigger {
    width: 100%;
    height: 40px;
    padding: 0 13px;
    border: 1px solid #d6d6d6;
    border-radius: 8px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    outline: none;
    background: #fff;
    color: #333;
    font-size: 13px;
    text-align: left;
    cursor: pointer;
    transition:
        border-color 0.16s ease,
        box-shadow 0.16s ease,
        background 0.16s ease;
}

.select-trigger:hover:not(:disabled) {
    border-color: #9bbde0;
    background: #fbfdff;
}

.select-trigger:focus-visible,
.is-open .select-trigger {
    border-color: #1976d2;
    box-shadow: 0 0 0 3px rgba(25, 118, 210, 0.12);
}

.select-trigger:disabled {
    opacity: 0.55;
    cursor: not-allowed;
}

.selected-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.select-arrow {
    width: 8px;
    height: 8px;
    flex: 0 0 auto;
    border-right: 1.5px solid #71808b;
    border-bottom: 1.5px solid #71808b;
    transform: translateY(-2px) rotate(45deg);
    transition: transform 0.16s ease;
}

.is-open .select-arrow {
    transform: translateY(2px) rotate(225deg);
}

.select-menu {
    position: absolute;
    top: calc(100% + 7px);
    left: 0;
    width: max-content;
    min-width: 100%;
    max-width: 420px;
    max-height: 260px;
    padding: 7px;
    border: 1px solid #dbe3eb;
    border-radius: 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    overflow-y: auto;
    background: #fff;
    box-shadow: 0 12px 28px rgba(39, 65, 90, 0.16);
}

.select-option {
    width: 100%;
    min-height: 40px;
    padding: 9px 12px;
    border: 0;
    border-radius: 7px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    background: transparent;
    color: #45515b;
    font-size: 13px;
    line-height: 1.45;
    text-align: left;
    cursor: pointer;
}

.option-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.select-option.is-active {
    background: #f0f6fc;
    color: #155fa0;
}

.select-option.is-selected {
    background: #e7f2fc;
    color: #0d5b9d;
    font-weight: 600;
}

.select-option.is-selected.is-active {
    background: #dcecfb;
}

.selected-check {
    flex: 0 0 auto;
    color: #1976d2;
    font-size: 15px;
    font-weight: 700;
}

@media (prefers-color-scheme: dark) {
    .select-trigger {
        border-color: #4a4a4a;
        background: #242424;
        color: #ddd;
    }

    .select-trigger:hover:not(:disabled) {
        border-color: #607d98;
        background: #292d31;
    }

    .select-arrow {
        border-color: #9eabb3;
    }

    .select-menu {
        border-color: #45515b;
        background: #24282c;
        box-shadow: 0 14px 30px rgba(0, 0, 0, 0.34);
    }

    .select-option {
        color: #d3d9de;
    }

    .select-option.is-active {
        background: #2d3c49;
        color: #a9d5f7;
    }

    .select-option.is-selected {
        background: #24435c;
        color: #b9def8;
    }

    .select-option.is-selected.is-active {
        background: #2b506e;
    }

    .selected-check {
        color: #90caf9;
    }
}
</style>
