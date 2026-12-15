'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { validateSelectedConfigs } = require('./download-game-config');

const baseDir = path.join(__dirname, '../core/src/gameConfig');
const keys = {
    ItemInfo: ['id'], Goods: ['id'], Plant: ['id'], RoleLevel: ['level'],
    Land: ['id'], LandLevel: ['id'], LandLevelNeed: ['land_id', 'level'],
    MutantEffect: ['id'], BuffCfg: ['id'], Illustrated: ['id'],
};

function readJson(file) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    } catch (error) {
        throw new Error(`无法读取 ${file}：${error.message}`);
    }
}

function index(rows, name) {
    if (!Array.isArray(rows) || !rows.length) throw new Error(`${name} 必须是非空数组`);
    const result = new Map();
    for (const row of rows) {
        const values = keys[name].map(key => row?.[key]);
        if (values.some(id => !Number.isSafeInteger(id) || id <= 0)) {
            throw new Error(`${name} 存在无效主键，需提供正整数 ${keys[name].join('、')}`);
        }
        const key = values.join(':');
        if (result.has(key)) throw new Error(`${name} 主键重复：${key}`);
        result.set(key, row);
    }
    return result;
}

function validateProjectReferences(tables) {
    const items = new Set(tables.get('ItemInfo').map(row => row.id));
    const lands = new Set(tables.get('Land').map(row => row.id));
    const levels = new Set(tables.get('LandLevel').map(row => row.land_level));
    function requireReference(ids, id, source) {
        if (!ids.has(id)) throw new Error(`${source} 引用了不存在的数据：${id}`);
    }

    for (const row of tables.get('Goods')) {
        requireReference(items, row.item_id, `Goods ${row.id}.item_id`);
        if (!Number.isSafeInteger(row.item_count) || row.item_count < 1) throw new Error(`Goods ${row.id}.item_count 必须是正整数`);
        if (!Number.isSafeInteger(row.price_count) || row.price_count < 0) throw new Error(`Goods ${row.id}.price_count 必须是非负整数`);
        for (const field of ['discount_price', 'limit_count', 'one_buy_count']) {
            const value = row[field];
            if (value != null && (!Number.isSafeInteger(value) || value < 0)) throw new Error(`Goods ${row.id}.${field} 必须是非负整数或空值`);
        }
        const hasCurrency = row.price_id != null && row.price_id !== 0;
        if (hasCurrency || row.price_count > 0 || row.discount_price > 0) requireReference(items, row.price_id, `Goods ${row.id}.price_id`);
    }
    for (const row of tables.get('Illustrated')) {
        requireReference(items, row.param, `Illustrated ${row.id}.param`);
    }
    for (const row of tables.get('LandLevelNeed')) {
        const label = `LandLevelNeed ${row.land_id}:${row.level}`;
        requireReference(lands, row.land_id, label);
        requireReference(levels, row.level, label);
        if (typeof row.items_need !== 'string' || !/^[1-9]\d*:[1-9]\d*(?:;[1-9]\d*:[1-9]\d*)*;?$/.test(row.items_need)) {
            throw new Error(`${label} 升级费用格式无效`);
        }
        for (const cost of row.items_need.split(';').filter(Boolean)) {
            requireReference(items, Number(cost.split(':')[0]), `${label} 升级费用`);
        }
    }
}

function compare(before, after) {
    const added = [...after.keys()].filter(id => !before.has(id));
    const removed = [...before.keys()].filter(id => !after.has(id));
    const changed = [];
    for (const [id, next] of after) {
        if (!before.has(id)) continue;
        const prev = before.get(id);
        const fields = [...new Set([...Object.keys(prev), ...Object.keys(next)])]
            .filter(field => !isDeepStrictEqual(prev[field], next[field])).sort();
        if (fields.length) changed.push({ id, fields });
    }
    const orderChanged = !isDeepStrictEqual(
        [...before.keys()].filter(id => after.has(id)),
        [...after.keys()].filter(id => before.has(id)),
    );
    return { added, removed, changed, orderChanged };
}

function inspectCandidate(candidateDir) {
    if (!fs.statSync(candidateDir).isDirectory()) throw new Error('候选配置路径必须是目录');
    const tables = new Map();
    const reports = [];
    for (const name of Object.keys(keys)) {
        const baseline = readJson(path.join(baseDir, `${name}.json`));
        const candidates = [`${name}.json`, `allconfig/${name}.json`]
            .filter(file => fs.existsSync(path.join(candidateDir, file)));
        const current = candidates.length ? readJson(path.join(candidateDir, candidates[0])) : baseline;
        if (candidates.length === 2 && !isDeepStrictEqual(current, readJson(path.join(candidateDir, candidates[1])))) {
            throw new Error(`${name} 同时出现在候选根目录和 allconfig，且内容不同`);
        }
        tables.set(name, current);
        const next = index(current, name);
        if (candidates.length) {
            reports.push({ table: name, source: candidates[0], currentRows: baseline.length, candidateRows: current.length,
                ...compare(index(baseline, name), next) });
        }
    }
    if (!reports.length) throw new Error('候选目录没有支持检查的配置文件');
    validateSelectedConfigs(tables);
    validateProjectReferences(tables);
    return reports;
}

function main(args) {
    const positional = args.filter(arg => arg !== '--json');
    if (positional.length !== 1 || positional[0].startsWith('--')) {
        throw new Error('用法：node tools/check-game-config.cjs <候选目录> [--json]');
    }
    const reports = inspectCandidate(path.resolve(positional[0]));
    if (args.includes('--json')) {
        console.log(JSON.stringify(reports, null, 2));
        return;
    }
    for (const report of reports) {
        const { table, currentRows, candidateRows, added, removed, changed, orderChanged } = report;
        const summary = `${table} ${currentRows} → ${candidateRows} 条，新增 ${added.length}，移除 ${removed.length}，修改 ${changed.length}`;
        console.log(orderChanged ? summary + '，共同条目的顺序有变' : summary);
        if (added.length) console.log('  新增编号 ' + added.join('、'));
        if (removed.length) console.log('  移除编号 ' + removed.join('、'));
        for (const row of changed) console.log(`  修改 ${row.id} 的 ${row.fields.join('、')}`);
    }
    console.log('配置校验通过。');
}

if (require.main === module) {
    try {
        main(process.argv.slice(2));
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}

module.exports = { inspectCandidate };
