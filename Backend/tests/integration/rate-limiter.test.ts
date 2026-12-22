import { setTimeout as sleep } from 'node:timers/promises';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../src/error-handler.js';
import { createRateLimiter } from '../../src/lib/rate-limiter.js';
import { createRedis } from '../../src/lib/redis.js';
import type { Redis } from '../../src/lib/redis.js';
import { startRedis } from '../helpers/services.js';

let server: Awaited<ReturnType<typeof startRedis>>;
let online: Redis;
let offline: Redis;

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  server = await startRedis();
  online = createRedis(server.url);
  offline = createRedis('redis://127.0.0.1:1');
  await vi.waitUntil(() => online.isReady);
}, 60_000);

afterAll(async () => {
  for (const redis of [online, offline]) if (redis?.isOpen) redis.destroy();
  await server?.stop();
  vi.restoreAllMocks();
});

beforeEach(async () => {
  await online.flushDb();
});

function createClient(redis: Redis, limit: number, windowMs: number) {
  const app = express();
  app.use(createRateLimiter(redis, { name: 'teste', limit, windowMs }));
  app.get('/', (_req, res) => void res.sendStatus(200));
  app.use(errorHandler);

  return async (times: number) => {
    const results = await Promise.all(Array.from({ length: times }, () => request(app).get('/')));
    return {
      accepted: results.filter((res) => res.status === 200).length,
      refused: results.filter((res) => res.status === 429),
    };
  };
}

describe.each([
  ['com Redis', () => online],
  ['sem Redis, na memória', () => offline],
])('janela deslizante %s', (_name, getRedis) => {
  it('não libera o dobro na virada da janela', async () => {
    const send = createClient(getRedis(), 4, 2000);

    expect((await send(2)).accepted).toBe(2); // t = 0
    await sleep(1200);
    expect((await send(2)).accepted).toBe(2); // t = 1,2 s

    // t = 2,2 s: só os dois primeiros saíram da janela, então só cabem mais dois.
    await sleep(1000);
    const { accepted, refused } = await send(6);
    expect(accepted).toBe(2);
    expect(refused).toHaveLength(4);
    expect(refused[0]!.headers['retry-after']).toBe('1');
  });
});

it('se o Redis cair no meio, a contagem não recomeça do zero', async () => {
  const redis = createRedis(server.url);
  await vi.waitUntil(() => redis.isReady);
  const send = createClient(redis, 5, 60_000);

  expect((await send(3)).accepted).toBe(3);
  redis.destroy();
  expect((await send(5)).accepted).toBe(2);
});
