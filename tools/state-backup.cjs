const fs = require('node:fs/promises');
const { constants, createReadStream, createWriteStream } = require('node:fs');
const { createCipheriv, createDecipheriv, createHash, randomBytes } = require('node:crypto');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const path = require('node:path');

const BACKUP_FORMAT = 1;
const ENCRYPTED_FORMAT = 2;
const HEADER_BYTES = 28;
const DATA_EXCLUDES = new Set(['logs', 'admin-sessions.json', 'login-attempts.json']);
const RUNTIME_INCLUDES = new Set(['account-ledger', 'session-host-data', 'panel-storage.key']);
const HOST_EXCLUDES = new Set(['logs']);

async function statIfPresent(target) {
    try {
        return await fs.lstat(target);
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        return null;
    }
}

async function realParent(target) {
    const full = path.resolve(target);
    if (full === path.parse(full).root) throw new Error('不能使用文件系统根目录');
    return path.join(await fs.realpath(path.dirname(full)), path.basename(full));
}

function contains(parent, child) {
    const relative = path.relative(parent, child);
    return !relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
}

function requireSeparate(paths) {
    for (const [i, left] of paths.entries()) {
        for (const right of paths.slice(i + 1)) {
            if (contains(left, right) || contains(right, left)) throw new Error('数据目录、运行目录和备份目录必须相互独立');
        }
    }
}

async function requireNew(target) {
    if (await statIfPresent(target)) throw new Error(`目标已存在，请使用新目录：${target}`);
}

async function copyTree(source, target, include = () => true, transfer = copyFile, relative = '') {
    const info = await fs.lstat(source);
    if (info.isDirectory()) {
        await fs.mkdir(target, { mode: 0o700 });
        for (const entry of await fs.readdir(source)) {
            if (include(entry)) {
                const name = relative ? `${relative}/${entry}` : entry;
                await copyTree(path.join(source, entry), path.join(target, entry), undefined, transfer, name);
            }
        }
        return;
    }
    if (!info.isFile()) throw new Error(`存在符号链接或特殊文件：${source}`);
    await transfer(source, target, relative);
    await fs.chmod(target, 0o600);
}

function copyFile(source, target) {
    return fs.copyFile(source, target, constants.COPYFILE_EXCL);
}

function createBackupCipher(key, iv, relative, tag) {
    const cipher = tag ? createDecipheriv('aes-256-gcm', key, iv) : createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(`Farm-Helper backup v2:${relative}`));
    if (tag) cipher.setAuthTag(tag);
    return cipher;
}

function encryptFile(key) {
    return async (source, target, relative) => {
        const iv = randomBytes(12);
        const cipher = createBackupCipher(key, iv, relative);
        await fs.writeFile(target, Buffer.concat([iv, Buffer.alloc(16)]), { flag: 'wx', mode: 0o600 });
        await pipeline(createReadStream(source), cipher, createWriteStream(target, { flags: 'a' }));
        const file = await fs.open(target, 'r+');
        try { await file.write(cipher.getAuthTag(), 0, 16, 12); }
        finally { await file.close(); }
    };
}

function decryptFile(key, entries) {
    const hashes = new Map(entries.filter(entry => entry.type === 'file').map(entry => [entry.path, entry.sha256]));
    return async (source, target, relative) => {
        if (!hashes.has(relative)) throw new Error('恢复过程中发现未登记的备份文件');
        const header = Buffer.alloc(HEADER_BYTES);
        const file = await fs.open(source, 'r');
        try {
            if ((await file.read(header, 0, header.length, 0)).bytesRead !== header.length) {
                throw new Error('加密备份文件不完整');
            }
        } finally { await file.close(); }
        const cipher = createBackupCipher(key, header.subarray(0, 12), relative, header.subarray(12));
        const hash = createHash('sha256').update(header);
        const verify = new Transform({
            transform(chunk, _encoding, done) {
                hash.update(chunk);
                done(null, chunk);
            },
        });
        await pipeline(createReadStream(source, { start: HEADER_BYTES }), verify, cipher,
            createWriteStream(target, { flags: 'wx', mode: 0o600 }));
        if (hash.digest('hex') !== hashes.get(relative)) throw new Error('恢复过程中发现备份文件已变更');
        hashes.delete(relative);
    };
}

