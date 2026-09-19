// Coordinates the first ADB server startup across concurrent callers.
function createAdbServerGate(startServer) {
    let ready = false;
    let pending = null;

    return async function ensureAdbServerReady() {
        if (ready) return { code: 0, stdout: "", stderr: "" };

        if (!pending) {
            pending = Promise.resolve()
                .then(startServer)
                .then((result) => {
                    if (result.code === 0) ready = true;
                    return result;
                })
                .finally(() => {
                    pending = null;
                });
        }

        return pending;
    };
}

module.exports = { createAdbServerGate };
