export {};
const crypto = require('node:crypto');
const fs = require('node:fs');
const { getDataFile, ensureDataDir } = require('../config/runtime-paths');
const security = require('./auth-security');
const { writeJsonFileAtomic } = require('../services/json-db');

const ADMIN_FILE: string = getDataFile('admin.json');

interface AdminRecord {
    username: string;
    password: string;
    createdAt: number;
    mustChangePassword?: boolean;
}

let admin: AdminRecord | null = null;

function normalizeAdmin(raw: any): AdminRecord | null {
    if (!raw || typeof raw !== 'object' || !String(raw.password || '').trim()) return null;
    return {
        username: String(raw.username || 'admin').trim() || 'admin',
        password: String(raw.password),
        createdAt: Number(raw.createdAt) || Date.now(),
        mustChangePassword: raw.mustChangePassword === true || undefined,
    };
}

function saveAdmin(): void {
    ensureDataDir();
    if (!admin) return;
    writeJsonFileAtomic(ADMIN_FILE, { admin });
}

function loadAdmin(): AdminRecord {
    ensureDataDir();
    if (admin) return admin;
    if (fs.existsSync(ADMIN_FILE)) {
        const data = JSON.parse(fs.readFileSync(ADMIN_FILE, 'utf8'));
        admin = normalizeAdmin(data?.admin || data);
        if (!admin) throw new Error('管理员配置无效，请先恢复备份');
        if (!admin.mustChangePassword && security.verifyPassword('admin', admin.password)) {
            admin.mustChangePassword = true;
            saveAdmin();
        }
    }
    const initialPassword = process.env.FARM_ADMIN_INITIAL_PASSWORD;
    if (initialPassword && (!admin || admin.mustChangePassword)) {
        const validation = security.validatePasswordStrength(initialPassword);
        if (!validation.valid || initialPassword.toLowerCase() === 'admin') throw new Error('管理员初始化密码不符合要求');
        admin = {
            username: admin?.username || 'admin',
            password: security.hashPassword(initialPassword),
            createdAt: admin?.createdAt || Date.now(),
        };
        saveAdmin();
    }
    if (!admin) {
        admin = {
            username: 'admin',
            password: security.hashPassword('admin'),
            createdAt: Date.now(),
            mustChangePassword: true,
        };
        saveAdmin();
        console.log('[管理员] 已创建默认账号 admin，默认密码 admin');
    }
    return admin;
}

function getAdminInfo(): { username: string; role: 'admin'; mustChangePassword: boolean } {
    const current = loadAdmin();
    return { username: current.username, role: 'admin', mustChangePassword: current.mustChangePassword === true };
}

function getCredentialFingerprint(): string {
    const current = loadAdmin();
    return crypto.createHash('sha256').update(`${current.username}:${current.password}`).digest('hex');
}

function validateAdmin(username: string, password: string, ip: string = 'unknown'): any {
    security.loadLoginAttempts();
    const rateLimit = security.checkRateLimit(ip);
    if (!rateLimit.allowed) return { error: 'rate_limit', ...rateLimit };
    const lockout = security.checkAdminLockout();
    if (lockout.locked) return { error: 'locked', ...lockout };

    const current = loadAdmin();
    if (username !== current.username || !security.verifyPassword(password, current.password)) {
        const attempt = security.recordFailedAttempt();
        return attempt.locked
            ? { error: 'locked', message: attempt.message }
            : { error: 'invalid_credentials', message: `用户名或密码错误，剩余尝试次数: ${attempt.remainingAttempts}` };
    }

    security.clearFailedAttempts();
    if (security.needsRehash(current.password)) {
        current.password = security.hashPassword(password);
        saveAdmin();
    }
    return getAdminInfo();
}

function changeCredentials(oldPassword: string, newPassword: string, newUsername: string, reservedNames: string[] = []) {
    const current = loadAdmin();
    if (!security.verifyPassword(oldPassword, current.password)) return { ok: false, error: '当前密码错误' };
    const username = newUsername.trim().toLowerCase();
    if (username && (!/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(username) || reservedNames.includes(username))) {
        return { ok: false, error: '用户名须为 3–32 位字母、数字、点、下划线或连字符，且不能与现有用户重复' };
    }
    if (!newPassword && (!username || username === current.username)) return { ok: false, error: '请输入新的用户名或密码' };
    if (!newPassword && current.mustChangePassword) return { ok: false, error: '请同时修改默认密码' };
    if (newPassword) {
        const validation = security.validatePasswordStrength(newPassword);
        if (!validation.valid) return { ok: false, error: validation.errors.join('；') };
    }
    const updated = {
        ...current,
        username: username || current.username,
        password: newPassword ? security.hashPassword(newPassword) : current.password,
        mustChangePassword: newPassword ? undefined : current.mustChangePassword,
    };
    writeJsonFileAtomic(ADMIN_FILE, { admin: updated });
    admin = updated;
    return { ok: true, message: '管理员登录凭据已更新' };
}

function changePassword(oldPassword: string, newPassword: string) {
    return changeCredentials(oldPassword, newPassword, '');
}

loadAdmin();

module.exports = { getAdminInfo, getCredentialFingerprint, validateAdmin, changePassword, changeCredentials };
