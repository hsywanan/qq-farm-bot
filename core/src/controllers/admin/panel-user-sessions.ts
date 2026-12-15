import { createHash } from 'node:crypto';
import { panelUsers } from '../../models/panel-users';

const SESSION_TTL = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS_PER_USER = 8;
const sessions = new Map<string, { userId: string; revision: string; expiresAt: number }>();
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export function addPanelUserSession(token: string, userId: string, revision: string): void {
    const now = Date.now();
    const active: string[] = [];
    for (const [key, session] of sessions) {
        if (session.expiresAt <= now) sessions.delete(key);
        else if (session.userId === userId) active.push(key);
    }
    for (const key of active.slice(0, Math.max(0, active.length + 1 - MAX_SESSIONS_PER_USER))) {
        sessions.delete(key);
    }
    sessions.set(hash(token), { userId, revision, expiresAt: now + SESSION_TTL });
}

export function getPanelUserSession(token: string) {
    if (!token) return null;
    const key = hash(token);
    const session = sessions.get(key);
    if (!session) return null;
    const user = session.expiresAt > Date.now() ? panelUsers.validateSession(session.userId, session.revision) : null;
    if (!user) sessions.delete(key);
    return user;
}

export function removePanelUserSession(token: string) {
    return sessions.delete(hash(token));
}
