import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Database } from 'node-sqlite3-wasm';
import { insertAudit, inPanelTransaction, readRecords, syncRecords, withPanelDatabase } from './panel-database';
import type { AuditEntry } from './panel-database';

const { getDataFile } = require('../config/runtime-paths');
const { readJsonFileStrict, storageError } = require('../services/json-db');
const { hashPassword, verifyPassword, validatePasswordStrength } = require('./auth-security');

export const ADMIN_OWNER_ID = 'admin';

interface PanelUser {
    id: string;
    username: string;
    passwordHash: string;
    enabled: boolean;
    expiresAt: number | null;
    accountLimit: number;
    createdAt: number;
    sessionRevision: string;
}

type PublicUser = Omit<PanelUser, 'passwordHash' | 'sessionRevision'>;
type VoucherType = 'time' | 'quota';
interface Voucher {
    id: string;
    hash?: string;
    suffix: string;
    type: VoucherType | 'registration';
    amount: number;
    createdAt: number;
    voidedAt?: number;
    redeemedAt?: number;
    redeemedBy?: string;
    poolId?: string;
}
interface FreeVoucherPool {
    id: string;
    type: VoucherType;
    amount: number;
    total: number;
    perUser: number;
    createdAt: number;
    closedAt?: number;
}
interface PanelData { users: PanelUser[]; vouchers: Voucher[]; freePools: FreeVoucherPool[]; revision: number; }

const DAY_MS = 86_400_000;
const MAX_DATE_MS = 8_640_000_000_000_000;
const USER_CHANGE_LABELS: Record<string, string> = {
    enabled: '启用状态', expiresAt: '有效期', accountLimit: '账号额度',
};
const voucherHash = (code: string) => createHash('sha256').update(code).digest('hex');
function publicVoucher({ hash: _hash, ...voucher }: Voucher) {
    return voucher;
}

function publicUser({ passwordHash: _hash, sessionRevision: _revision, ...user }: PanelUser): PublicUser {
    return user;
}

