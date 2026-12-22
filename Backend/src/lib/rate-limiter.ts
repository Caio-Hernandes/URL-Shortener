import { createHash } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { AppError } from './app-error.js';
import { redisOrNull } from './redis.js';
import type { Redis } from './redis.js';

type Options = { name: string; limit: number; windowMs?: number };
type Result = { allowed: boolean; remaining: number; retryAfterMs: number };

// Guarda o horário de cada requisição aceita e conta só as que ainda estão dentro da janela.
// O script roda de forma atômica e usa o relógio do Redis, o mesmo para todas as instâncias.
const SLIDING_WINDOW_SCRIPT = `
  local limit, window = tonumber(ARGV[1]), tonumber(ARGV[2])
  local time = redis.call('TIME')
  local now = time[1] * 1000 + math.floor(time[2] / 1000)

  redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
  local count = redis.call('ZCARD', KEYS[1])

  if count >= limit then
    local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')[2]
    return { 0, 0, oldest + window - now }
  end

  redis.call('ZADD', KEYS[1], now, time[1] .. '.' .. time[2] .. ':' .. count)
  redis.call('PEXPIRE', KEYS[1], window)
  return { 1, limit - count - 1, 0 }
`;

/** Limita requisições por IP em uma janela deslizante, somando todas as instâncias. */
export function createRateLimiter(redis: Redis, { name, limit, windowMs = 60_000 }: Options) {
  const local = createLocalLimiter(limit, windowMs);

  async function check(key: string): Promise<Result> {
    const reply = await redisOrNull(
      redis.eval(SLIDING_WINDOW_SCRIPT, {
        keys: [`ratelimit:${name}:${key}`],
        arguments: [String(limit), String(windowMs)],
      }) as Promise<[number, number, number]>,
    );

    // Redis fora do ar: o limite continua valendo, mas por instância.
    if (!reply) return local.check(key);

    const [allowed, remaining, retryAfterMs] = reply;
    // Mantém a contagem local em dia: se o Redis cair agora, ninguém recomeça do zero.
    if (allowed) local.record(key);
    return { allowed: allowed === 1, remaining, retryAfterMs };
  }

  return async (req: Request, res: Response, next: NextFunction) => {
    // Só o hash do IP é guardado, e expira junto com a janela.
    const key = createHash('sha256').update(req.ip ?? '').digest('base64url');
    const { allowed, remaining, retryAfterMs } = await check(key);

    res.set('RateLimit-Limit', String(limit));
    res.set('RateLimit-Remaining', String(remaining));

    if (!allowed) {
      res.set('Retry-After', String(Math.max(1, Math.ceil(retryAfterMs / 1000))));
      throw new AppError(429, 'Muitas requisições. Aguarde um pouco e tente novamente.');
    }
    next();
  };
}

/** A mesma janela deslizante, na memória deste processo. */
function createLocalLimiter(limit: number, windowMs: number) {
  const accepted = new Map<string, number[]>();
  let lastCleanup = performance.now();

  function recent(key: string, now: number): number[] {
    return (accepted.get(key) ?? []).filter((time) => time > now - windowMs);
  }

  function record(key: string) {
    const now = performance.now();

    // Uma vez por janela, esquece os IPs que pararam de enviar, para o Map não crescer sem fim.
    if (now - lastCleanup > windowMs) {
      lastCleanup = now;
      for (const [other, times] of accepted) {
        if (times.at(-1)! <= now - windowMs) accepted.delete(other);
      }
    }

    accepted.set(key, [...recent(key, now), now]);
  }

  function check(key: string): Result {
    const now = performance.now();
    const times = recent(key, now);
    if (times.length >= limit) {
      return { allowed: false, remaining: 0, retryAfterMs: times[0]! + windowMs - now };
    }
    record(key);
    return { allowed: true, remaining: limit - times.length - 1, retryAfterMs: 0 };
  }

  return { check, record };
}
