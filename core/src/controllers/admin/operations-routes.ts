import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
import { listTasks, reviewTask } from '../../models/task-journal';
import { insertAudit, withPanelDatabase } from '../../models/panel-database';
const { getAccId, handleApiError, panelActorId, getClientIp } = require('./middleware');
const { getDataFile } = require('../../config/runtime-paths');
export function mountOperationsRoutes(app: Application, ctx: AdminContext) {
    const stopped=()=>!(ctx.provider.getAccounts().accounts||[]).some((a:any)=>a.running);
    app.get('/api/admin/resources',(_req,res)=>{try{res.json({ok:true,data:require('../../services/official-resources').resourceStatus()});}catch(error){handleApiError(res,error);}});
    app.post('/api/admin/resources/check',async(req,res)=>{try{res.json({ok:true,data:await require('../../services/official-resources').checkOfficialResources(req.body?.bundleVersion)});}catch(error){handleApiError(res,error);}});
    app.post('/api/admin/resources/install',async(req,res)=>{try{res.json({ok:true,data:await require('../../services/official-resources').installOfficialResources(req.body?.bundleVersion,req.body?.version,stopped)});}catch(error){handleApiError(res,error);}});
    app.post('/api/admin/resources/rollback',(req,res)=>{try{res.json({ok:true,data:require('../../services/official-resources').rollbackOfficialResources(stopped)});}catch(error){handleApiError(res,error);}});
    app.get('/api/admin/runtime',(_req,res)=>{
        try { const data=ctx.provider.getAccounts();res.json({ok:true,data:{preferences:require('../../models/runtime-preferences').readRuntimePreferences(),memory:process.memoryUsage(),uptime:process.uptime(),nodeVersion:process.version,runningAccounts:(data.accounts||[]).filter((a:any)=>a.running).length}}); }catch(error){handleApiError(res,error);}
    });
    app.patch('/api/admin/runtime',(req,res)=>{try{res.json({ok:true,data:require('../../models/runtime-preferences').saveRuntimePreferences(req.body)});}catch(error){res.status(400).json({ok:false,error:(error as Error).message});}});
    app.get('/api/game-reference', (_req, res) => {
        try { res.json({ok:true,data:require('../../services/game-reference').getGameReference()}); }
        catch(error) { handleApiError(res,error); }
    });
    app.get('/api/user/notifications/channels',(req,res)=>{
 try {
     const owner=panelActorId(req);
     const channels=require('../../models/personal-channels');
     channels.migrateLegacyPersonalChannel(owner,require('../../models/panel-notifications').panelNotifications.getPushplusToken(owner));
     res.json({ok:true,data:channels.personalChannelSummary(owner)});
 }catch(error){handleApiError(res,error);}
 });
 app.patch('/api/user/notifications/channels',(req,res)=>{
 try {res.json({ok:true,data:require('../../models/personal-channels').savePersonalChannels(panelActorId(req),req.body?.channels)});}catch(error){res.status(400).json({ok:false,error:(error as Error).message});}
 });
 app.get('/api/task-center', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ok:false,error:'请选择账号'});
        try {
            let schedules: any = null;
            try {
                const status = await ctx.provider.getSchedulerStatus(id);
                schedules = { worker: status?.worker ?? null, workerError: status?.workerError ?? null };
            } catch { /* Offline history remains available. */ }
            const routines = require('../../models/routine-snapshots').readRoutineSnapshot(id);
            const ranchPending = require('../../services/ranch/operation-state').readPendingOperations(id).map((row: any) => ({ id: row.id, label: row.label, createdAt: row.createdAt, message: row.message }));
            return res.json({ok:true,data:{ history:listTasks(id), schedules, routines, ranchPending }});
        } catch(error) { handleApiError(res,error); }
    });
    app.post('/api/task-center/review', (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ok:false,error:'请选择账号'});
        try { reviewTask(id,req.body?.id); return res.json({ok:true}); }
        catch(error) { handleApiError(res,error); }
    });
    // This middleware is mounted after authentication and before all business routes.
}
export function installOperationAudit(app: Application, ctx: AdminContext) {
    app.use('/api', (req: Request, res: Response, next: () => void) => {
        if (!['POST','PATCH','DELETE','PUT'].includes(req.method)) return next();
        const started = Date.now();
        const action = `${req.method} ${req.path.replace(/[a-f0-9]{64}/g, '[task]')}`.slice(0,160);
        const actor = panelActorId(req);
        const ip = getClientIp(req);
        // Never log request bodies, query strings, headers, session credentials or QR payloads.
        let outcome = 'unknown';
        const json = res.json.bind(res);
        res.json = ((body: any) => { outcome = body?.ok === false ? 'rejected' : 'accepted'; return json(body); }) as any;
        res.once('finish', () => {
            try { withPanelDatabase(getDataFile('panel-users.json'), db => insertAudit(db, {
                actor, action, target: getAccId(ctx, req) || '', at: started,
                details: JSON.stringify({ip,status:res.statusCode,outcome,durationMs:Date.now()-started}),
            })); } catch { /* Audit storage errors must not retry completed game actions. */ }
        });
        next();
    });
}
