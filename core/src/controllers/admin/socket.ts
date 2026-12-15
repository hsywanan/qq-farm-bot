/**
 * Socket.IO setup and realtime emit functions.
 */
import { ADMIN_OWNER_ID } from '../../models/panel-users';
import type { AdminContext } from './context';
import { getPanelUserSession } from './panel-user-sessions';
export {};

const fs = require('node:fs');
const path = require('node:path');
const { Server } = require('socket.io');
const SocketIOServer = Server;
const { getRuntimePaths } = require('../../config/runtime-paths');
const { getActiveWebBuildId } = require('./web-version');

const {
    resolveAccId,
    userOwnsAccount,
    getAccountList,
} = require('./middleware');

function applySocketSubscription(ctx: AdminContext, socket: any, accountRef: string = ''): void {
    const incoming = String(accountRef || '').trim();

    for (const room of socket.rooms) {
        if (room.startsWith('account:')) socket.leave(room);
    }
    const ownerId = socket.data.panelUserId ?? ADMIN_OWNER_ID;
    const resolved = incoming && incoming !== 'all'
        ? (socket.data.panelUserId ? incoming : resolveAccId(ctx, incoming)) : '';
    socket.data.accountId = '';
    if (resolved && !userOwnsAccount(ctx, ownerId, resolved)) {
        socket.emit('subscribed', { accountId: '', denied: true });
        socket.emit('logs:snapshot', { accountId: '', logs: [] });
        return;
    }
    if (resolved) {
        socket.join('account:' + resolved);
        socket.data.accountId = resolved;
    }
    socket.emit('subscribed', { accountId: socket.data.accountId || 'all' });

    try {
        const targetId = socket.data.accountId || '';
        if (targetId && ctx.provider && typeof ctx.provider.getStatus === 'function') {
            const currentStatus = ctx.provider.getStatus(targetId);
            socket.emit('status:update', { accountId: targetId, status: currentStatus });
        }
        if (ctx.provider && typeof ctx.provider.getLogs === 'function') {
            // 冗余缓存：逐块务农日志密集，前端要先聚合再截断，快照给足原始行
            let currentLogs: any[] = targetId ? ctx.provider.getLogs(targetId, { limit: 500 }) : [];
            if (!Array.isArray(currentLogs)) currentLogs = [];

            socket.emit('logs:snapshot', {
                accountId: targetId || 'all',
                logs: currentLogs,
            });
        }
        if (!socket.data.panelUserId && ctx.provider && typeof ctx.provider.getAccountLogs === 'function') {
            let currentAccountLogs: any[] = ctx.provider.getAccountLogs(100);
            const ownedIds = new Set(getAccountList(ctx).filter((account: any) => (account.ownerId || ADMIN_OWNER_ID) === ownerId)
                .map((account: any) => String(account.id)));
            currentAccountLogs = Array.isArray(currentAccountLogs)
                ? currentAccountLogs.filter(entry => ownedIds.has(String(entry?.accountId || ''))) : [];

            socket.emit('account-logs:snapshot', {
                logs: currentAccountLogs,
            });
        }
    } catch {
        // ignore snapshot push errors
    }
}

