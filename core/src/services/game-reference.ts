export {};
const {getResourcePath}=require('../config/runtime-paths');
const fs=require('node:fs');
const {getAllItems,getItemImageById,getItemById}=require('../config/gameConfig');
function table(name:string):any[] {return JSON.parse(fs.readFileSync(getResourcePath('gameConfig',name+'.json'),'utf8'));}
function getGameReference() {
    return {
        decorations:getAllItems().filter((i:any)=>i.type===18 || i.type===10 && (String(i.id).startsWith('21')||String(i.id).startsWith('4010'))).map((i:any)=>({id:i.id,name:i.name,description:i.desc||'',rarity:i.rarity,image:getItemImageById(i.id)})),
        buildings:table('ranch/MCFacilityConfig').map(i=>({id:i.facility_id,nextId:i.next_facility_id,name:i.name,level:i.level,description:i.description||'',capacity:i.capacity,upgradeSeconds:i.upgrade_secs,cost:i.upgrade_cost,condition:i.upgrade_conditions,image:i.icon_asset?getItemImageById(i.facility_id):''})),
        levels:table('RoleLevel'), landLevels:table('LandLevel'), landCosts:table('LandLevelNeed'),
        animals:table('ranch/MCAnimalConfig').map(i=>({...i,image:getItemImageById(i.product_item?.id),grassSecondsPerItem:i.grass_sec_per_item})),
        currencies:[1001,1004,1005,1006,1007].map(id=>({id,name:getItemById(id)?.name||`物品 ${id}`})),
    };
}
module.exports={getGameReference};
