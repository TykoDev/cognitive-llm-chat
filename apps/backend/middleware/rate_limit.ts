
import { kv } from "../services/db.ts";

const LIMIT = 60; // Requests per minute
const WINDOW = 60 * 1000; // 1 minute in ms

export async function checkRateLimit(ip: string): Promise<{ allowed: boolean; remaining: number }> {
    const now = Date.now();
    const windowKey = Math.floor(now / WINDOW);
    const key = ["rate_limit", ip, windowKey];

    const result = await kv.get<number>(key);
    let count = result.value || 0;

    if (count >= LIMIT) {
        return { allowed: false, remaining: 0 };
    }

    count++;
    await kv.set(key, count, { expireIn: WINDOW });

    return { allowed: true, remaining: LIMIT - count };
}
