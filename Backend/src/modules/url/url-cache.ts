import { redisOrNull } from '../../lib/redis.js';
import type { Redis } from '../../lib/redis.js';

// Um código sempre aponta para a mesma URL, então o TTL não evita dado velho:
// ele só libera a memória dos links que deixaram de ser acessados.
const TTL_SECONDS = 60 * 60;

export function createUrlCache(redis: Redis) {
  const key = (code: string) => `url:${code}`;

  return {
    get(code: string): Promise<string | null> {
      return redisOrNull(redis.get(key(code)));
    },

    async set(code: string, originalUrl: string): Promise<void> {
      await redisOrNull(
        redis.set(key(code), originalUrl, { expiration: { type: 'EX', value: TTL_SECONDS } }),
      );
    },
  };
}

export type UrlCache = ReturnType<typeof createUrlCache>;
