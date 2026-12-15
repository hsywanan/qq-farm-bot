'use strict';

const assert = require('node:assert/strict');
const { fork, spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const net = require('node:net');
const { once } = require('node:events');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

async function unusedPort() {
    const server = net.createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = server.address().port;
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    return port;
}

function appEnvironment(port) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(FARM_|NODE_|PATH$)/i.test(key)));
    return { ...env, ADMIN_HOST: '127.0.0.1', ADMIN_PORT: String(port) };
}

function observe(child) {
    const state = { child, output: '', exit: null };
    for (const stream of [child.stdout, child.stderr]) {
        stream.on('data', chunk => { state.output = (state.output + chunk).slice(-8000); });
    }
    state.done = new Promise(resolve => {
        const finish = result => { state.exit = result; resolve(result); };
        child.once('error', error => finish(error.message));
        child.once('exit', (code, signal) => finish(String(signal || code)));
    });
    return state;
}

async function stop(state) {
    if (state.exit !== null) return;
    state.child.kill();
    await Promise.race([state.done, delay(3000, null, { ref: false })]);
    if (state.exit !== null) return;
    state.child.kill('SIGKILL');
    const exit = await Promise.race([state.done, delay(3000, null, { ref: false })]);
    assert.notEqual(exit, null, '验证用进程未退出');
}

function http(origin, pathname, options = {}) {
    return fetch(new URL(pathname, origin), { ...options, signal: AbortSignal.timeout(4000), redirect: 'error' });
}

