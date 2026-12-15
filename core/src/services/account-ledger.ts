import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, fstatSync, mkdirSync, openSync, readSync } from 'node:fs';
import { dirname, join } from 'node:path';

const { getRuntimePaths } = require('../config/runtime-paths');
const { getSystemDateKey, logWarn } = require('../utils/utils');

type Item = { id: number; count: string };
type ReceiptItem = { id: unknown; count: unknown };
type Entry = { time: string; action: string; income: Item[]; expense: Item[] };

const MAX_READ_BYTES = 512 * 1024;
const MAX_ENTRIES = 500;
let accountKey = '';
let reportedWriteFailure = false;

export function configureAccountLedger(key: string) {
    accountKey = key;
    reportedWriteFailure = false;
}

function ledgerFile(key: string, day: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !key) throw new Error('收支记录日期或账号无效');
    const date = new Date(`${day}T00:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) throw new Error('收支记录日期无效');
    const accountHash = createHash('sha256').update(key).digest('hex');
    return join(getRuntimePaths().runtimeDir, 'account-ledger', accountHash, `${day}.jsonl`);
}

function confirmedItems(items: ReceiptItem[]): Item[] {
    const totals = new Map<number, bigint>();
    for (const item of items) {
        const id = Number(item?.id);
        if (typeof item?.count === 'number' && !Number.isSafeInteger(item.count)) continue;
        const count = String(item?.count ?? '');
        if (!Number.isSafeInteger(id) || id <= 0 || !/^[1-9]\d{0,19}$/.test(count)) continue;
        totals.set(id, (totals.get(id) ?? 0n) + BigInt(count));
    }
    return Array.from(totals, ([id, total]) => ({ id, count: total.toString() }));
}

export function recordAccountReceipt(action: string, income: ReceiptItem[] = [], expense: ReceiptItem[] = [], now = Date.now()) {
    if (!accountKey) return;
    try {
        const entry: Entry = { time: new Date(now).toISOString(), action, income: confirmedItems(income), expense: confirmedItems(expense) };
        if (!entry.income.length && !entry.expense.length) return;

        const file = ledgerFile(accountKey, getSystemDateKey(now));
        mkdirSync(dirname(file), { recursive: true });
        appendFileSync(file, `${JSON.stringify(entry)}\n`);
        reportedWriteFailure = false;
    } catch {
        if (reportedWriteFailure) return;
        reportedWriteFailure = true;
        logWarn('收支', '写入收支记录失败，请检查运行目录');
    }
}

function isLedgerItem(value: unknown): value is Item {
    if (!value || typeof value !== 'object') return false;
    const item = value as Item;
    return Number.isSafeInteger(item.id) && item.id > 0 && typeof item.count === 'string' && /^[1-9]\d*$/.test(item.count);
}

export function readAccountLedger(key: string, day: string = getSystemDateKey()) {
    const file = ledgerFile(key, day);
    let fd: number;
    try {
        fd = openSync(file, 'r');
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { day, entries: [], truncated: false, incomplete: false };
        throw error;
    }

    try {
        const size = fstatSync(fd).size;
        const offset = Math.max(0, size - MAX_READ_BYTES);
        const bytes = Buffer.alloc(size - offset);
        const read = readSync(fd, bytes, 0, bytes.length, offset);
        const lines = bytes.toString('utf8', 0, read).split('\n');
        if (offset) lines.shift();
        let incomplete = !!lines.pop() || read !== bytes.length;
        const entries: Entry[] = [];
        for (const line of lines.slice(-MAX_ENTRIES).reverse()) {
            try {
                const entry = JSON.parse(line) as Entry;
                if (typeof entry.time !== 'string' || !Number.isFinite(Date.parse(entry.time)) || typeof entry.action !== 'string'
                    || !Array.isArray(entry.income) || !entry.income.every(isLedgerItem)
                    || !Array.isArray(entry.expense) || !entry.expense.every(isLedgerItem)) {
                    throw new Error('Invalid receipt');
                }
                entries.push(entry);
            } catch {
                incomplete = true;
            }
        }
        return { day, entries, truncated: !!offset || lines.length > MAX_ENTRIES, incomplete };
    } finally {
        closeSync(fd);
    }
}