async function readBackupKey(bundle, data, runtime) {
    const keyPath = process.env.FARM_BACKUP_KEY_FILE?.trim();
    if (!keyPath) throw new Error('请通过 FARM_BACKUP_KEY_FILE 指定单独保存的备份密钥');
    const keyFile = await realParent(keyPath);
    requireSeparate([bundle, data, runtime, keyFile].filter(Boolean));
    const info = await fs.lstat(keyFile);
    if (!info.isFile() || info.size !== 32) throw new Error('备份密钥须为单独保存的 32 字节普通文件');
    return fs.readFile(keyFile);
}

async function collectEntries(root, relative) {
    const target = path.join(root, ...relative.split('/'));
    const info = await fs.lstat(target);
    if (info.isDirectory()) {
        const files = [{ path: relative, type: 'directory' }];
        for (const name of (await fs.readdir(target)).sort()) {
            files.push(...await collectEntries(root, `${relative}/${name}`));
        }
        return files;
    }
    if (!info.isFile()) throw new Error(`备份包含符号链接或特殊文件：${relative}`);
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(target)) hash.update(chunk);
    return [{ path: relative, type: 'file', size: info.size, sha256: hash.digest('hex') }];
}

async function snapshotEntries(root, manifestName) {
    const directories = ['data', 'runtime'];
    const contents = (await fs.readdir(root)).filter(name => name !== manifestName).sort();
    if (JSON.stringify(contents) !== JSON.stringify(directories)) throw new Error('备份目录布局无效');
    const entries = [];
    for (const name of directories) {
        if (!(await fs.lstat(path.join(root, name))).isDirectory()) throw new Error(`备份缺少目录：${name}`);
        entries.push(...await collectEntries(root, name));
    }
    return entries;
}

async function copyRuntime(source, target, transfer) {
    await fs.mkdir(target, { mode: 0o700 });
    const info = await statIfPresent(source);
    if (!info) return;
    if (!info.isDirectory()) throw new Error('运行目录必须是普通目录');
    for (const name of RUNTIME_INCLUDES) {
        const child = path.join(source, name);
        const stat = await statIfPresent(child);
        if (!stat) continue;
        if (name === 'panel-storage.key' ? !stat.isFile() : !stat.isDirectory()) {
            throw new Error(`运行数据类型无效：${name}`);
        }
        await copyTree(child, path.join(target, name), entry => name !== 'session-host-data' || !HOST_EXCLUDES.has(entry),
            transfer, `runtime/${name}`);
    }
}

async function verifySnapshot(root, key) {
    if (!(await fs.lstat(root)).isDirectory()) throw new Error('备份必须是普通目录');
    const manifestName = key ? 'manifest.enc' : 'manifest.json';
    const manifestPath = path.join(root, manifestName);
    const manifestInfo = await fs.lstat(manifestPath);
    if (!manifestInfo.isFile() || manifestInfo.size > 16 * 1024 * 1024) throw new Error('备份清单无效');
    const contents = await fs.readFile(manifestPath);
    let json = contents;
    if (key) {
        if (contents.length < HEADER_BYTES) throw new Error('备份清单无效');
        const cipher = createBackupCipher(key, contents.subarray(0, 12), manifestName, contents.subarray(12, HEADER_BYTES));
        json = Buffer.concat([cipher.update(contents.subarray(HEADER_BYTES)), cipher.final()]);
    }
    const manifest = JSON.parse(json.toString('utf8'));
    if (manifest.format !== (key ? ENCRYPTED_FORMAT : BACKUP_FORMAT) || !Array.isArray(manifest.entries)) throw new Error('备份格式不受支持');
    const actual = await snapshotEntries(root, manifestName);
    if (JSON.stringify(manifest.entries) !== JSON.stringify(actual)) throw new Error('备份文件与校验清单不一致');
    return actual;
}

