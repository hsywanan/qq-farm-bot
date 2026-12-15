const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-panel-notification-key-'));
process.env.FARM_RUNTIME_DIR = runtime;
test.after(() => fs.rmSync(runtime, { recursive: true, force: true }));
const { createPanelNotificationStore } = require('../dist/models/panel-notifications');
const { createReloginReminderService } = require('../dist/runtime/relogin-reminder');
const { renewalNoticeUrl, sendPersonalPush } = require('../dist/services/personal-push');

test('personal delivery uses a private HTTPS request and a time-limited owner-scoped notice', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-personal-push-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    let time = 1000;
    const inbox = createPanelNotificationStore(path.join(dir, 'inbox.json'), () => time);
    const token = 'synthetictoken0123456789';
    assert.equal(inbox.setPushplusToken('owner', token), true);
    assert.equal(inbox.getPushplusToken('other'), '');
    assert.equal(fs.readFileSync(path.join(dir, 'inbox.json'), 'utf8').includes(token), false);
    assert.equal(inbox.inbox('owner').pushplusConfigured, true);
    assert.equal(JSON.stringify(inbox.inbox('owner')).includes(token), false);
    assert.throws(() => inbox.setPushplusToken('owner', 'https://example.test/'), { code: 'INVALID_PUSHPLUS_TOKEN' });
    const id = inbox.add('owner', { type: 'renewal', title: '重新授权', text: '微信授权已失效', accountId: '1' });
    const link = renewalNoticeUrl(id, 'https://farm.example.test/');
    assert.equal(new URL(link).searchParams.get('renewalNotice'), id);
    assert.equal(renewalNoticeUrl(id, 'http://farm.example.test/'), null);
    assert.equal(inbox.getRenewalNotice('other', id), null);
    assert.equal(inbox.getRenewalNotice('owner', id).accountId, '1');
    time += 15 * 60_000;
    assert.equal(inbox.getRenewalNotice('owner', id), null);
    const accepted = await sendPersonalPush(token, '重新授权', link, async (url, request) => {
        assert.equal(url, 'https://www.pushplus.plus/send');
        assert.equal(request.redirect, 'error');
        assert.deepEqual(JSON.parse(request.body), {
            token, title: '重新授权', content: link, template: 'txt', channel: 'wechat',
        });
        return { ok: true, json: async () => ({ code: 200 }) };
    });
    assert.equal(accepted, true);
});

test('offline and worker events go to the current owner and never use the shared administrator push channel for a user', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-inbox-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const inbox = createPanelNotificationStore(path.join(dir, 'inbox.json'), () => 1_000);
    let ownerId = 'first-owner';
    let globalReads = 0;
    const personalMessages = [];
    const logs = [];
    const store = {
        getAccounts: () => ({ accounts: [{ id: '1', name: '微信游戏账号', ownerId }] }),
        getOfflineReminder: () => {
            globalReads++;
            return { notificationTypes: { offline: false } };
        },
    };
    inbox.setPushplusToken('first-owner', 'firstSyntheticToken12');
    inbox.setPushplusToken('second-owner', 'secondSyntheticToken12');
    const reminders = createReloginReminderService({
        store, inbox, log: (tag, message, fields) => logs.push({ tag, message, fields }), sendPushooMessage() { assert.fail('unexpected external push'); },
        async personalPush(token, title) { personalMessages.push({ token, title }); return true; },
    });
    await reminders.triggerOfflineReminder({ accountId: '1', reason: 'wx_authorization_expired' });
    await reminders.triggerOfflineReminder({ accountId: '1', reason: 'wx_authorization_expired' });
    await reminders.sendConfiguredPush({ accountId: '1', candidates: [{ type: 'shop', title: '商店提醒', content: '商店已刷新' }] });
    assert.equal(globalReads, 0);
    const ownerMessages = inbox.inbox(ownerId).notifications;
    assert.deepEqual(ownerMessages.map(item => item.type), ['event', 'renewal']);
    assert.deepEqual(personalMessages.map(message => message.token), ['firstSyntheticToken12', 'firstSyntheticToken12']);
    assert.equal(inbox.markRead('different-owner', ownerMessages[0].id), 0);
    assert.equal(inbox.markRead(ownerId, ownerMessages[0].id), 1);
    assert.equal(inbox.inbox(ownerId).notifications[0].readAt, 1_000);
    assert.deepEqual(inbox.inbox('admin').notifications, []);
    assert.ok(logs.every(log => log.tag === '通知' && log.fields.accountId === '1' && log.fields.meta.module === 'notification'));
    assert.equal(logs.filter(log => log.fields.meta.event === 'notification_inbox').length, 2);
    assert.equal(logs.filter(log => log.fields.meta.event === 'notification_push').length, 2);
    assert.equal(JSON.stringify(logs).includes('firstSyntheticToken12'), false);

    ownerId = 'second-owner';
    inbox.setPreferences(ownerId, { offline: false });
    await reminders.triggerOfflineReminder({ accountId: '1', reason: 'wx_reconnect_exhausted' });
    assert.deepEqual(inbox.inbox(ownerId).notifications, []);
    inbox.setPreferences(ownerId, { offline: true });
    await reminders.triggerOfflineReminder({ accountId: '1', reason: 'wx_reconnect_exhausted' });
    assert.equal(inbox.inbox(ownerId).notifications.length, 1);
    assert.equal(personalMessages.at(-1).token, 'secondSyntheticToken12');
    assert.equal(inbox.inbox('first-owner').notifications.length, 2);

    ownerId = 'admin';
    await reminders.triggerOfflineReminder({ accountId: '1', reason: 'wx_authorization_expired' });
    assert.equal(globalReads, 1);
    assert.equal(inbox.inbox('admin').notifications.length, 1);
});

