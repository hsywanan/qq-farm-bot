const test=require('node:test'),assert=require('node:assert/strict');
const {verificationSatisfied,createVerification}=require('../dist/services/ranch/reconciliation');

test('shed activation requires the original facility, active state and ranch data',()=>{
 const proof=createVerification('activateShed',{payload:{instance_id:'10'},marker:6002001});
 const facility={instance_id:'10',facility_id:6002001,module_type:7,state:1,ranch:{animals:[]}};
 assert.equal(verificationSatisfied(proof,{cells:{facilities:[facility]}}),true);
 for(const change of [{instance_id:'11'},{facility_id:6002002},{state:0},{module_type:6},{ranch:null}])
  assert.equal(verificationSatisfied(proof,{cells:{facilities:[{...facility,...change}]}}),false);
});
test('facility upgrade can reconcile only exact instance and authoritative target state',()=>{
 const proof=createVerification('upgrade',{payload:{inst_id:'10'},marker:{facilityId:6001001},next:{facility_id:6001002,level:2}});
 assert.equal(verificationSatisfied(proof,{cells:{facilities:[{instance_id:'11',facility_id:6001002,level:2}]}}),false);
 assert.equal(verificationSatisfied(proof,{cells:{facilities:[{instance_id:'10',facility_id:6001002,level:2}]}}),true);
 assert.equal(verificationSatisfied(proof,{cells:{facilities:[{instance_id:'10',facility_id:6001001,upgrade_state:1}]}}),true);
});
test('inventory changes cannot confirm a purchase or reward; lock proof needs all exact UIDs',()=>{
 assert.equal(createVerification('buy',{payload:{}}),undefined);
 assert.equal(createVerification('claimTasks',{payload:{}}),undefined);
 const proof=createVerification('setItemLock',{marker:{items:[{uid:'10'},{uid:'11'}],locked:true}});
 assert.equal(verificationSatisfied(proof,{bag:{physical_items:[{uid:'10',is_locked:true}]}}),false);
 assert.equal(verificationSatisfied(proof,{bag:{physical_items:[{uid:'10',is_locked:true},{uid:'11',is_locked:true}]}}),true);
 assert.equal(verificationSatisfied(proof,{bag:{physical_items:[{uid:'10',is_locked:true},{uid:'11',is_locked:false}]}}),false);
});
