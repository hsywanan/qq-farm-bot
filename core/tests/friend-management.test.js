const test = require('node:test');
const assert = require('node:assert/strict');
const {validateFriendManagement,isStealBlocked}=require('../dist/models/friend-management');
const base=()=>({stealBlockedGids:['123'],pool:[],groups:[],stealQuietHours:{enabled:true,start:'23:00',end:'07:00'}});
test('stealing policy handles midnight boundaries and independent friend list',()=>{
 const cfg=validateFriendManagement(base());
 assert.equal(isStealBlocked(cfg,'123',600),true);
 assert.equal(isStealBlocked(cfg,'456',600),false);
 assert.equal(isStealBlocked(cfg,'456',1380),true);
 assert.equal(isStealBlocked(cfg,'456',419),true);
 assert.equal(isStealBlocked(cfg,'456',420),false);
});
test('reject malformed times, prototype keys, non-string GIDs and duplicate group IDs',()=>{
 assert.throws(()=>validateFriendManagement({...base(),pool:['__proto__']}));
 assert.throws(()=>validateFriendManagement({...base(),pool:[123]}));
 assert.throws(()=>validateFriendManagement({...base(),stealQuietHours:{enabled:true,start:'24:00',end:'00:00'}}));
 const id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
 assert.throws(()=>validateFriendManagement({...base(),groups:[{id,name:'a',gids:[]},{id,name:'b',gids:[]}]}));
});