test('a delayed administrator notification keeps its original audience and never crosses an account transfer', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-inbox-transfer-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const inbox = createPanelNotificationStore(path.join(dir, 'inbox.json'), () => 1000);
    inbox.setPushplusToken('admin', 'adminSyntheticToken12');
    inbox.setPushplusToken('member', 'memberSyntheticToken12');
    let ownerId = 'admin';
    let release;
    const wait = new Promise(resolve => { release = resolve; });
    const personal = [];
    const global = [];
    const reminder = createReloginReminderService({
        inbox, log() {},
        store: {
            getAccounts: () => ({ accounts: [{ id: '1', ownerId, name: '测试账号', platform: 'wx', createdAt: 3 }] }),
            getOfflineReminder: () => { global.push('read'); return { title: '管理员通知', msg: '自定义内容' }; },
        },
        sendPushooMessage: async () => { global.push('send'); },
        personalPush: async token => { personal.push(token); await wait; return true; },
    });
    const sent = reminder.triggerOfflineReminder({ accountId: '1', reason: 'wx_authorization_expired' });
    assert.deepEqual(personal, ['adminSyntheticToken12']);
    ownerId = 'member';
    release();
    await sent;
    assert.deepEqual(global, []);
    assert.deepEqual(personal, ['adminSyntheticToken12']);
    assert.equal(inbox.inbox('member').notifications.length, 0);
    assert.equal(inbox.inbox('admin').notifications[0].type, 'renewal');
    assert.equal(Object.hasOwn(inbox.inbox('admin').notifications[0], 'accountCreatedAt'), false);
});

test('牧场广告福利只在账号归属用户的面板提醒，同日重复检测不增加通知', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-ranch-ad-inbox-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'inbox.json');
    const account = { id: '1', ownerId: 'member', createdAt: 3, name: '牧场账号' };
    const { accountSessionKey } = require('../dist/session/ipc');
    const key = accountSessionKey(account);
    const build = () => createReloginReminderService({
        store: { getAccounts: () => ({ accounts: [account] }) },
        inbox: createPanelNotificationStore(file),
        log() {},
        sendPushooMessage() { assert.fail('unexpected external push'); },
        personalPush() { assert.fail('unexpected personal push'); },
    });
    build().notifyRanchAdBenefit('1', 'stale-worker', '2026-12-11');
    const notice = build();
    notice.notifyRanchAdBenefit('1', key, 'bad-date');
    notice.notifyRanchAdBenefit('1', key, '2026-12-11');
    build().notifyRanchAdBenefit('1', key, '2026-12-11');

    const inbox = createPanelNotificationStore(file);
    const messages = inbox.inbox('member').notifications;
    assert.equal(messages.length, 1);
    assert.match(messages[0].title, /广告福利可领/);
    assert.equal(Object.hasOwn(messages[0], 'dedupeKey'), false);
    assert.deepEqual(inbox.inbox('admin').notifications, []);

    inbox.setPreferences('member', { event: false });
    notice.notifyRanchAdBenefit('1', key, '2026-12-12');
    assert.equal(inbox.inbox('member').notifications.length, 1);
    inbox.setPreferences('member', { event: true });
    notice.notifyRanchAdBenefit('1', key, '2026-12-12');
    assert.equal(inbox.inbox('member').notifications.length, 2);
});
