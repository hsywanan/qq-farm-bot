const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-task-journal-'));
process.env.FARM_DATA_DIR = dir;
const journal = require('../dist/models/task-journal');
const receipt = require('../dist/utils/operation-receipt');
test.after(() => fs.rmSync(dir, {recursive:true,force:true}));
test('uncertain operation persists across restart, blocks repeats and is isolated by account', () => {
  const id = journal.beginTask('a','purchaseRareShop');
  journal.recoverInterruptedTasks('a');
  assert.equal(journal.listTasks('a')[0].state,'uncertain');
  assert.throws(()=>journal.beginTask('a','purchaseRareShop'),/核验/);
  journal.reviewTask('b',id);
  assert.equal(journal.listTasks('a')[0].state,'uncertain');
  const second = journal.beginTask('b','purchaseRareShop');
  journal.finishTask(second,'confirmed');
  journal.reviewTask('a',id);
  const third = journal.beginTask('a','purchaseRareShop');
  journal.finishTask(third,'confirmed');
  assert.equal(journal.listTasks('b').length,1);
});
test('preflight failure is rejected; timeout after a write stays uncertain', async () => {
  await assert.rejects(receipt.runTrackedTask('c','travel',async()=>{throw Error('bad input')}));
  assert.equal(journal.listTasks('c')[0].state,'rejected');
  await assert.rejects(receipt.runTrackedTask('d','travel',async()=>{
    receipt.markOperationSent(receipt.currentOperationReceipt(),'TravelService','PlaceItem');
    throw Error('timeout');
  }));
  assert.equal(journal.listTasks('d')[0].state,'uncertain');
});
test('read-only failure cannot be mistaken for a write; server rejection is final', async () => {
  await assert.rejects(receipt.runTrackedTask('e','travel',async()=>{
    receipt.markOperationSent(receipt.currentOperationReceipt(),'TravelService','GetTravelInfo');
    throw Error('read timeout');
  }));
  assert.equal(journal.listTasks('e')[0].state,'rejected');
  await assert.rejects(receipt.runTrackedTask('f','travel',async()=>{
    receipt.markOperationSent(receipt.currentOperationReceipt(),'TravelService','PlaceItem');
    throw Object.assign(Error('rejected'),{name:'GatewayError',serviceName:'TravelService',methodName:'PlaceItem'});
  }));
  assert.equal(journal.listTasks('f')[0].state,'rejected');
});
