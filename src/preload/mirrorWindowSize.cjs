const maxVideoDimension = 8192;

function parseMirrorWindowSize(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
    const { device, width, height, sidebarCollapsed = false, sidebarTab = "controls" } = payload;
    if (typeof device !== "string" || device.length > 256 || !/^[^\s\x00-\x1f\x7f]+$/u.test(device)) return null;
    if (![width, height].every(value => Number.isInteger(value) && value > 0 && value <= maxVideoDimension)) return null;
    if (typeof sidebarCollapsed !== "boolean" || !["controls", "files"].includes(sidebarTab)) return null;
    return { device, width, height, sidebarCollapsed, sidebarTab };
}

module.exports = { parseMirrorWindowSize };
