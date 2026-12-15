import type { NextFunction, Request, Response } from 'express';
import type { AdminContext } from './context';
import { ADMIN_OWNER_ID } from '../../models/panel-users';
import { getPanelUserSession } from './panel-user-sessions';
export {};

const crypto = require('node:crypto');
const store = require('../../models/store');
const { normalizeAccountRef, resolveAccountId } = require('../../services/account-resolver');

interface AuthenticatedRequest extends Request {
    adminToken?: string;
    panelUser?: NonNullable<ReturnType<typeof getPanelUserSession>>;
}

function getClientIp(req: Request): string {
    const address = req.ip || (req as any).connection?.remoteAddress || req.socket?.remoteAddress;
    return String(address || 'unknown').replace(/^::ffff:/, '');
}

const issueToken = (): string => crypto.randomBytes(24).toString('hex');

function createAuthRequired(ctx: AdminContext) {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
        const token = String(req.headers['x-admin-token'] || '');
        if (!token || !ctx.tokens.has(token)) {
            res.status(401).json({ ok: false, error: 'Unauthorized' });
            return;
        }
        req.adminToken = token;
        next();
    };
}

function panelActorId(req: Request): string {
    return (req as AuthenticatedRequest).panelUser?.id ?? ADMIN_OWNER_ID;
}

function getOwnedAccounts(ctx: AdminContext, req: Request): any[] {
    return getAccountList(ctx).filter(account => (account.ownerId || ADMIN_OWNER_ID) === panelActorId(req));
}

function userOwnsAccount(ctx: AdminContext, userId: string, accountId: string): boolean {
    return !!accountId && getAccountList(ctx).some(account => String(account.id) === accountId
        && (account.ownerId || ADMIN_OWNER_ID) === userId);
}

const userAccountReads = new Set([
    '/friends/rankings',
    '/friends/management',
    '/task-center',
    '/activity-center/travel',
    '/activity-center/travel/map',
    '/activity-center/travel/diaries',
    '/activity-center/travel/pass',
    '/activity-center/travel/card/holders',
    '/close-friend',
    '/rare-shop',
    '/account-ledger', '/status', '/diamond', '/lands', '/bag', '/bag/seeds', '/seeds', '/daily-gifts', '/analytics', '/settings', '/settings/strategy-template',
    '/pets', '/pets/protect-logs', '/dog/skill-gifts', '/collections', '/illustrated', '/farm/interaction-items',
    '/friends', '/friends/cache', '/interact-records', '/friend-interaction-items', '/friend-blacklist', '/friend-known-gids',
    '/ranch', '/ranch-friend-blacklist', '/solar-calendar', '/farm-shops', '/props-shop', '/game-mall', '/mystery-shop',
    '/activity-center/activities', '/activity-center/ranch-activities', '/activity-center/snapshot',
    '/activity-center/maple-market', '/activity-center/maple-market/purchase-records',
]);
const userAccountWrites = new Set([
    '/friends/rankings/careers',
    '/friends/management',
    '/task-center/review',
    '/activity-center/travel/pass/claim',
    '/activity-center/travel/place',
    '/activity-center/travel/invite/send',
    '/activity-center/travel/initial/claim',
    '/activity-center/travel/letter/claim',
    '/activity-center/travel/settle/claim',
    '/activity-center/travel/food/buy',
    '/activity-center/travel/dog/withdraw',
    '/activity-center/travel/dog/deploy',
    '/activity-center/travel/card/unlock',
    '/close-friend/apply',
    '/close-friend/accept',
    '/close-friend/reject',
    '/close-friend/dissolve',
    '/close-friend/remark',
    '/close-friend/claim',
    '/rare-shop/purchase',
    '/settings/save', '/automation', '/farm/operate', '/farm/fertilize', '/farm/fertilize-all', '/farm/interaction-items/use-batch',
    '/fertilizer/buy', '/fertilizer/check-and-buy', '/bag/use', '/bag/sell', '/bag/lock', '/seeds/purchase',
    '/pets/deploy', '/pets/withdraw', '/pets/activate', '/pets/food/use', '/pets/auto-feed/run',
    '/dog/skill-gifts/claim', '/illustrated/claim', '/illustrated/clear-new',
    '/friends/clear-cache', '/friend-blacklist/toggle', '/friend-known-gids', '/friend-known-gids/remove',
    '/friend-known-gids/batch-add', '/friend-known-gids/batch-remove',
    '/ranch/illustrated/clear-new', '/ranch-friend-blacklist/toggle',
    '/farm-shops/purchase', '/props-shop/purchase', '/game-mall/purchase', '/mystery-shop/purchase', '/gift-code/redeem',
    '/activity-center/maple-market/friend-quotes', '/activity-center/maple-market/sell',
    '/activity-center/maple-market/claim-commission', '/activity-center/maple-market/claim-seeds',
    '/activity-center/maple-market/share', '/activity-center/maple-market/exchange',
]);
const userGeneralReads = new Set([
    '/game-reference',
    '/user/notifications/channels',
    '/close-friend/options',
    '/accounts', '/account-logs', '/settings/login-config', '/yyb-scan/config', '/auth/validate', '/user/me', '/user/vouchers', '/user/vouchers/free', '/user/notifications', '/ping',
    '/config/seeds', '/config/fruits', '/config/items', '/ranch/automation-options', '/pets/skills', '/illustrated/mutations',
]);
const accountIndependentReads = new Set(['/accounts', '/auth/validate', '/user/me']);

