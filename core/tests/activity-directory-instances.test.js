const test = require('node:test');
const assert = require('node:assert/strict');
const { buildActivityDirectory } = require('../dist/services/activity-center');

test('milk tea and identically named share reward instances keep independent directory entries', () => {
    const windows = ['2026110100', '2026110101', '2026110102', '2026110103', '2026110104']
        .map(id => ({ id, name: '奶茶热销中', beginTime: 100, endTime: 200 }));
    windows.push({ id: '2026092501', name: '快乐不独享', beginTime: 100, endTime: 200 });
    const directory = buildActivityDirectory(windows, null, null, null, null);
    const milk = directory.find(entry => entry.gameplayKey === 'milk');
    assert.deepEqual(milk.activityIds, ['2026110100', '2026110101', '2026110102', '2026110103']);
    const share = directory.filter(entry => entry.gameplayKey === 'happy');
    assert.equal(share.length, 2);
    for (const id of ['2026110104', '2026092501']) {
        const instance = share.find(entry => entry.instanceId === id);
        assert.equal(instance.name, '快乐不独享');
        assert.deepEqual(instance.activityIds, [id]);
        assert.equal(instance.detailTarget, 'happy');
    }
});


test('pet travel and its growth activity are excluded from the regular activity directory', () => {
 const { isPetTravelActivity } = require('../dist/services/activity-gameplay-registry');
 const windows = [
  {id:'2026122500',name:'宠物旅行',beginTime:100,endTime:200},
  {id:'2026122501',name:'川蜀纪行',beginTime:100,endTime:200},
  {id:'2026111707',name:'以薯换福',beginTime:100,endTime:200},
 ];
 const entries=buildActivityDirectory(windows,null,null,null,null);
 assert.ok(entries.some(entry=>entry.activityIds.includes('2026111707')));
 assert.equal(entries.some(entry=>entry.activityIds.some(id=>['2026122500','2026122501'].includes(id))),false);
 assert.equal(isPetTravelActivity({id:'future',gameplayKey:'pet-travel'}),true);
 assert.equal(isPetTravelActivity({id:'2026072700',gameplayKey:'stellar'}),false);
});
