const PUSHPLUS_ENDPOINT = 'https://www.pushplus.plus/send';

export async function sendPersonalPush(token: string, title: string, text: string, request: typeof fetch = fetch): Promise<boolean> {
    const response = await request(PUSHPLUS_ENDPOINT, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, title, content: text, template: 'txt', channel: 'wechat' }),
        signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return false;
    return Number((await response.json())?.code) === 200;
}

export function renewalNoticeUrl(id: string, publicUrl: string | undefined = process.env.FARM_PANEL_PUBLIC_URL): string | null {
    if (!publicUrl) return null;
    try {
        const url = new URL(publicUrl);
        if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
        url.searchParams.set('renewalNotice', id);
        return url.href;
    } catch {
        return null;
    }
}
