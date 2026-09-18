const QR_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

function secureRandomString(length) {
    const output = [];
    while (output.length < length) {
        const bytes = new Uint8Array(Math.max(16, length - output.length));
        globalThis.crypto.getRandomValues(bytes);
        for (const byte of bytes) {
            if (byte >= 248) continue;
            output.push(QR_ALPHABET[byte % QR_ALPHABET.length]);
            if (output.length === length) break;
        }
    }
    return output.join("");
}

export function createAdbQrPairingSession(randomString = secureRandomString) {
    const serviceName = `studio-${randomString(10)}`;
    const password = randomString(20);
    return {
        serviceName,
        password,
        payload: `WIFI:T:ADB;S:${serviceName};P:${password};;`,
    };
}