function createPanelAuth(ctx: AdminContext) {
    const adminAuth = createAuthRequired(ctx);
    return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
        const token = String(req.headers['x-admin-token'] || '');
        try {
            if (token && ctx.tokens.has(token)) {
                const ref = normalizeAccountRef(req.headers['x-account-id']);
                const ignoresAccount = req.method === 'GET' && accountIndependentReads.has(req.path)
                    || req.method === 'POST' && req.path === '/logout';
                if (!ignoresAccount && ref && ref !== 'all' && !userOwnsAccount(ctx, ADMIN_OWNER_ID, resolveAccId(ctx, ref))) {
                    return res.status(403).json({ ok: false, error: '无权访问此账号' });
                }
                return adminAuth(req, res, next);
            }
            const user = getPanelUserSession(token);
            if (!user) return res.status(401).json({ ok: false, error: 'Unauthorized' });
            req.panelUser = user;
            if ((req.method === 'GET' && userGeneralReads.has(req.path))
                || (req.method === 'POST' && (req.path === '/logout' || req.path === '/user/vouchers/redeem'
                    || req.path === '/user/notifications/read' || req.path === '/yyb-scan/config'
                    || req.path === '/yyb-scan/retry' || req.path === '/account/remark' || req.path === '/accounts/batch'
                    || req.path === '/settings/strategy-template/apply'
                    || /^\/user\/vouchers\/free\/[0-9a-f-]{36}\/claim$/.test(req.path)))) return next();
            if (req.method === 'PATCH' && (req.path === '/user/notifications/channels' || req.path === '/user/notifications/preferences' || req.path === '/user/notifications/pushplus')) return next();
            if (req.method === 'GET' && /^\/user\/notifications\/[a-f0-9-]{36}\/renewal$/.test(req.path)) return next();
            if ((req.method === 'POST' && req.path === '/yyb-scan/tasks')
                || (req.method === 'GET' && /^\/yyb-scan\/tasks\/[a-f0-9]{64}\/(?:qr|status)$/.test(req.path))
                || (req.method === 'POST' && /^\/yyb-scan\/tasks\/[a-f0-9]{64}\/complete$/.test(req.path))
                || (req.method === 'DELETE' && /^\/yyb-scan\/tasks\/[a-f0-9]{64}$/.test(req.path))) return next();

            const action = req.method === 'POST' && /^\/accounts\/([1-9]\d*)\/(?:start|stop)$/.exec(req.path);
            const accountId = action ? action[1] : normalizeAccountRef(req.headers['x-account-id']);
            const queryId = req.query.accountId;
            const scopedLog = req.method === 'GET' && req.path === '/logs'
                && (queryId === undefined || queryId === accountId);
            const read = req.method === 'GET' && (userAccountReads.has(req.path) || /^\/friend\/\d+\/lands$/.test(req.path));
            const write = req.method === 'POST' && (userAccountWrites.has(req.path)
                || /^\/friend\/\d+\/(?:op|delete|interaction-items\/(?:use-batch|use-farm))$/.test(req.path)
                || /^\/ranch\/[a-z-]+(?:\/quote)?$/.test(req.path)
                || /^\/(?:solar-calendar|collections)\/[a-z-]+$/.test(req.path));
            if ((action || scopedLog || read || write)
                && userOwnsAccount(ctx, user.id, accountId)) return next();
            return res.status(403).json({ ok: false, error: '无权访问此功能或账号' });
        } catch (error) {
            return handleApiError(res, error);
        }
    };
}