function setupSocketIO(ctx: AdminContext): void {
    ctx.io = new SocketIOServer(ctx.server as any, {
        path: '/socket.io',
        cors: {
            origin: '*',
            methods: ['GET', 'POST'],
            allowedHeaders: ['x-admin-token', 'x-account-id'],
        },
    });

    ctx.io.use((socket: any, next: (err?: Error) => void) => {
        const authToken = socket.handshake.auth && socket.handshake.auth.token
            ? String(socket.handshake.auth.token)
            : '';
        const headerToken = socket.handshake.headers && socket.handshake.headers['x-admin-token']
            ? String(socket.handshake.headers['x-admin-token'])
            : '';
        const token = authToken || headerToken;
        try {
            if (!token) return next(new Error('Unauthorized'));
            if (!ctx.tokens.has(token)) {
                const user = getPanelUserSession(token);
                if (!user) return next(new Error('Unauthorized'));
                socket.data.panelUserId = user.id;
            }
        } catch {
            return next(new Error('Unauthorized'));
        }
        socket.data.adminToken = token;
        return next();
    });

    let lastNotifiedBuildId = getActiveWebBuildId();
    let webWatchTimer: ReturnType<typeof setTimeout> | null = null;
    let webWatcher: any = null;

    const notifyIfWebChanged = () => {
        const nextBuildId = getActiveWebBuildId();
        if (nextBuildId && nextBuildId !== lastNotifiedBuildId) {
            lastNotifiedBuildId = nextBuildId;
            ctx.io?.emit('panel:version', { webBuildId: nextBuildId, ts: Date.now() });
        }
    };

    try {
        const pointerFile = getRuntimePaths().webRootPointerFile;
        const pointerDir = path.dirname(pointerFile);
        const pointerName = path.basename(pointerFile);
        if (fs.existsSync(pointerDir)) {
            webWatcher = fs.watch(pointerDir, (_eventType: string, filename: string | Buffer | null) => {
                if (filename && String(filename) !== pointerName) return;
                if (webWatchTimer) clearTimeout(webWatchTimer);
                webWatchTimer = setTimeout(notifyIfWebChanged, 150);
                webWatchTimer.unref?.();
            });
            webWatcher.unref?.();
            webWatcher.on?.('error', () => {
                // ignore watcher errors on ephemeral filesystems
            });
        }
    } catch {
        // ignore fs.watch unsupported environments
    }

    ctx.server?.once('close', () => {
        if (webWatchTimer) {
            clearTimeout(webWatchTimer);
            webWatchTimer = null;
        }
        try {
            webWatcher?.close?.();
        } catch {
            // ignore close error
        }
        webWatcher = null;
    });

    ctx.io.on('connection', (socket: any) => {
        const initialAccountRef = (socket.handshake.auth && socket.handshake.auth.accountId)
            || (socket.handshake.query && socket.handshake.query.accountId)
            || '';
        try {
            if (!checkSocketSession(ctx, socket)) return socket.disconnect(true);
            applySocketSubscription(ctx, socket, initialAccountRef);
        } catch {
            return socket.disconnect(true);
        }
        socket.emit('ready', { ok: true, ts: Date.now(), webBuildId: getActiveWebBuildId() });

        socket.on('subscribe', (payload: any) => {
            try {
                if (!checkSocketSession(ctx, socket)) return socket.disconnect(true);
                const body = (payload && typeof payload === 'object') ? payload : {};
                applySocketSubscription(ctx, socket, body.accountId || '');
            } catch {
                socket.disconnect(true);
            }
        });
    });
}

function checkSocketSession(ctx: AdminContext, socket: any): boolean {
    const { adminToken, panelUserId } = socket.data;
    return panelUserId ? getPanelUserSession(adminToken)?.id === panelUserId : ctx.tokens.has(adminToken);
}

function emitToAccount(ctx: AdminContext, accountId: string, event: string, data: any): void {
    const io = ctx.io;
    if (!io) return;
    const room = `account:${accountId}`;
    for (const socketId of io.sockets.adapter.rooms.get(room) ?? []) {
        const socket = io.sockets.sockets.get(socketId);
        if (!socket) continue;
        try {
            if (!checkSocketSession(ctx, socket)) {
                socket.disconnect(true);
                continue;
            }
            if (!userOwnsAccount(ctx, socket.data.panelUserId ?? ADMIN_OWNER_ID, accountId)) {
                socket.leave(room);
                socket.data.accountId = '';
                continue;
            }
            socket.emit(event, data);
        } catch {
            socket.disconnect(true);
        }
    }
}

function emitRealtimeStatus(ctx: AdminContext, accountId: string, status: any): void {
    if (!ctx.io) return;
    const id = String(accountId || '').trim();
    if (!id) return;

    // 推送到特定账号房间（只有订阅了该账号的用户能收到）
    emitToAccount(ctx, id, 'status:update', { accountId: id, status });
}

function emitRealtimeLog(ctx: AdminContext, entry: any): void {
    if (!ctx.io) return;
    const payload = (entry && typeof entry === 'object') ? entry : {};
    const id = String(payload.accountId || '').trim();

    // 如果没有指定账号ID，不推送给任何人（防止数据泄露）
    if (!id) return;

    // 推送到特定账号房间（只有订阅了该账号的用户能收到）
    emitToAccount(ctx, id, 'log:new', payload);
}

function emitRealtimeAccountLog(ctx: AdminContext, entry: any): void {
    if (!ctx.io) return;
    const payload = (entry && typeof entry === 'object') ? entry : {};
    const id = String(payload.accountId || '').trim();

    // 如果没有指定账号ID，不推送给任何人（防止数据泄露）
    if (!id) return;

    // 推送到特定账号房间（只有订阅了该账号的用户能收到）
    emitToAccount(ctx, id, 'account-log:new', payload);
}

module.exports = {
    setupSocketIO,
    emitRealtimeStatus,
    emitRealtimeLog,
    emitRealtimeAccountLog,
};
