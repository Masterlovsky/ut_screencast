import { ref, computed, onUnmounted, getCurrentInstance } from "vue";

/**
 * Shared task runner composable.
 * Wraps status management, throttled log output, and common task behavior.
 *
 * @param {Object} options
 * @param {Object} options.statusTextMap - Status text map, such as { idle: 'Waiting', running: 'Running', ... }.
 */
export function useTaskRunner(options = {}) {
    const MAX_LOG_LENGTH = 200000;
    const {
        statusTextMap = {
            idle: "等待执行",
            running: "处理中",
            success: "处理完成",
            error: "处理失败",
        },
    } = options;

    const status = ref("idle");
    const output = ref("");
    // Optional per-run label override, e.g. { running: "检查远端日志中",
    // success: "检查完成" } so one runner can drive different task kinds.
    const runLabels = ref(null);

    const statusText = computed(() => {
        const labels = runLabels.value;
        if (labels && labels[status.value]) return labels[status.value];
        return statusTextMap[status.value] || "";
    });

    // Log throttle buffer: merges frequent onLog calls over a short interval.
    let buffer = "";
    let flushTimer = null;

    // Used to cancel the currently running task.
    let abortController = null;

    const flushBuffer = () => {
        if (buffer) {
            output.value += buffer;
            if (output.value.length > MAX_LOG_LENGTH) {
                output.value = output.value.slice(-MAX_LOG_LENGTH);
            }
            buffer = "";
        }
        flushTimer = null;
    };

    /**
     * Throttled log callback: batches reactive updates about every 80ms to avoid UI jank.
     */
    const onLog = (msg) => {
        buffer += msg;
        if (!flushTimer) {
            flushTimer = setTimeout(flushBuffer, 80);
        }
    };

    /**
     * Flush buffered logs immediately and reset buffer state.
     */
    const reset = () => {
        if (flushTimer) {
            clearTimeout(flushTimer);
            flushTimer = null;
        }
        buffer = "";
        output.value = "";
        runLabels.value = null;
        status.value = "idle";
    };

    const clearOutput = () => {
        output.value = "";
        buffer = "";
    };

    /**
     * Cancel the running task: terminate child processes and reset status.
     */
    const cancel = () => {
        if (abortController) {
            abortController.abort();
            abortController = null;
        }
        // Terminate all active child processes.
        if (window.services && window.services.killAll) {
            window.services.killAll();
        }
        // Flush the buffer.
        if (flushTimer) {
            clearTimeout(flushTimer);
            flushTimer = null;
        }
        buffer = "";
        status.value = "idle";
    };

    /**
     * Run an async task.
     * @param {Function} taskFn - async (onLog, signal) => result
     * @param {Object} opts
     * @param {Function} opts.onSuccess - (result) => void
     * @param {Function} opts.onError - (result) => void
     */
    const run = async (taskFn, opts = {}) => {
        // Cancel any task that is already running.
        cancel();

        status.value = "running";
        output.value = "";
        buffer = "";
        runLabels.value = opts.statusLabels || null;
        abortController = new AbortController();
        const signal = abortController.signal;

        try {
            const result = await taskFn(onLog, signal);

            // Flush remaining buffered logs.
            if (buffer) {
                output.value += buffer;
                if (output.value.length > MAX_LOG_LENGTH) {
                    output.value = output.value.slice(-MAX_LOG_LENGTH);
                }
                buffer = "";
            }

            if (signal.aborted) return;

            if (result.code === 0) {
                status.value = "success";
                if (opts.onSuccess) opts.onSuccess(result);
            } else {
                status.value = "error";
                if (result.stderr) {
                    output.value += "\n" + result.stderr;
                }
                if (opts.onError) opts.onError(result);
            }
        } catch (err) {
            // Flush remaining buffered logs.
            if (buffer) {
                output.value += buffer;
                if (output.value.length > MAX_LOG_LENGTH) {
                    output.value = output.value.slice(-MAX_LOG_LENGTH);
                }
                buffer = "";
            }
            if (signal.aborted) return;
            status.value = "error";
            const message =
                err instanceof Error ? err.message : String(err || "未知错误");
            output.value += message;
            if (opts.onError) opts.onError({ code: -1, stderr: message });
        } finally {
            abortController = null;
        }
    };

    /**
     * Safely get window.services and throw a clear error if it is unavailable.
     */
    const getServices = () => {
        const services = window.services;
        if (!services) {
            throw new Error(
                "window.services 未加载。" +
                    "请尝试：1) 在 uTools 开发者工具中重新运行插件；" +
                    "2) 确认已执行 npm run build:preload",
            );
        }
        return services;
    };

    // Clean up timers and cancel tasks automatically when the component unmounts.
    if (getCurrentInstance()) {
        onUnmounted(() => {
            cancel();
        });
    }

    return {
        status,
        output,
        statusText,
        onLog,
        reset,
        clearOutput,
        cancel,
        run,
        getServices,
    };
}
