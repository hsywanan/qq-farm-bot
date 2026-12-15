import { createHash } from 'node:crypto';
import path from 'node:path';

const { getDataDir } = require('../../config/runtime-paths');
const { readJsonFileStrict, writeJsonFileAtomic } = require('../json-db');

export type RanchHousing = 'coop' | 'shed';
type Cursor = Partial<Record<RanchHousing, number>>;

export function selectRotatingAnimal<T>(
    order: readonly number[], last: number | undefined, candidates: readonly T[], getAnimalId: (candidate: T) => number,
): T | undefined {
    const next = last === undefined ? 0 : order.indexOf(last) + 1;
    const byId = new Map(candidates.map(candidate => [getAnimalId(candidate), candidate]));
    for (let offset = 0; offset < order.length; offset++) {
        const candidate = byId.get(order[(next + offset) % order.length]);
        if (candidate !== undefined) return candidate;
    }
    return undefined;
}

export function openStockingRotation(accountId: string, directory = getDataDir()) {
    if (!accountId) throw new Error('缺少牧场轮养账号');
    const filename = path.join(directory, 'ranch-rotation', `${createHash('sha256').update(accountId).digest('hex')}.json`);
    const raw = readJsonFileStrict(filename, () => ({}));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('牧场轮养进度格式无效');
    const cursor: Cursor = {};
    for (const key of ['coop', 'shed'] as const) {
        if (Number.isSafeInteger(raw[key]) && raw[key] > 0) cursor[key] = raw[key];
    }
    return {
        last: (housing: RanchHousing) => cursor[housing],
        confirm(housing: RanchHousing, animalId: number) {
            if (cursor[housing] === animalId) return;
            writeJsonFileAtomic(filename, { ...cursor, [housing]: animalId });
            cursor[housing] = animalId;
        },
    };
}
