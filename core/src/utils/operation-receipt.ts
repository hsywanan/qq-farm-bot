import { AsyncLocalStorage } from 'node:async_hooks';
import { beginTask, finishTask } from '../models/task-journal';
interface Receipt { writes: Array<{service: string, method: string}> }
const storage = new AsyncLocalStorage<Receipt>();
export function currentOperationReceipt() { return storage.getStore(); }
export function markOperationSent(receipt: Receipt | undefined, service: string, method: string) {
    if (receipt && !/^(?:Get|List|Query|Check|Fetch|Read|Load|ShopProfiles|ShopInfo|RefreshShopInfo)/.test(method)) receipt.writes.push({service,method});
}
export async function runTrackedTask<T>(account: string, task: string, run: () => Promise<T>): Promise<T> {
    const id = beginTask(account, task);
    const receipt: Receipt = {writes:[]};
    try {
        const result = await storage.run(receipt, run);
        finishTask(id, 'confirmed');
        return result;
    } catch (cause: any) {
        const only = receipt.writes[0];
        const rejected = !receipt.writes.length || receipt.writes.length === 1 && cause.name === 'GatewayError'
            && cause.serviceName === only.service && cause.methodName === only.method;
        finishTask(id, rejected ? 'rejected' : 'uncertain');
        throw cause;
    }
}
