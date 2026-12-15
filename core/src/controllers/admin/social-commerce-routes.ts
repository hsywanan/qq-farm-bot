import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
const { getAccId, handleApiError } = require('./middleware');
export function mountSocialCommerceRoutes(app: Application, ctx: AdminContext) {
    const scoped = (method: string, args: (req: Request) => any[] = () => []) => async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ok:false,error:'请选择账号'});
        try { return res.json({ok:true,data:await ctx.provider[method](id,...args(req))}); }
        catch(error) { handleApiError(res,error); }
    };
    app.get('/api/friends/management', (req,res)=>{
 const id=getAccId(ctx,req);if(!id)return res.status(400).json({ok:false,error:'请选择账号'});
 try {return res.json({ok:true,data:require('../../models/friend-management').getFriendManagement(id)});}catch(error){handleApiError(res,error);}
 });
 app.post('/api/friends/management',(req,res)=>{
 const id=getAccId(ctx,req);if(!id)return res.status(400).json({ok:false,error:'请选择账号'});
 try {return res.json({ok:true,data:require('../../models/friend-management').saveFriendManagement(id,req.body)});}catch(error){return res.status(400).json({ok:false,error:(error as Error).message});}
 });
    app.get('/api/friends/rankings',scoped('getFriendRankings'));
    app.post('/api/friends/rankings/careers',scoped('readNextRankingCareers'));
    app.get('/api/close-friend/options', (_req, res) => res.json({ok:true,data:require('../../config/closeFriendOptions').getCloseFriendOptions()}));
    app.get('/api/close-friend', scoped('getCloseFriendOverview', req => [req.query.force === 'true']));
    for (const [action, method] of Object.entries({apply:'applyCloseFriend',accept:'acceptCloseFriend',reject:'rejectCloseFriend',dissolve:'dissolveCloseFriend',remark:'setCloseFriendRemark',claim:'claimCloseFriendReward'})) {
        app.post('/api/close-friend/'+action, scoped(method, req => [req.body?.gid, action === 'apply' ? req.body?.relationType : action === 'remark' ? req.body?.remark : req.body?.eventType]));
    }
    app.get('/api/rare-shop', async (req, res) => {
 const id = getAccId(ctx, req); if (!id) return res.status(400).json({ok:false,error:'请选择账号'});
 try { const data = await ctx.provider.getRareShop(id); const config=require('../../config/gameConfig');
 data.goods=data.goods.map((g:any)=>({...g,name:config.getItemById(g.itemId)?.name || '',image:config.getItemImageById(g.itemId)})); res.json({ok:true,data});
 } catch(error) { handleApiError(res,error); }
 });
    app.post('/api/rare-shop/purchase', scoped('purchaseRareShop', req => [req.body?.index, req.body?.count, req.body?.expected]));
}