async function checkHttp(origin, requireSessionHost = false) {
    const version = await http(origin, '/api/game-version');
    assert.equal(version.status, 200, '版本接口无法访问');
    if (requireSessionHost) {
        const info = await version.json();
        assert.equal(info.serviceSummary?.hostRunning, true, '面板未连通会话宿主');
    }
    assert.equal((await http(origin, '/api/accounts')).status, 401, '账号接口应要求登录');
    const home = await http(origin, '/');
    assert.equal(home.status, 200, '面板无法访问');
    const script = (await home.text()).match(/<script\b[^>]*\bsrc="(\/[^"?#]+\.js)"/)?.[1];
    assert.ok(script, '面板缺少脚本地址');
    const asset = await http(origin, script);
    assert.equal(asset.status, 200, '面板脚本无法访问');
    assert.match(asset.headers.get('content-type'), /javascript/i);
    assert.ok((await asset.arrayBuffer()).byteLength > 1000, '面板脚本为空或不完整');
    const itemData = await http(origin, '/game-config/ItemInfo.json');
    assert.equal(itemData.status, 200, '内置物品配置无法访问');
    assert.ok((await itemData.json()).some(item => item.id === 1001), '内置物品配置缺少金币');
}

async function waitForPanel(state, origin) {
    for (let attempt = 0; attempt < 80; attempt++) {
        if (state.exit !== null) throw new Error(`程序提前退出（${state.exit}）`);
        const ready = await fetch(new URL('/api/game-version', origin), { signal: AbortSignal.timeout(350) }).catch(() => null);
        if (ready?.ok) return;
        await delay(125);
    }
    throw new Error('等待面板启动超时');
}

async function authenticated(origin, token, pathname, expected, body) {
    const response = await http(origin, pathname, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', ...(token ? { 'x-admin-token': token } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(response.status, expected, pathname);
    const payload = await response.json();
    assert.ok(payload.ok, pathname);
    return payload.data;
}

async function checkEmbeddedWorker(executable, cwd, env) {
    const worker = observe(fork(executable, [], {
        execPath: executable, cwd, env: { ...env, FARM_WORKER: '1', FARM_ACCOUNT_ID: 'release-smoke' },
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
    }));
    try {
        const result = new Promise(resolve => worker.child.on('message', message => {
            if (message.type === 'api_response' && message.id === 'offline') resolve(message);
        }));
        worker.child.send({ type: 'api_call', id: 'offline', method: 'getLands', args: [] });
        const reply = await Promise.race([result, worker.done.then(() => null), delay(5000, null, { ref: false })]);
        assert.ok(reply, '内置工作进程未返回 IPC 结果');
        assert.match(reply.error?.message, /账号未连接/, '离线账号不可执行游戏操作');
        worker.child.send({ type: 'stop' });
        assert.equal(await Promise.race([worker.done, delay(5000, null, { ref: false })]), '0', '内置工作进程未正常退出');
    } catch (error) {
        console.error(worker.output);
        throw error;
    } finally {
        await stop(worker);
    }
}

async function checkExecutable(input) {
    const folder = await fs.mkdtemp(path.join(tmpdir(), 'farm-release-check-'));
    const executable = path.join(folder, path.basename(input));
    const cwd = path.join(folder, 'launch');
    let processState;
    try {
        await fs.mkdir(cwd);
        await fs.copyFile(input, executable);
        if (process.platform !== 'win32') await fs.chmod(executable, 0o700);
        const port = await unusedPort();
        const env = appEnvironment(port);
        const origin = `http://127.0.0.1:${port}`;
        const boot = async () => {
            processState = observe(spawn(executable, [], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }));
            await waitForPanel(processState, origin);
        };
        const login = (credentials = { username: 'admin', password: 'admin' }) => (
            authenticated(origin, null, '/api/login', 200, credentials)
        );
        await boot();
        await checkHttp(origin);
        await fs.access(path.join(folder, 'data', 'admin.json'));
        await assert.rejects(fs.access(path.join(cwd, 'data')), { code: 'ENOENT' });
        const first = await login();
        assert.equal(first.mustChangePassword, true);
        const restricted = await http(origin, '/api/admin/users', { headers: { 'x-admin-token': first.token } });
        assert.equal(restricted.status, 401, '默认管理员设置凭据前不得访问用户列表');
        const newCredentials = { username: 'release-smoke-admin', password: 'release-fixture-admin-password' };
        await authenticated(origin, first.token, '/api/admin/credentials', 200, {
            oldPassword: 'admin', newUsername: newCredentials.username, newPassword: newCredentials.password,
        });
        const expired = await http(origin, '/api/admin/users', { headers: { 'x-admin-token': first.token } });
        assert.equal(expired.status, 401, '修改管理员凭据后旧会话仍可用');
        const initialized = await login(newCredentials);
        const [registration] = await authenticated(origin, initialized.token, '/api/admin/vouchers', 201, {
            type: 'registration', amount: 7, count: 1,
        });
        const { user } = await authenticated(origin, null, '/api/register', 201, {
            username: 'release-smoke-user', password: 'release-fixture-password', code: registration.code,
        });
        await stop(processState);
        await boot();
        const second = await login(newCredentials);
        assert.equal(second.role, 'admin', '重启后新管理员无法登录');
        const users = await authenticated(origin, second.token, '/api/admin/users', 200);
        assert.equal(users.find(entry => entry.id === user.id)?.accountLimit, 1, '重启后面板数据未读回');
        await stop(processState);
        await checkEmbeddedWorker(executable, cwd, env);
    } catch (error) {
        if (processState?.output) console.error(processState.output);
        throw error;
    } finally {
        if (processState) await stop(processState);
        await fs.rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
    }
}

async function main([mode, input, ...rest]) {
    const requireSessionHost = rest.length === 1 && rest[0] === '--require-session-host';
    if (!input || (rest.length && !(mode === 'http' && requireSessionHost))) {
        throw new Error('用法：check-release-runtime.cjs binary <路径> 或 http <本机端口> [--require-session-host]');
    }
    if (mode === 'binary') await checkExecutable(path.resolve(input));
    else if (mode === 'http' && /^[1-9]\d*$/.test(input) && Number(input) <= 65535) {
        await checkHttp(`http://127.0.0.1:${input}`, requireSessionHost);
    }
    else throw new Error('验证模式或本机端口无效');
    console.log('运行验证通过。');
}

main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
