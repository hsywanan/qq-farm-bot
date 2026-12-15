const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createHash } = require('node:crypto');
const { accountSessionKey } = require('../dist/session/ipc');
const { configureAccountLedger, recordAccountReceipt, readAccountLedger } = require('../dist/services/account-ledger');
const { getSystemDateKey } = require('../dist/utils/utils');

test('records exact confirmed amounts per day and account identity', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-account-ledger-'));
    t.after(() => {
        configureAccountLedger('');
        delete process.env.FARM_RUNTIME_DIR;
        fs.rmSync(dir, { recursive: true, force: true });
    });
    process.env.FARM_RUNTIME_DIR = dir;
    const key = accountSessionKey({ id: '1', createdAt: 12345 });
    const now = Date.parse('2026-12-02T15:59:59Z');
    const day = getSystemDateKey(now);
    const nextDay = getSystemDateKey(now + 86400000);
    configureAccountLedger(key);
    recordAccountReceipt('测试购买', [{ id: 75, count: '9007199254740999' }, { id: 75, count: 8 }], [
        { id: 1001, count: 12 }, { id: 1002, count: -1 }, { id: 1003, count: Number.MAX_SAFE_INTEGER + 5 },
    ], now);
    recordAccountReceipt('空回执', [{ id: 75, count: 0 }], [], now);
    assert.deepEqual(readAccountLedger(key, day), {
        day, truncated: false, incomplete: false,
        entries: [{ time: new Date(now).toISOString(), action: '测试购买', income: [{ id: 75, count: '9007199254741007' }], expense: [{ id: 1001, count: '12' }] }],
    });
    assert.deepEqual(readAccountLedger(accountSessionKey({ id: '1', createdAt: 54321 }), day).entries, []);
    assert.deepEqual(readAccountLedger(key, nextDay).entries, []);
    assert.throws(() => readAccountLedger(key, '../test-data'), /日期/);

    const file = path.join(dir, 'account-ledger', createHash('sha256').update(key).digest('hex'), `${day}.jsonl`);
    fs.appendFileSync(file, '{"partial":');
    assert.equal(readAccountLedger(key, day).incomplete, true);
    assert.equal(readAccountLedger(key, day).entries.length, 1);
});
