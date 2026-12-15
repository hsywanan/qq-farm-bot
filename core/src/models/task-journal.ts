import { randomUUID } from 'node:crypto';
import { withPanelDatabase } from './panel-database';
const { getDataFile } = require('../config/runtime-paths');
export type TaskState = 'running' | 'confirmed' | 'rejected' | 'uncertain' | 'reviewed';
function database<T>(fn: (db: any) => T): T {
    return withPanelDatabase(getDataFile('panel-users.json'), db => {
        db.exec(`CREATE TABLE IF NOT EXISTS task_journal (
            id TEXT PRIMARY KEY, account TEXT NOT NULL, task TEXT NOT NULL,
            state TEXT NOT NULL, started INTEGER NOT NULL, finished INTEGER, note TEXT
        ); CREATE INDEX IF NOT EXISTS task_journal_account ON task_journal(account, started);`);
        return fn(db);
    });
}
export function recoverInterruptedTasks(account: string): void {
    if (!account) return;
    database(db => db.run("UPDATE task_journal SET state='uncertain', finished=?, note='连接中断或进程重启，需核对游戏状态' WHERE account=? AND state='running'", [Date.now(), account]));
}
export function beginTask(account: string, task: string): string {
    if (!account || !/^[a-zA-Z0-9_:.-]{1,100}$/.test(task)) throw new Error('任务标识无效');
    return database(db => {
        db.exec('BEGIN IMMEDIATE');
        try {
            const unresolved = db.get("SELECT id FROM task_journal WHERE account=? AND task=? AND state IN ('running','uncertain') LIMIT 1", [account, task]);
            if (unresolved) throw Object.assign(new Error('同类操作有待核验结果，请在任务中心核对后再执行'), { code: 'TASK_RECONCILIATION_REQUIRED' });
            const id = randomUUID();
            db.run("INSERT INTO task_journal(id,account,task,state,started) VALUES(?,?,?,'running',?)", [id, account, task, Date.now()]);
            db.exec('COMMIT');
            return id;
        } catch (e) { if (db.inTransaction) db.exec('ROLLBACK'); throw e; }
    });
}
export function finishTask(id: string, state: TaskState): void {
    database(db => {
        db.run('UPDATE task_journal SET state=?,finished=? WHERE id=? AND state=\'running\'', [state, Date.now(), id]);
        // Retain uncertainty until explicitly reconciled; only prune completed history.
        db.run("DELETE FROM task_journal WHERE state IN ('confirmed','rejected','reviewed') AND started < ?", [Date.now() - 30 * 86400_000]);
    });
}
export function listTasks(account: string) {
    return database(db => db.all('SELECT id,task,state,started,finished,note FROM task_journal WHERE account=? ORDER BY started DESC LIMIT 100', [account]));
}
export function reviewTask(account: string, id: unknown) {
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('任务编号无效');
    database(db => db.run("UPDATE task_journal SET state='reviewed',finished=?,note='用户已核对游戏状态' WHERE id=? AND account=? AND state='uncertain'", [Date.now(), id, account]));
}
