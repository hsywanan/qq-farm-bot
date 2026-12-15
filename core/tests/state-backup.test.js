const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const test = require('node:test');

const tool = path.resolve(__dirname, '../../tools/state-backup.cjs');

function fixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-backup-test-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const key = path.join(root, 'backup.key');
    const runWithKey = (keyFile, ...args) => spawnSync(process.execPath, [tool, ...args], {
        cwd: root, encoding: 'utf8', env: { ...process.env, FARM_BACKUP_KEY_FILE: keyFile },
    });
    const run = (...args) => runWithKey(key, ...args);
    assert.equal(run('keygen', key).status, 0);
    const put = (relative, text) => {
        const target = path.join(root, relative);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, text);
    };
    const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
    const exists = relative => fs.existsSync(path.join(root, relative));
    return { root, run, runWithKey, put, read, exists };
}

test('backup restores settings, authorization pair and account ledger without ephemeral state', t => {
    const { run, put, read, exists } = fixture(t);
    const accountState = {
        'data/accounts.json': '{"accounts":[{"id":"1","createdAt":1234}]}',
        'data/account-configs/1.json': '{"farm":true}',
        'data/panel-users.json': '{"users":[]}',
        'data/yyb-scan-authorization.enc': 'fixture-auth',
        'data/yyb-scan-authorization.key': 'fixture-key',
        'runtime/session-host-data/stats.json': '{"operations":17}',
        'runtime/account-ledger/hash/day.jsonl': '{"income":[]}',
    };
    const omitted = ['data/logs/today.log', 'data/login-attempts.json', 'runtime/admin-sessions.json',
        'runtime/backend-writer.lock', 'runtime/session-host-data/logs/today.log', 'runtime/active-releases.json'];
    for (const [file, content] of Object.entries(accountState)) put(file, content);
    for (const file of omitted) put(file, 'transient or deployment-specific data');

    const create = run('create', '备份一', 'data', 'runtime');
    assert.equal(create.status, 0, create.stderr);
    assert.equal(read('备份一/data/yyb-scan-authorization.key').includes('fixture-key'), false);
    assert.equal(exists('备份一/manifest.json'), false);
    const check = run('check', '备份一');
    assert.equal(check.status, 0, check.stderr);
    const restore = run('restore', '备份一', 'data-restored', 'runtime-restored');
    assert.equal(restore.status, 0, restore.stderr);
    for (const [file, content] of Object.entries(accountState)) {
        assert.equal(read(file.replace('/', '-restored/')), content);
    }
    for (const file of omitted) assert.equal(exists(file.replace('/', '-restored/')), false);

    const occupied = run('restore', '备份一', 'data', 'runtime-other');
    assert.equal(occupied.status, 1);
    assert.equal(read('data/yyb-scan-authorization.key'), 'fixture-key');
    assert.equal(exists('runtime-other'), false);
    assert.equal(run('create', '备份一', 'data', 'runtime').status, 1);
});

