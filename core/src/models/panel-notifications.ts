import { randomUUID } from 'node:crypto';
import type { Account } from '../types/account';
import { ADMIN_OWNER_ID } from './panel-users';
import { openPanelSecret, sealPanelSecret } from './panel-secrets';

const { getDataFile } = require('../config/runtime-paths');
const { readJsonFileStrict, writeJsonFileAtomic } = require('../services/json-db');

type NotificationType = 'offline' | 'renewal' | 'event';
interface NotificationInput {
    type: NotificationType;
    accountId: string;
    accountCreatedAt?: number;
    dedupeKey?: string;
    title: string;
    text: string;
}
interface Notification extends NotificationInput {
    id: string;
    ownerId: string;
    createdAt: number;
    readAt: number | null;
}
interface Preferences { offline: boolean; event: boolean; }
interface Inbox {
    notifications: Notification[];
    preferences: Record<string, Preferences>;
    pushplus?: Record<string, string>;
    sealedPushplus?: Record<string, string>;
}
const DEFAULT_PREFERENCES = { offline: true, event: true };
const MAX_PER_OWNER = 100;

export function createPanelNotificationStore(filePath = getDataFile('panel-notifications.json'), now = Date.now) {
    function read(): Inbox {
        const data = readJsonFileStrict(filePath, () => ({ notifications: [], preferences: {} }));
        if (!Array.isArray(data?.notifications) || !data.preferences || typeof data.preferences !== 'object') {
            throw new Error('通知记录格式无效');
        }
        if (data.pushplus) {
            const sealed = { ...data.sealedPushplus };
            for (const [owner, token] of Object.entries(data.pushplus)) {
                if (typeof token === 'string' && token && !Object.hasOwn(sealed, owner)) {
                    Object.defineProperty(sealed, owner, {
                        value: sealPanelSecret(token, `pushplus:${owner}`), enumerable: true, writable: true, configurable: true,
                    });
                }
            }
            data.sealedPushplus = sealed;
            delete data.pushplus;
            writeJsonFileAtomic(filePath, data);
        }
        return data;
    }

    function preferences(data: Inbox, ownerId: string): Preferences {
        return Object.hasOwn(data.preferences, ownerId)
            ? { ...DEFAULT_PREFERENCES, ...data.preferences[ownerId] }
            : { ...DEFAULT_PREFERENCES };
    }

    return {
        inbox(ownerId: string) {
            const data = read();
            return {
                preferences: preferences(data, ownerId),
                pushplusConfigured: !!data.sealedPushplus && Object.hasOwn(data.sealedPushplus, ownerId),
                notifications: data.notifications.filter(item => item.ownerId === ownerId)
                    .reverse().map(({ ownerId: _owner, accountCreatedAt: _accountCreatedAt, dedupeKey: _dedupeKey, ...item }) => item),
            };
        },
        getPushplusToken(ownerId: string): string {
            const tokens = read().sealedPushplus;
            return tokens && Object.hasOwn(tokens, ownerId) ? openPanelSecret(tokens[ownerId], `pushplus:${ownerId}`) : '';
        },
        setPushplusToken(ownerId: string, input: unknown): boolean {
            if (typeof input !== 'string' || (input && !/^[a-z0-9]{16,128}$/i.test(input))) {
                throw Object.assign(new Error('PushPlus Token 格式无效'), { code: 'INVALID_PUSHPLUS_TOKEN' });
            }
            const data = read();
            data.sealedPushplus = { ...(data.sealedPushplus || {}) };
            if (input) Object.defineProperty(data.sealedPushplus, ownerId, {
                value: sealPanelSecret(input, `pushplus:${ownerId}`), enumerable: true, writable: true, configurable: true,
            });
            else delete data.sealedPushplus[ownerId];
            writeJsonFileAtomic(filePath, data);
            return !!input;
        },
        getRenewalNotice(ownerId: string, id: string) {
            const time = now();
            return read().notifications.find(item => item.ownerId === ownerId && item.id === id
                && item.type === 'renewal' && item.createdAt <= time && time - item.createdAt < 15 * 60_000) ?? null;
        },
        setPreferences(ownerId: string, input: Record<string, unknown>) {
            const data = read();
            const result = preferences(data, ownerId);
            for (const key of ['offline', 'event'] as const) {
                if (typeof input[key] === 'boolean') result[key] = input[key];
            }
            Object.defineProperty(data.preferences, ownerId, { value: result, enumerable: true, configurable: true, writable: true });
            writeJsonFileAtomic(filePath, data);
            return result;
        },
        add(ownerId: string, input: NotificationInput) {
            if (!ownerId) return null;
            const data = read();
            const option = input.type === 'event' ? 'event' : 'offline';
            if (!preferences(data, ownerId)[option]) return null;
            const title = String(input.title).slice(0, 160);
            const text = String(input.text).slice(0, 1200);
            const time = now();
            if (input.dedupeKey && data.notifications.some(item => item.ownerId === ownerId
                && item.type === input.type && item.accountId === input.accountId
                && item.accountCreatedAt === input.accountCreatedAt && item.dedupeKey === input.dedupeKey)) return null;
            if (input.type !== 'event' && data.notifications.some(item => item.ownerId === ownerId
                && item.type === input.type && item.accountId === input.accountId
                && item.accountCreatedAt === input.accountCreatedAt && item.text === text
                && time - item.createdAt < 60_000)) return null;
            const owned = data.notifications.filter(item => item.ownerId === ownerId);
            if (owned.length >= MAX_PER_OWNER) {
                const evicted = new Set(owned.slice(0, owned.length - MAX_PER_OWNER + 1).map(item => item.id));
                data.notifications = data.notifications.filter(item => !evicted.has(item.id));
            }
            const item = {
                id: randomUUID(), ownerId, accountId: input.accountId, title, text,
                type: input.type, createdAt: time, readAt: null,
                accountCreatedAt: input.accountCreatedAt, dedupeKey: input.dedupeKey,
            };
            data.notifications.push(item);
            writeJsonFileAtomic(filePath, data);
            return item.id;
        },
        markRead(ownerId: string, id?: string) {
            const data = read();
            const time = now();
            let marked = 0;
            for (const item of data.notifications) {
                if (item.ownerId !== ownerId || item.readAt !== null || (id !== undefined && item.id !== id)) continue;
                item.readAt = time;
                marked++;
            }
            if (marked) writeJsonFileAtomic(filePath, data);
            return marked;
        },
    };
}

export const panelNotifications = createPanelNotificationStore();

export function findRenewalNoticeAccount(ownerId: string, noticeId: string, accounts: Account[]): Account | undefined {
    if (!/^[a-f0-9-]{36}$/.test(noticeId)) return undefined;
    const notice = panelNotifications.getRenewalNotice(ownerId, noticeId);
    if (!notice) return undefined;
    return accounts.find(account => account.id === notice.accountId && account.platform === 'wx'
        && (account.ownerId || ADMIN_OWNER_ID) === ownerId
        && (notice.accountCreatedAt === undefined ? account.createdAt <= notice.createdAt : account.createdAt === notice.accountCreatedAt));
}
