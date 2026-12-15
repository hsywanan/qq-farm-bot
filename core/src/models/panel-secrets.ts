import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const { getRuntimePaths } = require('../config/runtime-paths');

function readKey(create: boolean): Buffer {
    const configured = process.env.FARM_PANEL_KEY_FILE?.trim();
    const file = configured || path.join(getRuntimePaths().runtimeDir, 'panel-storage.key');
    if (!configured && create && !fs.existsSync(file)) {
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        try { fs.writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600 }); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    }
    const key = fs.readFileSync(file);
    if (key.length !== 32) throw new Error('面板加密密钥须为 32 字节');
    return key;
}

export function sealPanelSecret(value: string, context: string): string {
    if (!value) return '';
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', readKey(true), iv);
    cipher.setAAD(Buffer.from(context));
    const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
}

export function openPanelSecret(value: string, context: string): string {
    if (!value) return '';
    const data = Buffer.from(value, 'base64');
    if (data.length < 29) throw new Error('面板加密数据格式无效');
    const decipher = createDecipheriv('aes-256-gcm', readKey(false), data.subarray(0, 12));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
}
