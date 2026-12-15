import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { inPanelTransaction, withPanelDatabase } from './panel-database';

const { getDataFile } = require('../config/runtime-paths');
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function parseKey(secret: string): Buffer {
    const normalized = secret.toUpperCase().replace(/\s+/g, '').replace(/=+$/, '');
    if (!/^[A-Z2-7]{32,104}$/.test(normalized)) throw new Error('管理员 TOTP 密钥格式无效');
    const bytes: number[] = [];
    let buffer = 0;
    let bits = 0;
    for (const char of normalized) {
        buffer = (buffer << 5) | alphabet.indexOf(char);
        bits += 5;
        if (bits >= 8) {
            bits -= 8;
            bytes.push((buffer >> bits) & 255);
            buffer &= (1 << bits) - 1;
        }
    }
    if (buffer !== 0 || bits >= 5) throw new Error('管理员 TOTP 密钥格式无效');
    return Buffer.from(bytes);
}

export function verifyAdminTotp(input: unknown, time = Date.now()): boolean {
    const secret = process.env.FARM_ADMIN_TOTP_SECRET;
    if (!secret) return true;
    const key = parseKey(secret);
    if (typeof input !== 'string' || !/^\d{6}$/.test(input)) return false;
    const counter = Math.floor(time / 30_000);
    const matchingStep = [counter, counter - 1, counter + 1].find(step => {
        const movingFactor = Buffer.alloc(8);
        movingFactor.writeBigUInt64BE(BigInt(step));
        const digest = createHmac('sha1', key).update(movingFactor).digest();
        const offset = digest[digest.length - 1] & 15;
        const code = ((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
        return timingSafeEqual(Buffer.from(input), Buffer.from(code));
    });
    if (matchingStep === undefined) return false;
    const scope = 'admin-totp:' + createHash('sha256').update(key).digest('hex');
    return withPanelDatabase(getDataFile('panel-users.json'), db => inPanelTransaction(db, () => {
        const existing = db.get('SELECT revision FROM panel_meta WHERE section = ?', [scope]);
        if (existing && Number(existing.revision) >= matchingStep) return false;
        db.run(`INSERT INTO panel_meta VALUES (?, ?, '{}')
            ON CONFLICT(section) DO UPDATE SET revision = excluded.revision`, [scope, matchingStep]);
        return true;
    }));
}
