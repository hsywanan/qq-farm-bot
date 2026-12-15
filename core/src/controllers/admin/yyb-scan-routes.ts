import crypto from 'node:crypto';
import type { Application, Request } from 'express';
import type { AdminContext } from './context';
import { WxLoginService } from '../../services/wx-login/service';
import { MultiChannelLoginService } from '../../services/wx-login/multi-channel';
import { hasSavedAuthorization, normalizeLoginChannel } from '../../services/wx-login/credentials';
import type { WxLoginSession, ScanStatus } from '../../services/wx-login/service';
import { normalizeScanConfig, scanStore, ScanStore } from '../../services/yyb-scan-store';
import { ADMIN_OWNER_ID } from '../../models/panel-users';
import { findRenewalNoticeAccount } from '../../models/panel-notifications';
import type { Account } from '../../types/account';
import { getPanelUserSession } from './panel-user-sessions';
const store = require('../../models/store');
const { handleApiError } = require('./middleware');

interface Task {
    id: string; createdAt: number; status: ScanStatus | 'complete'; session: WxLoginSession;
    qr: Buffer; pending?: Promise<void>; result?: { accountId: string; startup: 'connecting' | 'failed' | 'identity_rejected' };
    actorId: string;
    renewal?: { accountId: string; ownerId: string; createdAt: number; vaultSession: string };
}
export function mountYybScanRoutes(app: Application, ctx: AdminContext, service: WxLoginService = new MultiChannelLoginService(), vault: ScanStore = scanStore): () => void {
    const tasks = new Map<string, Task>();
    const ttl = 180000;
    let closed = false;
    let pendingCreation = 0;
    const pendingByActor = new Set<string>();
    const alive = (task: Task) => tasks.get(task.id) === task && Date.now() - task.createdAt < ttl;
    function destroy(task: Task): void { tasks.delete(task.id); service.destroy(task.session); task.qr = Buffer.alloc(0); }
    const actorId = (req: Request) => (req as any).panelUser?.id || ADMIN_OWNER_ID;
    function requireCurrentUser(req: Request) {
        const owner = getPanelUserSession(String(req.headers['x-admin-token'] || ''));
        if (!owner || owner.id !== actorId(req)) throw new Error('面板登录已失效，请重新登录');
        return owner;
    }
    function requirePersonalSignup(req: Request, accountList: Account[]) {
        const owner = requireCurrentUser(req);
        if (store.getLoginSettings?.()?.wechatQrLogin === false) throw new Error('管理员已关闭微信扫码添加');
        if (accountList.filter(account => account.ownerId === owner.id).length >= owner.accountLimit) {
            throw new Error('已达到账号配额，请先增加配额');
        }
    }
    function canManageScan(req: Request, accountId: string) {
        const actor = actorId(req);
        return accountId
            ? store.getAccounts().accounts.some((account: Account) => account.id === accountId && (account.ownerId || ADMIN_OWNER_ID) === actor)
            : actor === ADMIN_OWNER_ID;
    }
    function readRenewalAccount(renewal: NonNullable<Task['renewal']>) {
        const account = store.getAccounts().accounts.find((entry: any) => entry.id === renewal.accountId);
        if (!account || (account.ownerId || ADMIN_OWNER_ID) !== renewal.ownerId || account.createdAt !== renewal.createdAt
            || account.platform !== 'wx') throw new Error('账号归属或状态已变更，请重新打开面板');
        return account;
    }
    function readRenewal(renewal: NonNullable<Task['renewal']>) {
        const account = readRenewalAccount(renewal);
        const saved = vault.get(renewal.accountId);
        if (!saved || saved.session !== renewal.vaultSession) throw new Error('微信授权已变更，请重新获取二维码');
        return { account, saved };
    }
    function requireTask(id: string, req: Request): Task {
        const task = tasks.get(id);
        if (task?.actorId !== actorId(req)) throw new Error('二维码已失效，请重新获取');
        if (!task || !alive(task)) { if (task) destroy(task); throw new Error('二维码已失效，请重新获取'); }
        if (task.renewal) {
            try { readRenewalAccount(task.renewal); }
            catch (error) {
                destroy(task);
                throw error;
            }
        }
        return task;
    }
    async function serial(task: Task, operation: () => Promise<void>): Promise<void> {
        while (task.pending) await task.pending;
        if (!alive(task)) throw new Error('扫码已取消或失效');
        const pending = operation(); task.pending = pending;
        try { await pending; } finally { if (task.pending === pending) task.pending = undefined; }
    }
    const cleanup = setInterval(() => { for (const task of tasks.values()) if (!alive(task)) destroy(task); }, 30000);
    cleanup.unref();

    app.post('/api/yyb-scan/tasks', async (req, res) => {
        try {
            for (const task of tasks.values()) if (!alive(task)) destroy(task);
            if (tasks.size + pendingCreation >= 100) throw new Error('扫码任务过多，请稍后重试');
            const actor = actorId(req);
            const requestedAccountId = String(req.body?.renewalAccountId || '');
            const noticeId = req.body?.renewalNoticeId;
            if (noticeId !== undefined) {
                const account = typeof noticeId === 'string' && findRenewalNoticeAccount(actor, noticeId, store.getAccounts().accounts);
                if (!account || account.id !== requestedAccountId) {
                    return res.status(404).json({ ok: false, error: '重新授权链接已失效，请从账号列表重新登录' });
                }
            }
            if (pendingByActor.has(actor) || [...tasks.values()].filter(task => task.actorId === actor && !task.result).length >= 4) {
                throw new Error('已有扫码任务，请关闭旧任务后重试');
            }
            if (actor !== ADMIN_OWNER_ID && !requestedAccountId) requirePersonalSignup(req, store.getAccounts().accounts);
            let renewal: Task['renewal'];
            let channel = normalizeLoginChannel(req.body?.channel);
            if (requestedAccountId) {
                const account = store.getAccounts().accounts.find((entry: any) => entry.id === requestedAccountId);
                const ownerId = account?.ownerId || ADMIN_OWNER_ID;
                if (!account || account.platform !== 'wx' || ownerId !== actor) {
                    throw new Error('此账号无法重新授权');
                }
                const saved = vault.get(requestedAccountId);
                if (!saved) throw new Error('该账号没有可核对的微信授权');
                renewal = { accountId: requestedAccountId, ownerId, createdAt: account.createdAt, vaultSession: saved.session };
                channel = normalizeLoginChannel(saved.credentials.provider);
            }
            pendingByActor.add(actor);
            pendingCreation++;
            let created: Awaited<ReturnType<MultiChannelLoginService['createQrSession']>>;
            try {
                created = await (service as MultiChannelLoginService).createQrSession(channel);
            } finally {
                pendingByActor.delete(actor);
                pendingCreation--;
            }
            const { session, qr } = created;
            if (closed) {
                service.destroy(session);
                throw new Error('面板正在关闭，请稍后重新扫码');
            }
            try {
                if (renewal) {
                    if (actor !== ADMIN_OWNER_ID) requireCurrentUser(req);
                    readRenewal(renewal);
                }
                else if (actor !== ADMIN_OWNER_ID) requirePersonalSignup(req, store.getAccounts().accounts);
            } catch (error) {
                service.destroy(session);
                throw error;
            }
            const task: Task = { id: crypto.randomBytes(32).toString('hex'), createdAt: Date.now(), status: 'waiting', session, qr, actorId: actor, renewal };
            tasks.set(task.id, task);
            res.json({ ok: true, data: { taskId: task.id, channel, qrUrl: `/api/yyb-scan/tasks/${task.id}/qr` } });
        } catch (e) { handleApiError(res, e); }
    });
    app.get('/api/yyb-scan/tasks/:id/qr', (req, res) => {
        try { res.set('Cache-Control', 'no-store').type('jpeg').send(requireTask(String(req.params.id), req).qr); } catch (e) { handleApiError(res, e); }
    });
    app.delete('/api/yyb-scan/tasks/:id', (req, res) => {
        const task = tasks.get(String(req.params.id)); if (task?.actorId === actorId(req)) destroy(task);
        res.json({ ok: true });
    });
    app.get('/api/yyb-scan/tasks/:id/status', async (req, res) => {
        try {
            const task = requireTask(String(req.params.id), req);
            await serial(task, async () => {
                if (task.status === 'waiting' || task.status === 'scanned') {
                    const status = await service.poll(task.session);
                    if (alive(task)) task.status = status;
                }
            });
            res.json({ ok: true, data: { status: task.status } });
        } catch (e) { handleApiError(res, e); }
    });
    app.post('/api/yyb-scan/tasks/:id/complete', async (req, res) => {
        try {
            const task = requireTask(String(req.params.id), req);
            await serial(task, async () => {
                if (task.result) return;
                if (task.status !== 'authorized') throw new Error('请先扫码并在手机上确认');
                const personalSignup = task.actorId !== ADMIN_OWNER_ID && !task.renewal;
                if (personalSignup) {
                    if (req.body?.accountId != null) throw new Error('添加微信账号时不能指定已有账号');
                    requirePersonalSignup(req, store.getAccounts().accounts);
                }
                if (!task.renewal && req.body?.accountId && !canManageScan(req, String(req.body.accountId))) {
                    throw new Error('此账号无法重新授权');
                }
                await service.confirm(task.session);
                if (!alive(task)) throw new Error('扫码已取消或失效');
                const credentials = task.session.credentials;
                if (!hasSavedAuthorization(credentials)) throw new Error('未获取到可保存的微信授权，请重新扫码');
                if (task.renewal) {
                    const { saved } = readRenewal(task.renewal);
                    if (credentials.openid !== saved.credentials.openid
                        || normalizeLoginChannel(credentials.provider) !== normalizeLoginChannel(saved.credentials.provider)) {
                        destroy(task);
                        throw new Error('请使用原微信账号扫码，原授权未更新');
                    }
                }
                if (personalSignup) {
                    const accounts: Account[] = store.getAccounts().accounts;
                    requirePersonalSignup(req, accounts);
                    const accountsById = new Set(accounts.map(account => account.id));
                    if (Object.entries(vault.list()).some(([id, record]) => accountsById.has(id) && record.credentials.openid === credentials.openid)) {
                        destroy(task);
                        throw new Error('此微信已绑定到面板账号，请使用原账号的重新授权入口');
                    }
                }
                const sameChannelIdentity = (record: { credentials: typeof credentials }) => record.credentials.openid === credentials.openid
                    && normalizeLoginChannel(record.credentials.provider) === normalizeLoginChannel(credentials.provider);
                const code = await service.issueCode(task.session, 'wx5306c5978fdb76e4');
                if (!alive(task)) throw new Error('扫码已取消或失效');
                if (task.actorId !== ADMIN_OWNER_ID && task.renewal) requireCurrentUser(req);
                const binding = task.renewal ? readRenewal(task.renewal) : null;
                const config = normalizeScanConfig(binding?.saved || req.body);
                const accountData = store.getAccounts();
                const accounts: Account[] = accountData.accounts;
                const requestedId = binding?.account.id || String(req.body?.accountId || '');
                const existingId = requestedId || Object.entries(vault.list()).find(([, record]) => sameChannelIdentity(record))?.[0];
                const existing = accounts.find((a: any) => a.id === existingId);
                if (requestedId && !existing) throw new Error('账号已删除，请重新添加');
                if (existing && (existing.ownerId || ADMIN_OWNER_ID) !== task.actorId) {
                    destroy(task);
                    throw new Error('此微信已绑定到面板账号，请使用原账号的重新授权入口');
                }
                if (personalSignup) {
                    requirePersonalSignup(req, accounts);
                    if (existing) {
                        destroy(task);
                        throw new Error('此微信已绑定到面板账号，请使用原账号的重新授权入口');
                    }
                }
                const remark = !binding && typeof req.body?.remark === 'string' ? req.body.remark.trim() : '';
                const name = remark || existing?.name || task.session.nickname || `微信账号${credentials.openid.slice(-4)}`;
                const previousAuthorization = existing ? vault.get(existing.id) : undefined;
                let accountId: string;
                if (binding) {
                    accountId = binding.account.id;
                    vault.set(accountId, config, code, credentials);
                    try {
                        store.addOrUpdateAccount({ id: accountId, code });
                    } catch (error) {
                        const replacement = vault.get(accountId);
                        if (replacement) vault.update(accountId, replacement.session, binding.saved);
                        throw error;
                    }
                } else if (personalSignup) {
                    // All persistence and final quota checks run synchronously in the panel writer.
                    accountId = String(accountData.nextId);
                    vault.set(accountId, config, code, credentials);
                    try {
                        store.addOrUpdateAccount({ name, code, platform: 'wx', pendingWxIdentity: true }, task.actorId);
                    } catch (error) {
                        vault.remove(accountId);
                        throw error;
                    }
                } else {
                    const data = store.addOrUpdateAccount({ ...(existing ? { id: existing.id } : { pendingWxIdentity: true }), name, code, platform: 'wx' });
                    accountId = String(existing?.id || data.accounts.at(-1)?.id);
                    vault.set(accountId, config, code, credentials);
                }
                // Authorization is committed before startup. Cache the outcome so a repeated
                // completion request cannot consume another Code or start another worker.
                let started = false;
                try {
                    started = existing
                        ? await ctx.provider.restartAccount(accountId)
                        : await ctx.provider.startAccount(accountId);
                } catch {
                    // The saved account can be started again from the panel.
                }
                const savedSession = vault.get(accountId)?.session;
                const identity = started && await ctx.provider.waitForWxIdentity?.(accountId);
                if (identity === 'rejected' && existing && savedSession
                    && store.getAccounts().accounts.some((account: Account) => account.id === existing.id && account.code === code)
                    && vault.get(accountId)?.session === savedSession) {
                    store.addOrUpdateAccount({ id: existing.id, name: existing.name, code: existing.code, platform: existing.platform });
                    if (previousAuthorization) vault.update(accountId, savedSession, previousAuthorization);
                    else vault.remove(accountId);
                }
                task.result = { accountId, startup: identity === 'rejected' ? 'identity_rejected' : started ? 'connecting' : 'failed' };
                task.status = 'complete';
                service.destroy(task.session); task.qr = Buffer.alloc(0);
            });
            res.json({ ok: true, data: task.result });
        } catch (e) { handleApiError(res, e); }
    });
    app.get('/api/yyb-scan/config', (req, res) => {
        try {
            const id = String(req.query.accountId || '');
            if (id && !canManageScan(req, id)) return res.status(403).json({ ok: false, error: '无权访问此账号' });
            const state = id ? ctx.provider.getYybScan(id) : undefined;
            const data = state?.available ? { ...state } : { ...vault.defaults(), available: false, phase: 'stopped', attempts: 0 };
            delete data.openid;
            res.set('Cache-Control', 'no-store').json({ ok: true, data });
        } catch (e) { handleApiError(res, e); }
    });
    app.post('/api/yyb-scan/config', (req, res) => {
        try {
            const config = normalizeScanConfig(req.body);
            const id = String(req.body?.accountId || '');
            if (!canManageScan(req, id)) return res.status(403).json({ ok: false, error: '无权修改此账号的重连设置' });
            if (id) {
                if (!ctx.provider.getYybScan(id)?.available) return res.status(400).json({ ok: false, error: '请先扫码保存授权' });
                ctx.provider.configureYybScan(id, config);
            } else vault.saveDefaults(config);
            res.json({ ok: true });
        } catch (e) { handleApiError(res, e); }
    });
    app.post('/api/yyb-scan/retry', (req, res) => {
        try {
            const id = String(req.body?.accountId || '');
            if (!id || !canManageScan(req, id)) return res.status(403).json({ ok: false, error: '无权重连此账号' });
            ctx.provider.retryYybScan(id);
            res.json({ ok: true });
        }
        catch (e) { handleApiError(res, e); }
    });
    const qrRenewals=new Set<string>();
    const unregisterQr=require('../../services/renewal-qr').registerRenewalQrFactory(async (accountId:string,ownerId:string,createdAt:number)=>{
        const qrPush=require('../../services/renewal-qr');
        if(closed || qrRenewals.has(accountId) || !qrPush.hasQrPush(ownerId))return;
        const checkOwner=()=>{
            const account=store.getAccounts().accounts.find((a:Account)=>a.id===accountId && a.createdAt===createdAt && (a.ownerId||ADMIN_OWNER_ID)===ownerId);
            if(!account || account.platform!=='wx')throw new Error('账号归属已变化');
            if(ownerId!==ADMIN_OWNER_ID){const owner=require('../../models/panel-users').panelUsers.list().find((u:any)=>u.id===ownerId);if(!owner?.enabled || owner.expiresAt!==null && owner.expiresAt<=Date.now())throw new Error('用户已失效');}
            return account;
        };
        qrRenewals.add(accountId);
        let session:WxLoginSession|undefined;
        try {
            const account=checkOwner(),saved=vault.get(accountId);
            if(!saved)return;
            const channel=normalizeLoginChannel(saved.credentials.provider);
            const created=await (service as MultiChannelLoginService).createQrSession(channel);
            session=created.session;
            const expires=Date.now()+ttl;
            if(!await qrPush.pushRenewalQr(ownerId,created.qr,account.name+' · 重新授权'))return;
            created.qr.fill(0);
            while(!closed && Date.now()<expires){
                checkOwner();
                if(vault.get(accountId)?.session!==saved.session)return;
                const status=await service.poll(session);
                if(status==='cancelled'||status==='expired')return;
                if(status!=='authorized'){await new Promise(r=>setTimeout(r,1500));continue;}
                await service.confirm(session);
                const credentials=session.credentials;
                if(!hasSavedAuthorization(credentials)||credentials!.openid!==saved.credentials.openid||normalizeLoginChannel(credentials!.provider)!==channel)throw new Error('扫码身份不匹配，原授权保留');
                const code=await service.issueCode(session,'wx5306c5978fdb76e4');
                checkOwner();
                if(closed || Date.now()>=expires || vault.get(accountId)?.session!==saved.session)return;
                vault.set(accountId,normalizeScanConfig(saved),code,credentials!);
                try {store.addOrUpdateAccount({id:accountId,code});}
                catch(error){const replacement=vault.get(accountId);if(replacement)vault.update(accountId,replacement.session,saved);throw error;}
                const replacement=vault.get(accountId)?.session;
                let started=false;
                try {started=await ctx.provider.restartAccount(accountId);}catch{/* Stored authorization can be started manually. */}
                const identity=started && await ctx.provider.waitForWxIdentity?.(accountId);
                if(identity==='rejected' && replacement && vault.get(accountId)?.session===replacement && store.getAccounts().accounts.some((a:Account)=>a.id===accountId && a.code===code)){
                    store.addOrUpdateAccount({id:accountId,code:account.code});vault.update(accountId,replacement,saved);
                    throw new Error('扫码身份核对失败，已恢复原授权');
                }
                return;
            }
        } finally {qrRenewals.delete(accountId);if(session)service.destroy(session);}
    });
    return () => {
        unregisterQr();
        closed = true;
        clearInterval(cleanup);
        for (const task of tasks.values()) destroy(task);
    };
}