async function createBackup(bundle, data, runtime, key) {
    requireSeparate([bundle, data, runtime]);
    await requireNew(bundle);
    if (!(await fs.lstat(data)).isDirectory()) throw new Error('数据目录必须是普通目录');
    const stage = await fs.mkdtemp(path.join(path.dirname(bundle), '.farm-backup-'));
    try {
        const transfer = encryptFile(key);
        await copyTree(data, path.join(stage, 'data'), entry => !DATA_EXCLUDES.has(entry), transfer, 'data');
        await copyRuntime(runtime, path.join(stage, 'runtime'), transfer);
        const manifestName = 'manifest.enc';
        const entries = await snapshotEntries(stage, manifestName);
        const iv = randomBytes(12);
        const cipher = createBackupCipher(key, iv, manifestName);
        const manifest = JSON.stringify({ format: ENCRYPTED_FORMAT, createdAt: new Date().toISOString(), entries });
        const ciphertext = Buffer.concat([cipher.update(manifest, 'utf8'), cipher.final()]);
        await fs.writeFile(path.join(stage, manifestName), Buffer.concat([iv, cipher.getAuthTag(), ciphertext]),
            { flag: 'wx', mode: 0o600 });
        await verifySnapshot(stage, key);
        await requireNew(bundle);
        await fs.rename(stage, bundle);
        return entries;
    } finally {
        await fs.rm(stage, { recursive: true, force: true });
    }
}

async function restoreBackup(bundle, data, runtime, key) {
    requireSeparate([bundle, data, runtime]);
    await requireNew(data);
    await requireNew(runtime);
    const entries = await verifySnapshot(bundle, key);
    const stages = [];
    const published = [];
    const restored = new Set();
    const transfer = key ? decryptFile(key, entries) : copyFile;
    try {
        for (const [name, target] of [['data', data], ['runtime', runtime]]) {
            const stage = await fs.mkdtemp(path.join(path.dirname(target), '.farm-restore-'));
            stages.push({ stage, target, name });
            await copyTree(path.join(bundle, name), path.join(stage, name), undefined, transfer, name);
            const actual = await collectEntries(stage, name);
            for (const entry of actual) restored.add(entry.path);
            if (!key) {
                const expected = entries.filter(entry => entry.path === name || entry.path.startsWith(name + '/'));
                if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`恢复副本校验失败：${name}`);
            }
        }
        if (restored.size !== entries.length || entries.some(entry => !restored.has(entry.path))) {
            throw new Error('恢复过程中发现备份目录已变更');
        }
        for (const item of stages) {
            await requireNew(item.target);
            await fs.rename(path.join(item.stage, item.name), item.target);
            published.push(item);
        }
        return entries;
    } catch (error) {
        for (const item of published.reverse()) {
            try {
                await fs.rename(item.target, path.join(item.stage, item.name));
            } catch {
                throw new Error(`恢复中断，已写入的目录未能移回：${item.target}。请保持服务停止并检查原备份。`, { cause: error });
            }
        }
        throw error;
    } finally {
        for (const item of stages) await fs.rm(item.stage, { recursive: true, force: true });
    }
}

async function main(args) {
    const legacy = args.includes('--legacy');
    if (legacy) args = args.filter(arg => arg !== '--legacy');
    const [action, bundleArg, dataArg, runtimeArg] = args;
    if (action === 'keygen' && args.length === 2 && !legacy) {
        await fs.writeFile(await realParent(bundleArg), randomBytes(32), { flag: 'wx', mode: 0o600 });
        console.log('已生成备份密钥，请与备份分开保存。');
        return;
    }
    const valid = action === 'check' && args.length === 2 || ['create', 'restore'].includes(action) && args.length === 4;
    if (!valid) throw new Error('用法：state-backup.cjs create|restore <备份目录> <数据目录> <运行目录>、check <备份目录> 或 keygen <密钥文件>');
    if (legacy && action === 'create') throw new Error('--legacy 仅用于校验或恢复旧版未加密备份');
    const bundle = await realParent(bundleArg);
    let entries;
    if (action === 'check') {
        const key = legacy ? null : await readBackupKey(bundle);
        entries = await verifySnapshot(bundle, key);
    } else {
        const [data, runtime] = await Promise.all([realParent(dataArg), realParent(runtimeArg)]);
        const key = legacy ? null : await readBackupKey(bundle, data, runtime);
        entries = await (action === 'create' ? createBackup : restoreBackup)(bundle, data, runtime, key);
    }
    const labels = { create: '已创建备份', check: '备份校验通过', restore: '已恢复备份到新目录' };
    console.log(`${labels[action]}。文件数 ${entries.filter(entry => entry.type === 'file').length}。`);
}

if (require.main === module) {
    main(process.argv.slice(2)).catch(error => {
        console.error(error.message);
        process.exitCode = 1;
    });
}
