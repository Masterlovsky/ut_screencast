const net = require("node:net");

const MDNS_SERVICE_PATTERN = /^([^\s]+)\s+(_adb-tls-(connect|pairing)\._tcp\.?)\s+(.+)$/;

function invalidAddress(error) {
    return { ok: false, error };
}

function normalizeAdbAddress(input) {
    const raw = String(input || "").trim();
    if (!raw) return invalidAddress("请输入设备地址");

    let host = "";
    let portText = "";
    if (raw.startsWith("[")) {
        const match = raw.match(/^\[([^\]]+)]:(\d+)$/);
        if (!match) return invalidAddress("IPv6 地址格式应为 [地址]:端口");
        host = match[1];
        portText = match[2];
        if (net.isIP(host) !== 6) return invalidAddress("IPv6 地址无效");
    } else {
        const separator = raw.lastIndexOf(":");
        if (separator <= 0 || raw.indexOf(":") !== separator) {
            return invalidAddress("设备地址格式应为 IP:端口");
        }
        host = raw.slice(0, separator);
        portText = raw.slice(separator + 1);
        if (net.isIP(host) === 6) return invalidAddress("IPv6 地址需要使用方括号");
        if (!net.isIP(host) && !/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/i.test(host)) {
            return invalidAddress("主机名或 IP 地址无效");
        }
    }

    if (!/^\d+$/.test(portText)) return invalidAddress("端口必须是数字");
    const port = Number(portText);
    if (port < 1 || port > 65535) return invalidAddress("端口必须在 1 到 65535 之间");

    const address = net.isIP(host) === 6 ? `[${host}]:${port}` : `${host.toLowerCase()}:${port}`;
    return { ok: true, address, host, port };
}

function validatePairingCode(input) {
    const pairingCode = String(input || "").trim();
    return /^\d{6}$/.test(pairingCode)
        ? { ok: true, pairingCode }
        : { ok: false, error: "配对码必须是 6 位数字" };
}

function validateQrPairingCredentials(serviceNameInput, passwordInput) {
    const serviceName = String(serviceNameInput || "").trim();
    const password = String(passwordInput || "");
    if (!/^studio-[A-Za-z0-9]{10}$/.test(serviceName)) {
        return { ok: false, error: "二维码配对服务名称无效" };
    }
    if (!/^[A-Za-z0-9]{20}$/.test(password)) {
        return { ok: false, error: "二维码配对密钥无效" };
    }
    return { ok: true, serviceName, password };
}

function parseAdbMdnsServices(output) {
    const services = [];
    const warnings = [];
    const seen = new Set();

    for (const rawLine of String(output || "").split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || /^List of discovered mdns services$/i.test(line)) continue;
        const match = line.match(MDNS_SERVICE_PATTERN);
        if (!match) {
            warnings.push(line);
            continue;
        }
        const parsedAddress = normalizeAdbAddress(match[4]);
        if (!parsedAddress.ok) {
            warnings.push(line);
            continue;
        }
        const type = match[3] === "connect" ? "connect" : "pairing";
        const key = `${type}:${parsedAddress.address}`;
        if (seen.has(key)) continue;
        seen.add(key);
        services.push({
            name: match[1],
            type,
            serviceType: match[2].replace(/\.$/, ""),
            address: parsedAddress.address,
            host: parsedAddress.host,
            port: parsedAddress.port,
        });
    }

    return { services, warnings };
}

function interpretAdbWirelessResult(action, result) {
    const stdout = String(result?.stdout || "").trim();
    const stderr = String(result?.stderr || "").trim();
    const detail = [stdout, stderr].filter(Boolean).join("\n");
    if (result?.code !== 0 || /^(?:failed|unable|cannot|error)/im.test(detail)) {
        return { code: 1, error: detail || `${action} failed` };
    }
    if (action === "connect" && !/(?:already )?connected to /i.test(detail)) {
        return { code: 1, error: detail || "连接设备失败" };
    }
    if (action === "pair" && !/successfully paired to /i.test(detail)) {
        return { code: 1, error: detail || "无线配对失败" };
    }
    if (action === "disconnect" && !/disconnected/i.test(detail)) {
        return { code: 1, error: detail || "断开无线设备失败" };
    }
    return { code: 0, detail };
}

module.exports = {
    interpretAdbWirelessResult,
    normalizeAdbAddress,
    parseAdbMdnsServices,
    validatePairingCode,
    validateQrPairingCredentials,
};
