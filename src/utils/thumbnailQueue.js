// Keep image transfers/decodes bounded across all visible thumbnail components.
export function createThumbnailQueue(limit = 2) {
    let active = 0;
    const pending = [];
    function pump() {
        while (active < limit && pending.length) {
            const job = pending.shift();
            job.signal.removeEventListener("abort", job.cancel);
            if (job.signal.aborted) { job.reject(new Error("Cancelled")); continue; }
            active++;
            Promise.resolve().then(job.work).then(job.resolve, job.reject).finally(() => { active--; pump(); });
        }
    }
    return (work, signal) => new Promise((resolve, reject) => {
        if (signal.aborted) { reject(new Error("Cancelled")); return; }
        const job = { work, signal, resolve, reject, cancel: null };
        job.cancel = () => {
            const index = pending.indexOf(job);
            if (index !== -1) pending.splice(index, 1);
            reject(new Error("Cancelled"));
        };
        signal.addEventListener("abort", job.cancel, { once: true });
        pending.push(job);
        pump();
    });
}

export const enqueueThumbnail = createThumbnailQueue();