function getAccountList(ctx: AdminContext): any[] {
    try {
        if (ctx.provider && typeof ctx.provider.getAccounts === 'function') {
            const data = ctx.provider.getAccounts();
            if (Array.isArray(data?.accounts)) return data.accounts;
        }
    } catch {
        // Fall back to persistent storage.
    }
    const data = store.getAccounts ? store.getAccounts() : { accounts: [] };
    return Array.isArray(data.accounts) ? data.accounts : [];
}

const isSoftRuntimeError = (err: any): boolean => {
    const message = String(typeof err === 'string' ? err : err?.message || '');
    return message === '账号未运行' || message === 'API Timeout';
};

function isGatewayProtocolError(err: any): boolean {
    const message = String(typeof err === 'string' ? err : err?.message || '').trim();
    return String(err?.name || '') === 'GatewayError'
        || typeof err?.errorMessage === 'string'
        || typeof err?.error_message === 'string'
        || /^(?:[\w-]+\.)+[\w-]+(?:\s+.*?)?\bcode=\d+(?:\s|$)/.test(message);
}

function getProtocolErrorMessage(err: any): string {
    const direct = String(err?.errorMessage || err?.error_message || '').trim();
    if (direct) return direct;

    const message = String(typeof err === 'string' ? err : err?.message || '').trim();
    if (!isGatewayProtocolError(err)) return '';
    return message.match(/\bcode=\d+\b\s*(.*)$/)?.[1]?.trim() || '';
}

function handleApiError(res: Response, err: any): void {
    const protocolMessage = getProtocolErrorMessage(err);
    const payload: any = {
        ok: false,
        error: protocolMessage || (typeof err === 'string' ? err : err?.message) || 'Unknown error',
    };
    if (protocolMessage) payload.errorMessage = protocolMessage;
    const errorCode = Number(err?.code);
    if (Number.isFinite(errorCode) && errorCode !== 0) payload.errorCode = errorCode;
    if (isSoftRuntimeError(err) || isGatewayProtocolError(err)) {
        res.json(payload);
        return;
    }
    res.status(500).json(payload);
}

function resolveAccId(ctx: AdminContext, rawRef: any): string {
    const input = normalizeAccountRef(rawRef);
    if (!input) return '';
    if (ctx.provider && typeof ctx.provider.resolveAccountId === 'function') {
        const resolvedByProvider = normalizeAccountRef(ctx.provider.resolveAccountId(input));
        if (resolvedByProvider) return resolvedByProvider;
    }
    return resolveAccountId(getAccountList(ctx), input) || input;
}

function getAccId(ctx: AdminContext, req: Request): string {
    if ((req as AuthenticatedRequest).panelUser) return normalizeAccountRef(req.headers['x-account-id']);
    const ref = normalizeAccountRef(req.headers['x-account-id']);
    return ref === 'all' ? '' : resolveAccId(ctx, ref);
}

function buildKnownFriendGidSettings(accountId: string): {
    knownFriendGids: any[];
    knownFriendGidSyncCooldownSec: number;
    friendsListCacheTtlSec: number;
} {
    return {
        knownFriendGids: store.getKnownFriendGids(accountId),
        knownFriendGidSyncCooldownSec: store.getKnownFriendGidSyncCooldownSec(accountId),
        friendsListCacheTtlSec: store.getFriendsListCacheTtlSec(accountId),
    };
}

module.exports = {
    getClientIp,
    issueToken,
    createAuthRequired,
    createPanelAuth,
    userOwnsAccount,
    getAccountList,
    getOwnedAccounts,
    panelActorId,
    isSoftRuntimeError,
    isGatewayProtocolError,
    getProtocolErrorMessage,
    handleApiError,
    resolveAccId,
    getAccId,
    buildKnownFriendGidSettings,
};