test('application readers recover users, redeemed cards, notifications, rotation and ledger from restored directories', t => {
    const { root, run } = fixture(t);
    const core = path.resolve(__dirname, '../dist');
    const program = String.raw`
        const assert = require('node:assert/strict');
        const path = require('node:path');
        const [core, action] = process.argv.slice(1);
        const { panelUsers } = require(path.join(core, 'models/panel-users'));
        const { panelNotifications } = require(path.join(core, 'models/panel-notifications'));
        const { addOrUpdateAccount, getAccounts } = require(path.join(core, 'models/store/accounts'));
        const { openStockingRotation } = require(path.join(core, 'services/ranch/stocking-rotation'));
        const { scanStore } = require(path.join(core, 'services/yyb-scan-store'));
        const { loadMapleReward, persistMapleReward } = require(path.join(core, 'services/activity-center-state'));
        const { configureAccountLedger, recordAccountReceipt, readAccountLedger } = require(path.join(core, 'services/account-ledger'));
        const { getSystemDateKey } = require(path.join(core, 'utils/utils'));
        const accountKey = 'fixture-account-key';
        const date = Date.parse('2026-12-04T04:00:00Z');
        if (action === 'write') {
            const user = panelUsers.create({ username: 'restore-member', password: 'synthetic-password' });
            const [voucher] = panelUsers.createVouchers({ type: 'quota', amount: 2, count: 1 });
            panelUsers.redeemVoucher(user.id, voucher.code);
            panelNotifications.add(user.id, { type: 'event', accountId: '1', title: '还原验证', text: '测试通知' });
            panelNotifications.setPushplusToken(user.id, 'fixtureprivatepushtoken');
            addOrUpdateAccount({ name: '还原账号', code: 'synthetic-code', platform: 'wx' }, user.id);
            scanStore.set('1', {}, 'synthetic-code', { provider: 'yyb', openid: 'fixture-app', accessToken: 'fake-token', refreshToken: 'fake-refresh' });
            scanStore.set('2', {}, 'synthetic-code-2', { provider: 'pcmgr', openid: 'fixture-pcmgr', accessToken: 'fake-token', refreshToken: 'fake-refresh' });
            persistMapleReward('share', getSystemDateKey(date), 4, '1');
            const rotation = openStockingRotation(accountKey);
            rotation.confirm('coop', 10);
            rotation.confirm('shed', 20);
            configureAccountLedger(accountKey);
            recordAccountReceipt('测试产物', [{ id: 80001, count: 1 }], [], date);
        } else {
            const [user] = panelUsers.list();
            assert.equal(user.username, 'restore-member');
            assert.equal(user.accountLimit, 3);
            assert.equal(panelUsers.listVouchers()[0].redeemedBy, user.id);
            assert.equal(panelNotifications.inbox(user.id).notifications[0].title, '还原验证');
            assert.equal(panelNotifications.getPushplusToken(user.id), 'fixtureprivatepushtoken');
            assert.equal(getAccounts().accounts[0].code, 'synthetic-code');
            assert.equal(scanStore.matches('1', { platform: 'wx', code: 'synthetic-code' }), true);
            assert.equal(scanStore.get('1').credentials.provider, 'yyb');
            assert.equal(scanStore.get('2').credentials.provider, 'pcmgr');
            assert.equal(loadMapleReward('share', getSystemDateKey(date), '1'), 4);
            const rotation = openStockingRotation(accountKey);
            assert.equal(rotation.last('coop'), 10);
            assert.equal(rotation.last('shed'), 20);
            const ledger = readAccountLedger(accountKey, getSystemDateKey(date));
            assert.equal(ledger.incomplete, false);
            assert.deepEqual(ledger.entries[0].income, [{ id: 80001, count: '1' }]);
        }
    `;
    const app = (action, data, runtime) => spawnSync(process.execPath, ['-e', program, core, action], {
        cwd: root, encoding: 'utf8',
        env: { ...process.env, FARM_DATA_DIR: path.join(root, data), FARM_RUNTIME_DIR: path.join(root, runtime) },
    });
    const write = app('write', 'data', 'runtime');
    assert.equal(write.status, 0, write.stderr);
    const backup = run('create', 'backup', 'data', 'runtime');
    assert.equal(backup.status, 0, backup.stderr);
    const restore = run('restore', 'backup', 'data-restored', 'runtime-restored');
    assert.equal(restore.status, 0, restore.stderr);
    const read = app('read', 'data-restored', 'runtime-restored');
    assert.equal(read.status, 0, read.stderr);
});

test('legacy backups can only be restored with explicit legacy mode', t => {
    const { root, run, put, read, exists } = fixture(t);
    const text = '{"accounts":[]}';
    put('backup/data/accounts.json', text);
    fs.mkdirSync(path.join(root, 'backup/runtime'));
    put('backup/manifest.json', JSON.stringify({ format: 1, entries: [
        { path: 'data', type: 'directory' },
        { path: 'data/accounts.json', type: 'file', size: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') },
        { path: 'runtime', type: 'directory' },
    ] }));
    assert.equal(run('check', 'backup').status, 1);
    assert.equal(run('restore', 'backup', 'data-out', 'runtime-out').status, 1);
    assert.equal(exists('data-out'), false);
    assert.equal(run('check', 'backup', '--legacy').status, 0);
    assert.equal(run('restore', 'backup', 'data-out', 'runtime-out', '--legacy').status, 0);
    assert.equal(read('data-out/accounts.json'), text);
});

test('a modified or extended backup and a wrong key never reach restore targets', t => {
    const { root, run, runWithKey, put, exists } = fixture(t);
    put('data/accounts.json', 'original');
    assert.equal(run('create', 'backup', 'data', 'runtime').status, 0);
    assert.equal(run('keygen', 'wrong.key').status, 0);
    assert.equal(runWithKey(path.join(root, 'wrong.key'), 'restore', 'backup', 'data-out', 'runtime-out').status, 1);
    assert.equal(exists('data-out'), false);
    assert.equal(run('keygen', 'data/nested.key').status, 0);
    assert.equal(runWithKey(path.join(root, 'data/nested.key'), 'create', 'backup-other', 'data', 'runtime').status, 1);
    const original = fs.readFileSync(path.join(root, 'backup/data/accounts.json'));
    put('backup/data/accounts.json', 'modified');
    assert.equal(run('check', 'backup').status, 1);
    assert.equal(run('restore', 'backup', 'data-out', 'runtime-out').status, 1);
    assert.equal(exists('data-out'), false);
    assert.equal(exists('runtime-out'), false);
    put('backup/data/accounts.json', original);
    put('backup/data/unlisted.json', '{}');
    assert.equal(run('check', 'backup').status, 1);
    assert.equal(run('create', 'data/nested-backup', 'data', 'runtime').status, 1);
});

test('backup rejects an in-tree directory link instead of following it', t => {
    const { root, run, put, exists } = fixture(t);
    put('external/secret.json', 'fixture');
    put('data/accounts.json', '{}');
    fs.symlinkSync(path.join(root, 'external'), path.join(root, 'data', 'redirect'), 'junction');
    assert.equal(run('create', 'backup', 'data', 'runtime').status, 1);
    assert.equal(exists('backup'), false);
});
