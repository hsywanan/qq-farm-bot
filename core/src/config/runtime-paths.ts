export {};
const fs = require('node:fs');
const path = require('node:path');
const { resolveRuntimePaths, resolveWebRootInfo } = require('@qq-farm-bot/session-contract');
const isPackaged: boolean = !!(process as any).pkg;

function getResourceRoot(): string {
    const parent = path.join(__dirname, '..');
    // 编译和打包后仍从 src 读取协议、配置和 WASM 等静态资源。
    if (path.basename(parent) === 'dist') return path.join(parent, '..', 'src');
    return parent;
}

function getResourcePath(...segments: string[]): string {
    const builtin=path.join(getResourceRoot(), ...segments);
    if(segments[0]==='gameConfig') {
        const directory=path.join(getDataDir(),'official-resources');
        const pointer=path.join(directory,'active.json');
        if(fs.existsSync(pointer)) {
            const active=JSON.parse(fs.readFileSync(pointer,'utf8')).active;
            if(active!=='builtin') {
                if(typeof active!=='string'||!(/^[a-f0-9]{64}$/).test(active))throw new Error('官方资源版本标识无效');
                const candidate=path.join(directory,active,...segments.slice(1));
                if(fs.existsSync(candidate))return candidate;
                if(segments.length===1)throw new Error('已安装的官方资源目录不存在，请回滚资源');
            }
        }
    }
    return builtin;
}

function getAppRootForWritable(): string {
    return isPackaged ? path.dirname(process.execPath) : path.join(__dirname, '../..');
}

function getRuntimePaths() {
    const appRoot = getAppRootForWritable();
    return resolveRuntimePaths({
        appRoot,
        isPackaged,
        defaultRuntimeDir: isPackaged ? path.join(appRoot, 'runtime') : path.resolve(appRoot, '../runtime'),
        defaultResourceRoot: getResourceRoot(),
        defaultWebRoot: path.resolve(__dirname, '../../../web/dist'),
    });
}

function getWebRootInfo() {
    return resolveWebRootInfo(getRuntimePaths().runtimeDir, path.resolve(__dirname, '../../../web/dist'));
}

function getDataDir(): string {
    return process.env.FARM_DATA_DIR ? path.resolve(process.env.FARM_DATA_DIR) : path.join(getAppRootForWritable(), 'data');
}

function ensureDataDir(): string {
    const dir = getDataDir();
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return dir;
}

function getDataFile(filename: string): string {
    return path.join(getDataDir(), filename);
}

function getShareFilePath(): string {
    return getRuntimePaths().shareFilePath;
}

module.exports = {
    isPackaged,
    getResourceRoot,
    getResourcePath,
    getRuntimePaths,
    getWebRootInfo,
    getDataDir,
    getDataFile,
    ensureDataDir,
    getShareFilePath,
};