function normalizeUsername(value: unknown): string {
    return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function userError(message: string, code = 'INVALID_PANEL_USER'): Error {
    return Object.assign(new Error(message), { code });
}

function createPanelUserStore(filePath = getDataFile('panel-users.json'), now = Date.now) {
    function readLegacy(): PanelData {
        const data = readJsonFileStrict(filePath, () => ({ users: [] }));
        if (!Array.isArray(data?.users) || (data.vouchers !== undefined && !Array.isArray(data.vouchers))
            || (data.freePools !== undefined && !Array.isArray(data.freePools))) {
            throw storageError('读取', filePath, new Error('Invalid panel data'));
        }
        return { users: data.users, vouchers: data.vouchers ?? [], freePools: data.freePools ?? [], revision: 0 };
    }

    function persist(db: Database, data: PanelData): void {
        syncRecords(db, 'panel_users', data.users, user => normalizeUsername(user.username));
        syncRecords(db, 'panel_vouchers', data.vouchers, voucher => voucher.hash ?? null);
        syncRecords(db, 'panel_free_pools', data.freePools, () => null);
    }
    function migrated(db: Database) {
        const current = db.get("SELECT revision FROM panel_meta WHERE section = 'users'");
        if (current) return Number(current.revision);
        persist(db, readLegacy());
        db.run("INSERT INTO panel_meta VALUES ('users', 0, '{}')");
        return 0;
    }
    function read(): PanelData {
        return withPanelDatabase(filePath, db => inPanelTransaction(db, () => ({
            revision: migrated(db),
            users: readRecords<PanelUser>(db, 'panel_users'),
            vouchers: readRecords<Voucher>(db, 'panel_vouchers'),
            freePools: readRecords<FreeVoucherPool>(db, 'panel_free_pools'),
        })));
    }
    function findUser(column: 'id' | 'lookup', value: string): PanelUser | undefined {
        return withPanelDatabase(filePath, db => {
            if (!db.get("SELECT revision FROM panel_meta WHERE section = 'users'")) {
                inPanelTransaction(db, () => migrated(db));
            }
            const row = db.get(`SELECT payload FROM panel_users WHERE ${column} = ?`, [value]);
            return row ? JSON.parse(String(row.payload)) : undefined;
        });
    }
    function save(data: PanelData, audit?: Omit<AuditEntry, 'at'> | Omit<AuditEntry, 'at'>[]): void {
        withPanelDatabase(filePath, db => inPanelTransaction(db, () => {
            const revision = migrated(db);
            if (revision !== data.revision) throw userError('数据已变更，请刷新后重试', 'PANEL_USER_CONFLICT');
            persist(db, data);
            db.run("UPDATE panel_meta SET revision = revision + 1 WHERE section = 'users'");
            if (audit) {
                for (const event of Array.isArray(audit) ? audit : [audit]) insertAudit(db, { ...event, at: now() });
            }
        }));
        data.revision++;
    }
    function userList(): PublicUser[] {
        return withPanelDatabase(filePath, db => {
            if (!db.get("SELECT revision FROM panel_meta WHERE section = 'users'")) {
                inPanelTransaction(db, () => migrated(db));
            }
            return readRecords<PanelUser>(db, 'panel_users').map(publicUser);
        });
    }
    function auditChange(action: string, target?: string, actor = ADMIN_OWNER_ID, details?: string) {
        return { actor, action, target, details };
    }
    function findLoginUser(username: string, password: string): PanelUser | undefined {
        const user = findUser('lookup', normalizeUsername(username));
        if (user?.enabled && verifyPassword(password, user.passwordHash)) {
            return user;
        }
        return undefined;
    }

    function update(user: PanelUser, input: Record<string, unknown>): PanelUser {
        const result = { ...user };
        if (Object.hasOwn(input, 'enabled')) {
            if (typeof input.enabled !== 'boolean') throw userError('启用状态无效');
            result.enabled = input.enabled;
        }
        if (Object.hasOwn(input, 'expiresAt')) {
            const expiresAt = input.expiresAt;
            if (expiresAt !== null && (typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt)
                || expiresAt <= 0 || expiresAt > MAX_DATE_MS)) throw userError('用户有效期无效');
            result.expiresAt = expiresAt as number | null;
        }
        if (Object.hasOwn(input, 'accountLimit')) {
            const limit = input.accountLimit;
            if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 0) throw userError('游戏账号额度无效');
            result.accountLimit = limit;
        }
        if (result.enabled !== user.enabled || result.expiresAt !== user.expiresAt) {
            result.sessionRevision = randomUUID();
        }
        return result;
    }

    function applyVoucher(data: PanelData, user: PanelUser, voucher: Voucher, renewal = false) {
        if (!user.enabled) throw userError('用户暂不可用');
        if (voucher.type === 'registration') throw userError('注册卡请在登录页用于注册新账号');
        const time = now();
        if (renewal && voucher.type !== 'time') throw userError('续期需要使用时长卡');
        if (voucher.type === 'time') {
            if (user.expiresAt === null) throw userError('长期有效的用户无需时长卡');
            const expiresAt = Math.max(time, user.expiresAt) + voucher.amount * DAY_MS;
            if (!Number.isSafeInteger(expiresAt) || expiresAt > MAX_DATE_MS) throw userError('有效期超出上限');
            user.expiresAt = expiresAt;
            if (renewal) user.sessionRevision = randomUUID();
        } else {
            const limit = user.accountLimit + voucher.amount;
            if (!Number.isSafeInteger(limit)) throw userError('游戏账号额度超出上限');
            user.accountLimit = limit;
        }
        voucher.redeemedAt = time;
        voucher.redeemedBy = user.id;
        save(data, auditChange(renewal ? '登录续期' : voucher.poolId ? '领取免费卡' : '兑换卡密', user.id, user.username, `卡密尾号 ${voucher.suffix}`));
        return { user: publicUser(user), voucher: publicVoucher(voucher) };
    }

    function findAvailableVoucher(data: PanelData, rawCode: unknown) {
        const code = typeof rawCode === 'string' && rawCode.length <= 80 ? rawCode.trim().replace(/-/g, '').toUpperCase() : '';
        const hash = /^[0-9A-F]{32}$/.test(code) ? voucherHash(code) : '';
        const voucher = hash ? data.vouchers.find(entry => entry.hash === hash) : undefined;
        if (!voucher || voucher.voidedAt !== undefined || voucher.redeemedAt !== undefined) {
            throw userError('卡密无效、已兑换或已作废', 'PANEL_VOUCHER_UNAVAILABLE');
        }
        return voucher;
    }

    function redeem(data: PanelData, user: PanelUser, rawCode: unknown, renewal = false) {
        return applyVoucher(data, user, findAvailableVoucher(data, rawCode), renewal);
    }

    function newUser(data: PanelData, input: Record<string, unknown>, reservedName: string) {
        const username = normalizeUsername(input.username);
        if (!/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(username)
            || username === ADMIN_OWNER_ID || username === normalizeUsername(reservedName)) {
            throw userError('用户名须为 3–32 位字母、数字、下划线、点或连字符，并以字母或数字开头');
        }
        if (!Object.hasOwn(input, 'password')) throw userError('请设置密码');
        if (data.users.some(entry => entry.username === username)) throw userError('用户名已存在', 'PANEL_USER_CONFLICT');
        const password = input.password;
        if (typeof password !== 'string' || password.length > 256) throw userError('密码无效');
        const strength = validatePasswordStrength(password);
        if (!strength.valid) throw userError(strength.errors.join('；'));
        return update({
            id: randomUUID(), username, passwordHash: hashPassword(password), enabled: true, expiresAt: null,
            accountLimit: 1, createdAt: now(), sessionRevision: randomUUID(),
        }, input);
    }

    function poolStatus(data: PanelData, pool: FreeVoucherPool, userId?: string) {
        const redemptions = data.vouchers.filter(voucher => voucher.poolId === pool.id && voucher.redeemedBy);
        return {
            ...pool,
            remaining: Math.max(0, pool.total - redemptions.length),
            claimed: userId ? redemptions.filter(voucher => voucher.redeemedBy === userId).length : undefined,
        };
    }

    return {
        list: userList,
        get: (id: string) => {
            const user = findUser('id', id);
            return user ? publicUser(user) : null;
        },
        create(input: Record<string, unknown>, reservedName = ADMIN_OWNER_ID): PublicUser {
            const data = read();
            const user = newUser(data, input, reservedName);
            data.users.push(user);
            save(data, auditChange('创建用户', user.id, reservedName));
            return publicUser(user);
        },
        register(input: Record<string, unknown>, reservedName = ADMIN_OWNER_ID) {
            const data = read();
            const voucher = findAvailableVoucher(data, input.code);
            if (voucher.type !== 'registration') throw userError('请使用管理员发放的注册卡');
            const time = now();
            const user = newUser(data, {
                username: input.username, password: input.password, expiresAt: time + voucher.amount * DAY_MS,
            }, reservedName);
            voucher.redeemedAt = time;
            voucher.redeemedBy = user.id;
            data.users.push(user);
            save(data, auditChange('持卡注册', user.id, user.username, `卡密尾号 ${voucher.suffix}`));
            return { user: publicUser(user), sessionRevision: user.sessionRevision };
        },
        change(id: string, input: Record<string, unknown>, actor = ADMIN_OWNER_ID): PublicUser {
            if (Object.keys(input).some(key => !Object.hasOwn(USER_CHANGE_LABELS, key))) {
                throw userError('只能修改用户状态、有效期和账号额度');
            }
            const data = read();
            const { users } = data;
            const index = users.findIndex(entry => entry.id === id);
            if (index < 0) throw userError('用户不存在', 'PANEL_USER_NOT_FOUND');
            const next = update(users[index], input);
            users[index] = next;
            const fields = Object.keys(input).filter(key => Object.hasOwn(USER_CHANGE_LABELS, key));
            save(data, auditChange('更新用户', id, actor, fields.map(key => USER_CHANGE_LABELS[key]).join('、')));
            return publicUser(next);
        },
        revokeSessions(id: string, actor = ADMIN_OWNER_ID): void {
            const data = read();
            const { users } = data;
            const user = users.find(entry => entry.id === id);
            if (!user) throw userError('用户不存在', 'PANEL_USER_NOT_FOUND');
            user.sessionRevision = randomUUID();
            save(data, auditChange('撤销会话', id, actor));
        },
        disableUsers(ids: string[], actor = ADMIN_OWNER_ID): PublicUser[] {
            const data = read();
            const selected = new Set(ids);
            const users = data.users.filter(user => selected.has(user.id));
            if (users.length !== selected.size) throw userError('有用户不存在，请刷新后重试', 'PANEL_USER_NOT_FOUND');
            for (const user of users) {
                if (user.enabled) {
                    user.enabled = false;
                    user.sessionRevision = randomUUID();
                }
            }
            save(data, users.map(user => auditChange('批量停用用户', user.id, actor)));
            return users.map(publicUser);
        },
        authenticate(username: string, password: string, renewalCode?: unknown) {
            if (password.length > 256) return null;
            const user = findLoginUser(username, password);
            if (!user) return null;
            const expired = user.expiresAt !== null && user.expiresAt <= now();
            let renewal: { days: number; expiresAt: number } | undefined;
            if (expired) {
                if (renewalCode === undefined || renewalCode === '') {
                    throw userError('账号已到期，请使用时长卡续期', 'PANEL_USER_EXPIRED');
                }
                const data = read();
                const current = data.users.find(entry => entry.id === user.id);
                if (!current || current.sessionRevision !== user.sessionRevision) return null;
                const receipt = redeem(data, current, renewalCode, true);
                renewal = { days: receipt.voucher.amount, expiresAt: current.expiresAt! };
                return { user: publicUser(current), sessionRevision: current.sessionRevision, renewal };
            }
            return { user: publicUser(user), sessionRevision: user.sessionRevision, renewal };
        },
        validateSession(id: string, revision: string): PublicUser | null {
            const user = findUser('id', id);
            if (!user || !user.enabled || user.sessionRevision !== revision
                || (user.expiresAt !== null && user.expiresAt <= now())) return null;
            return publicUser(user);
        },
        listVouchers: () => read().vouchers.map(publicVoucher).reverse(),
        createVouchers(input: Record<string, unknown>, actor = ADMIN_OWNER_ID) {
            const { type, amount, count } = input;
            if ((type !== 'time' && type !== 'quota' && type !== 'registration') || typeof amount !== 'number'
                || !Number.isSafeInteger(amount) || amount <= 0 || (type !== 'quota' && amount > Math.floor((MAX_DATE_MS - now()) / DAY_MS))
                || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1 || count > 100) {
                throw userError('请选择卡密类型，填写正整数面额及 1–100 张生成数量');
            }
            const data = read();
            const issued = Array.from({ length: count }, () => {
                const code = randomBytes(16).toString('hex').toUpperCase();
                const voucher: Voucher = {
                    id: randomUUID(), hash: voucherHash(code), suffix: code.slice(-4),
                    type, amount, createdAt: now(),
                };
                data.vouchers.push(voucher);
                return { ...publicVoucher(voucher), code: code.match(/.{8}/g)!.join('-') };
            });
            save(data, auditChange('生成卡密', undefined, actor, `${type} ×${count}`));
            return issued;
        },
        voidVoucher(id: string, actor = ADMIN_OWNER_ID) {
            const data = read();
            const voucher = data.vouchers.find(entry => entry.id === id);
            if (!voucher || voucher.redeemedAt !== undefined) throw userError('卡密不存在或已兑换', 'PANEL_VOUCHER_UNAVAILABLE');
            if (voucher.voidedAt === undefined) {
                voucher.voidedAt = now();
                save(data, auditChange('作废卡密', id, actor, `卡密尾号 ${voucher.suffix}`));
            }
            return publicVoucher(voucher);
        },
        redeemVoucher(id: string, code: unknown) {
            const data = read();
            const user = data.users.find(entry => entry.id === id);
            if (!user) throw userError('用户不存在', 'PANEL_USER_NOT_FOUND');
            if (user.expiresAt !== null && user.expiresAt <= now()) throw userError('请使用时长卡续期后登录');
            return redeem(data, user, code);
        },
        listFreePools(userId?: string) {
            const data = read();
            const user = userId ? data.users.find(entry => entry.id === userId) : null;
            return data.freePools
                .filter(pool => !userId || (pool.closedAt === undefined && user && (pool.type === 'quota' || user.expiresAt !== null)))
                .map(pool => poolStatus(data, pool, userId))
                .reverse();
        },
        createFreePool(input: Record<string, unknown>, actor = ADMIN_OWNER_ID) {
            const { type, amount, total, perUser } = input;
            if ((type !== 'time' && type !== 'quota') || typeof amount !== 'number' || !Number.isSafeInteger(amount)
                || amount < 1 || (type === 'time' && amount > Math.floor(MAX_DATE_MS / DAY_MS))
                || typeof total !== 'number' || !Number.isSafeInteger(total) || total < 1 || total > 10_000
                || typeof perUser !== 'number' || !Number.isSafeInteger(perUser) || perUser < 1 || perUser > total) {
                throw userError('请选择权益类型并填写有效面额、发放总量和每人领取上限');
            }
            const data = read();
            const pool: FreeVoucherPool = { id: randomUUID(), type, amount, total, perUser, createdAt: now() };
            data.freePools.push(pool);
            save(data, auditChange('创建领卡批次', pool.id, actor, `${type} ×${total}`));
            return poolStatus(data, pool);
        },
        closeFreePool(id: string, actor = ADMIN_OWNER_ID) {
            const data = read();
            const pool = data.freePools.find(entry => entry.id === id);
            if (!pool) throw userError('发放批次不存在', 'PANEL_VOUCHER_UNAVAILABLE');
            if (pool.closedAt === undefined) {
                pool.closedAt = now();
                save(data, auditChange('结束领卡批次', id, actor));
            }
            return poolStatus(data, pool);
        },
        claimFreeVoucher(id: string, userId: string) {
            const data = read();
            const pool = data.freePools.find(entry => entry.id === id);
            const user = data.users.find(entry => entry.id === userId);
            if (!user || !user.enabled || (user.expiresAt !== null && user.expiresAt <= now())) {
                throw userError('用户暂不可用');
            }
            if (!pool || pool.closedAt !== undefined) throw userError('领取已结束', 'PANEL_VOUCHER_UNAVAILABLE');
            const status = poolStatus(data, pool, userId);
            if (!status.remaining) throw userError('本批已领完', 'PANEL_VOUCHER_UNAVAILABLE');
            if ((status.claimed ?? 0) >= pool.perUser) throw userError('已达到本批个人领取上限', 'PANEL_VOUCHER_UNAVAILABLE');
            const voucherId = randomUUID();
            const voucher: Voucher = {
                id: voucherId, suffix: voucherId.slice(-4).toUpperCase(), poolId: pool.id,
                type: pool.type, amount: pool.amount, createdAt: now(),
            };
            data.vouchers.push(voucher);
            return applyVoucher(data, user, voucher);
        },
    };
}

export { createPanelUserStore };
export const panelUsers = createPanelUserStore();
