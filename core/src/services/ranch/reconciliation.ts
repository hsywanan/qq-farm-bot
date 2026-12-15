export {};
/** Verify durable desired state only. Inventory differences never prove a purchase or reward. */
function createVerification(action: string, plan: any): any | undefined {
    if (action === 'setItemLock' && plan.marker?.items?.length) return {kind:'item-lock',items:plan.marker.items.map((i:any)=>String(i.uid)),locked:plan.marker.locked};
    if (action === 'upgrade' || action === 'completeUpgrade') return {kind:'facility',instanceId:String(plan.payload.inst_id),previousId:Number(plan.marker.facilityId),targetId:Number(plan.next?.facility_id),targetLevel:Number(plan.next?.level),allowUpgrading:action==='upgrade'};
    if (action === 'activateShed') return {kind:'activate',instanceId:String(plan.payload.instance_id),facilityId:Number(plan.marker)};
    return undefined;
}
function verificationSatisfied(verification:any, raw:any):boolean {
    if (!verification || !raw) return false;
    if (verification.kind === 'item-lock') {
        const items = raw.bag?.physical_items;
        return Array.isArray(items) && Array.isArray(verification.items) && verification.items.length>0
            && verification.items.every((uid:string)=>items.some((item:any)=>String(item.uid)===uid && typeof item.is_locked==='boolean' && item.is_locked===verification.locked));
    }
    const facility=raw.cells?.facilities?.find((f:any)=>String(f.instance_id)===verification.instanceId);
    if (!facility) return false;
    if (verification.kind==='activate') return facility.module_type===7 && facility.state===1 && Number(facility.facility_id)===verification.facilityId && !!facility.ranch;
    if (verification.kind==='facility') {
        if (verification.targetId>0 && Number(facility.facility_id)===verification.targetId && Number(facility.level)>=verification.targetLevel) return true;
        return verification.allowUpgrading===true && Number(facility.facility_id)===verification.previousId && [1,2].includes(facility.upgrade_state);
    }
    return false;
}
module.exports={createVerification,verificationSatisfied};
