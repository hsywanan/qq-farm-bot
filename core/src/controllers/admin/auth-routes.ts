import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
import { ADMIN_OWNER_ID, panelUsers } from '../../models/panel-users';
import { findRenewalNoticeAccount, panelNotifications } from '../../models/panel-notifications';
import { verifyAdminTotp } from '../../models/admin-totp';
import { listPanelAudit, insertAudit, withPanelDatabase } from '../../models/panel-database';
import { addPanelUserSession, getPanelUserSession, removePanelUserSession } from './panel-user-sessions';
export {};

const { version } = require('../../../package.json');
const { getRuntimeConfig } = require('../../config/config');
const { createModuleLogger } = require('../../services/logger');
const adminStore = require('../../models/admin-store');
const authSecurity = require('../../models/auth-security');
const { getAccounts } = require('../../models/store/accounts');
const { getActiveWebBuildId } = require('./web-version');

const {
    getClientIp,
    issueToken,
    createAuthRequired,
    createPanelAuth,
    getAccId,
    handleApiError,
} = require('./middleware');

const adminLogger = createModuleLogger('admin');

function mountAuthRoutes(app: Application, ctx: AdminContext): void {
    const authRequired = createAuthRequired(ctx);
    const panelAuth = createPanelAuth(ctx);
    const setupTokens = new Map<string, number>();
    function credentialsAuth(req: Request, res: Response, next: any) {
        const token = String(req.headers['x-admin-token'] || '');
        if ((setupTokens.get(token) ?? 0) > Date.now() && adminStore.getAdminInfo().mustChangePassword) return next();
        return authRequired(req, res, next);
    }

    app.post('/api/login', (req: Request, res: Response) => {
        let auditActor = 'anonymous';
        const auditAt = Date.now();
        res.once('finish', () => {
            try {
                withPanelDatabase(require('../../config/runtime-paths').getDataFile('panel-users.json'), db => insertAudit(db, {
                    actor: auditActor, action: 'panel.login', at: auditAt,
                    details: JSON.stringify({ ip: getClientIp(req), status: res.statusCode, outcome: res.statusCode < 400 ? 'accepted' : 'rejected' }),
                }));
            } catch { /* Authentication responses must not disclose audit storage failures. */ }
        });
        const { username, password, renewalCode, totp } = req.body || {};
        if (typeof username !== 'string' || typeof password !== 'string'
            || !username || !password || username.length > 64 || password.length > 256) {
            return res.status(401).json({ ok: false, error: '请输入用户名和密码' });
        }

        const clientIp = getClientIp(req);
        if (String(username) !== adminStore.getAdminInfo().username) {
            try {
                authSecurity.loadLoginAttempts();
                const rateLimit = authSecurity.checkRateLimit(clientIp);
                if (!rateLimit.allowed) return res.status(429).json({
                    ok: false, error: rateLimit.message, errorType: 'rate_limit', remainingMs: rateLimit.remainingMs,
                });
                const identity = username.trim().toLowerCase();
                if (/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(identity)) {
                    const identityLimit = authSecurity.checkRateLimit(`panel-user:${identity}`);
                    if (!identityLimit.allowed) return res.status(429).json({
                        ok: false, error: identityLimit.message, errorType: 'rate_limit', remainingMs: identityLimit.remainingMs,
                    });
                }
                const result = panelUsers.authenticate(String(username), String(password), renewalCode);
                if (!result) return res.status(401).json({ ok: false, error: '用户名或密码错误，或用户暂不可用', errorType: 'invalid_credentials' });
                if (result.renewal) return res.json({ ok: true, data: { renewal: result.renewal } });
                if (renewalCode) return res.status(409).json({ ok: false, error: '账号当前有效，请返回后重新登录' });
                const token = issueToken();
                auditActor = result.user.id;
                addPanelUserSession(token, result.user.id, result.sessionRevision);
                return res.json({ ok: true, data: { token, role: 'user', user: result.user } });
            } catch (error) {
                if ((error as { code?: string })?.code === 'PANEL_USER_EXPIRED') {
                    return res.status(403).json({ ok: false, error: '账号已到期，请使用时长卡续期', errorType: 'account_expired' });
                }
                return handleUserError(res, error);
            }
        }
        const result = adminStore.validateAdmin(String(username), String(password), clientIp);
        if (result?.error) {
            const statusCode = result.error === 'rate_limit' ? 429 : result.error === 'locked' ? 423 : 401;
            adminLogger.warn('登录失败', { username, error: result.error, ip: clientIp });
            return res.status(statusCode).json({
                ok: false,
                error: result.message,
                errorType: result.error,
                remainingMs: result.remainingMs,
            });
        }
        if (result.mustChangePassword && (!['127.0.0.1', '::1'].includes(clientIp)
            || req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || req.headers['cf-connecting-ip'])) {
            return res.status(403).json({ ok: false, error: '请在本机初始化管理员密码，或配置 FARM_ADMIN_INITIAL_PASSWORD 后重启' });
        }
        try {
            if (!verifyAdminTotp(totp)) {
                const rate = totp ? authSecurity.checkRateLimit('admin:totp') : { allowed: true };
                if (!rate.allowed) return res.status(429).json({
                    ok: false, error: rate.message, errorType: 'rate_limit', remainingMs: rate.remainingMs,
                });
                return res.status(401).json({ ok: false, error: '请输入有效的六位管理员验证码', errorType: 'totp_required' });
            }
        } catch {
            return res.status(503).json({ ok: false, error: '管理员二次验证暂不可用，请检查服务配置' });
        }

        const token = issueToken();
        auditActor = ADMIN_OWNER_ID;
        if (result.mustChangePassword) {
            const now = Date.now();
            for (const [key, expiresAt] of setupTokens) if (expiresAt <= now) setupTokens.delete(key);
            setupTokens.set(token, now + 5 * 60_000);
        } else {
            ctx.tokens.add(token);
        }
        adminLogger.info('超级管理员登录成功', { username: result.username, ip: clientIp });
        return res.json({
            ok: true,
            data: {
                token,
                role: 'admin',
                user: { username: result.username },
                mustChangePassword: result.mustChangePassword === true,
            },
        });
    });

    app.post('/api/register', (req: Request, res: Response) => {
        res.set('Cache-Control', 'no-store');
        try {
            authSecurity.loadLoginAttempts();
            const rateLimit = authSecurity.checkRateLimit(getClientIp(req));
            if (!rateLimit.allowed) return res.status(429).json({
                ok: false, error: rateLimit.message, errorType: 'rate_limit', remainingMs: rateLimit.remainingMs,
            });
            const registered = panelUsers.register(req.body || {}, adminStore.getAdminInfo().username);
            const token = issueToken();
            addPanelUserSession(token, registered.user.id, registered.sessionRevision);
            adminLogger.info('普通用户使用注册卡注册', { userId: registered.user.id });
            return res.status(201).json({ ok: true, data: { token, role: 'user', user: registered.user } });
        } catch (error) {
            return handleUserError(res, error);
        }
    });

    app.post('/api/user/change-password', authRequired, (req: Request, res: Response) => {
        const { oldPassword, newPassword } = req.body || {};
        if (!oldPassword || !newPassword) {
            return res.status(400).json({ ok: false, error: '请提供原密码和新密码' });
        }
        const result = adminStore.changePassword(String(oldPassword), String(newPassword));
        if (result.ok) {
            ctx.tokens.clear();
            ctx.io?.disconnectSockets(true);
        }
        return res.json(result);
    });

    app.post('/api/admin/credentials', credentialsAuth, (req: Request, res: Response) => {
        const { oldPassword, newPassword = '', newUsername = '' } = req.body || {};
        if (![oldPassword, newPassword, newUsername].every(value => typeof value === 'string') || !oldPassword) {
            return res.status(400).json({ ok: false, error: '请输入当前密码' });
        }
        try {
            const reservedNames = newUsername.trim() ? panelUsers.list().map(user => user.username) : [];
            const result = adminStore.changeCredentials(oldPassword, newPassword, newUsername, reservedNames);
            if (result.ok) {
                setupTokens.clear();
                ctx.tokens.clear();
                ctx.io?.disconnectSockets(true);
                adminLogger.info('超级管理员登录凭据已更新');
            }
            return res.json(result);
        } catch (error) {
            return handleApiError(res, error);
        }
    });

    app.use('/api', (req: Request, res: Response, next: any) => {
        if (req.path === '/login' || req.path === '/game-version') return next();
        return panelAuth(req, res, next);
    });

    app.get('/api/ping', (_req: Request, res: Response) => {
        res.json({ ok: true, data: { ok: true, uptime: process.uptime(), version, webBuildId: getActiveWebBuildId() } });
    });

    app.get('/api/game-version', async (_req: Request, res: Response) => {
        const { clientVersion, wxClientVersion } = getRuntimeConfig();
        const { getServiceSummary } = require('../../session/ipc');
        res.json({ ok: true, clientVersion, wxClientVersion, botVersion: version, serviceSummary: await getServiceSummary() });
    });

    app.get('/api/auth/validate', (_req: Request, res: Response) => {
        res.json({ ok: true, data: { valid: true } });
    });

    app.get('/api/scheduler', async (req: Request, res: Response) => {
        try {
            const id = getAccId(ctx, req);
            if (ctx.provider && typeof ctx.provider.getSchedulerStatus === 'function') {
                const { runtime: _runtime, ...data } = await ctx.provider.getSchedulerStatus(id);
                return res.json({ ok: true, data });
            }
            return res.json({
                ok: true,
                data: {
                    worker: null,
                    workerError: 'DataProvider does not support scheduler status',
                },
            });
        } catch (e: any) {
            return handleApiError(res, e);
        }
    });

    app.post('/api/logout', (req: Request, res: Response) => {
        const token = String(req.headers['x-admin-token'] || '');
        if ((req as any).panelUser) removePanelUserSession(token);
        else if (token) ctx.tokens.delete(token);
        if (ctx.io && token) {
            for (const socket of ctx.io.sockets.sockets.values()) {
                if (String((socket.data as any).adminToken || '') === String(token)) socket.disconnect(true);
            }
        }
        res.json({ ok: true });
    });

    app.get('/api/user/me', (req: Request, res: Response) => {
        const user = (req as any).panelUser;
        res.json({ ok: true, data: user ? { ...user, role: 'user' } : adminStore.getAdminInfo() });
    });

    const notificationOwner = (req: Request) => (req as any).panelUser?.id || ADMIN_OWNER_ID;
    app.get('/api/user/notifications', (req: Request, res: Response) => {
        try {
            return res.json({ ok: true, data: panelNotifications.inbox(notificationOwner(req)) });
        } catch (error) {
            return handleApiError(res, error);
        }
    });
    app.post('/api/user/notifications/read', (req: Request, res: Response) => {
        try {
            const id = req.body?.id;
            if (id !== undefined && (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id))) {
                return res.status(400).json({ ok: false, error: '通知编号无效' });
            }
            return res.json({ ok: true, data: { marked: panelNotifications.markRead(notificationOwner(req), id) } });
        } catch (error) {
            return handleApiError(res, error);
        }
    });
    app.patch('/api/user/notifications/preferences', (req: Request, res: Response) => {
        try {
            return res.json({ ok: true, data: panelNotifications.setPreferences(notificationOwner(req), req.body || {}) });
        } catch (error) {
            return handleApiError(res, error);
        }
    });
    app.patch('/api/user/notifications/pushplus', (req: Request, res: Response) => {
        try {
            const configured = panelNotifications.setPushplusToken(notificationOwner(req), req.body?.token);
            return res.json({ ok: true, data: { configured } });
        } catch (error: any) {
            if (error?.code === 'INVALID_PUSHPLUS_TOKEN') return res.status(400).json({ ok: false, error: error.message });
            return handleApiError(res, error);
        }
    });
    app.get('/api/user/notifications/:id/renewal', (req: Request, res: Response) => {
        try {
            const ownerId = notificationOwner(req);
            res.set('Cache-Control', 'no-store');
            const account = findRenewalNoticeAccount(ownerId, String(req.params.id), getAccounts().accounts);
            if (!account) {
                return res.status(404).json({ ok: false, error: '重新授权链接已失效，请在通知中心查看' });
            }
            return res.json({ ok: true, data: { accountId: account.id } });
        } catch (error) {
            return handleApiError(res, error);
        }
    });

    // These routes use the existing administrator-only session middleware.
    function handleUserError(res: Response, error: any) {
        const status = {
            INVALID_PANEL_USER: 400,
            PANEL_USER_CONFLICT: 409,
            PANEL_USER_NOT_FOUND: 404,
            PANEL_VOUCHER_UNAVAILABLE: 409,
        }[String(error?.code)];
        if (status) return res.status(status).json({ ok: false, error: error.message });
        return handleApiError(res, error);
    }

    app.get('/api/user/vouchers', (req: Request, res: Response) => {
        const user = (req as any).panelUser;
        if (!user) return res.status(403).json({ ok: false, error: '请使用普通用户账号查看卡密记录' });
        try {
            return res.json({ ok: true, data: panelUsers.listVouchers().filter(voucher => voucher.redeemedBy === user.id) });
        } catch (error) {
            return handleUserError(res, error);
        }
    });

    app.post('/api/user/vouchers/redeem', (req: Request, res: Response) => {
        const user = (req as any).panelUser;
        if (!user) return res.status(403).json({ ok: false, error: '请使用普通用户账号兑换' });
        try {
            const redemption = panelUsers.redeemVoucher(user.id, req.body?.code);
            adminLogger.info('面板用户兑换卡密', { userId: user.id, voucherId: redemption.voucher.id });
            return res.json({ ok: true, data: redemption });
        } catch (error) {
            return handleUserError(res, error);
        }
    });

    app.get('/api/user/vouchers/free', (req: Request, res: Response) => {
        const user = (req as any).panelUser;
        if (!user) return res.status(403).json({ ok: false, error: '请使用普通用户账号领取' });
        try {
            return res.json({ ok: true, data: panelUsers.listFreePools(user.id) });
        } catch (error) {
            return handleUserError(res, error);
        }
    });

    app.post('/api/user/vouchers/free/:id/claim', (req: Request, res: Response) => {
        const user = (req as any).panelUser;
        if (!user) return res.status(403).json({ ok: false, error: '请使用普通用户账号领取' });
        try {
            const data = panelUsers.claimFreeVoucher(String(req.params.id), user.id);
            adminLogger.info('面板用户领取免费卡', { userId: user.id, voucherId: data.voucher.id, poolId: data.voucher.poolId });
            return res.json({ ok: true, data });
        } catch (error) {
            return handleUserError(res, error);
        }
    });

    app.get('/api/admin/vouchers', (_req: Request, res: Response) => {
        try {
            const usernames = new Map(panelUsers.list().map(user => [user.id, user.username]));
            const data = panelUsers.listVouchers().map(voucher => ({
                ...voucher, redeemedByName: voucher.redeemedBy ? usernames.get(voucher.redeemedBy) : undefined,
            }));
            return res.json({ ok: true, data });
        } catch (error) {
            return handleUserError(res, error);
        }
    });

    app.post('/api/admin/vouchers', (req: Request, res: Response) => {
        try {
            const data = panelUsers.createVouchers(req.body || {}, adminStore.getAdminInfo().username);
            adminLogger.info('生成卡密', { type: data[0].type, amount: data[0].amount, count: data.length });
            return res.status(201).json({ ok: true, data });
        } catch (error) {
            return handleUserError(res, error);
        }
    });

    app.post('/api/admin/vouchers/:id/void', (req: Request, res: Response) => {
        try {
            const data = panelUsers.voidVoucher(String(req.params.id), adminStore.getAdminInfo().username);
            adminLogger.info('作废卡密', { voucherId: data.id });
            return res.json({ ok: true, data });
        } catch (error) {
            return handleUserError(res, error);
        }
    });

    app.get('/api/admin/free-voucher-pools', (_req: Request, res: Response) => {
        try {
            return res.json({ ok: true, data: panelUsers.listFreePools() });
        } catch (error) {
            return handleUserError(res, error);
        }
    });

    app.post('/api/admin/free-voucher-pools', (req: Request, res: Response) => {
        try {
            const data = panelUsers.createFreePool(req.body || {}, adminStore.getAdminInfo().username);
            adminLogger.info('创建免费领卡批次', { poolId: data.id });
            return res.status(201).json({ ok: true, data });
        } catch (error) {
            return handleUserError(res, error);
        }
    });

    app.post('/api/admin/free-voucher-pools/:id/close', (req: Request, res: Response) => {
        try {
            const data = panelUsers.closeFreePool(String(req.params.id), adminStore.getAdminInfo().username);
            adminLogger.info('结束免费领卡批次', { poolId: data.id });
            return res.json({ ok: true, data });
        } catch (error) {
            return handleUserError(res, error);
        }
    });

    app.get('/api/admin/users', (_req: Request, res: Response) => {
        try {
            const { accounts } = getAccounts();
            const counts = new Map<string, number>();
            for (const account of accounts) {
                const owner = account.ownerId || ADMIN_OWNER_ID;
                counts.set(owner, (counts.get(owner) ?? 0) + 1);
            }
            const users = panelUsers.list().map(user => ({ ...user, accountCount: counts.get(user.id) ?? 0 }));
            return res.json({ ok: true, data: users });
        } catch (error) {
            return handleUserError(res, error);
        }
    });

    app.get('/api/admin/audit', (req: Request, res: Response) => {
        try {
            const target = typeof req.query.target === 'string' ? req.query.target.trim() : '';
            const actor = typeof req.query.actor === 'string' ? req.query.actor.trim().toLowerCase() : '';
            const before = req.query.before === undefined ? Number.MAX_SAFE_INTEGER : Number(req.query.before);
            const from = req.query.from === undefined ? 0 : Number(req.query.from);
            const until = req.query.until === undefined ? Number.MAX_SAFE_INTEGER : Number(req.query.until);
            if (![before, from, until].every(Number.isSafeInteger)
                || before < 1 || from < 0 || until <= from || target.length > 64 || actor.length > 64) {
                return res.status(400).json({ ok: false, error: '无效的审计查询条件' });
            }
            res.set('Cache-Control', 'no-store');
            return res.json({ ok: true, data: listPanelAudit({ target, actor, from, until, before }) });
        } catch (error) {
            return handleUserError(res, error);
        }
    });

    app.post('/api/admin/users/disable-batch', (req: Request, res: Response) => {
        try {
            const ids: unknown = req.body?.ids;
            if (!Array.isArray(ids) || ids.length < 1 || ids.length > 50
                || ids.some(id => typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id))) {
                return res.status(400).json({ ok: false, error: '每次请选择 1 至 50 个普通用户' });
            }
            const users = panelUsers.disableUsers(ids, adminStore.getAdminInfo().username);
            const disabled = new Set(users.map(user => user.id));
            ctx.provider.recheckPanelEntitlements?.();
            for (const socket of ctx.io?.sockets.sockets.values() ?? []) {
                if (disabled.has(socket.data.panelUserId)) socket.disconnect(true);
            }
            return res.json({ ok: true, data: users });
        } catch (error) {
            return handleUserError(res, error);
        }
    });

    app.patch('/api/admin/users/:id', (req: Request, res: Response) => {
        try {
            const id = String(req.params.id);
            const changes = req.body || {};
            if (Number.isSafeInteger(changes.accountLimit) && changes.accountLimit >= 0) {
                const count = getAccounts().accounts.filter((account: any) => account.ownerId === id).length;
                if (changes.accountLimit < count) return res.status(409).json({ ok: false, error: '新额度不能低于用户已有的游戏账号数量' });
            }
            const user = panelUsers.change(id, changes, adminStore.getAdminInfo().username);
            ctx.provider.recheckPanelEntitlements?.();
            for (const socket of ctx.io?.sockets.sockets.values() ?? []) {
                if (socket.data.panelUserId === user.id && !getPanelUserSession(socket.data.adminToken)) socket.disconnect(true);
            }
            adminLogger.info('更新面板用户', { userId: user.id });
            return res.json({ ok: true, data: user });
        } catch (error) {
            return handleUserError(res, error);
        }
    });

    app.post('/api/admin/users/:id/revoke-sessions', (req: Request, res: Response) => {
        try {
            const id = String(req.params.id);
            panelUsers.revokeSessions(id, adminStore.getAdminInfo().username);
            for (const socket of ctx.io?.sockets.sockets.values() ?? []) {
                if (socket.data.panelUserId === id) socket.disconnect(true);
            }
            adminLogger.info('撤销面板用户会话', { userId: id });
            return res.json({ ok: true });
        } catch (error) {
            return handleUserError(res, error);
        }
    });


}

module.exports = { mountAuthRoutes };
