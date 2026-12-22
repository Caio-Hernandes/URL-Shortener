import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { createPrisma } from '../../src/lib/database.js';
import { createRedis } from '../../src/lib/redis.js';
import type { Redis } from '../../src/lib/redis.js';
import { startDatabase, startRedis } from '../helpers/services.js';

const baseUrl = 'http://curto.test';
let database: Awaited<ReturnType<typeof startDatabase>>;
let redisServer: Awaited<ReturnType<typeof startRedis>>;
let instances: ReturnType<typeof createInstance>[];

const createInstance = (databaseUrl: string, redisUrl: string, createLimit = 10_000) => {
  const prisma = createPrisma(databaseUrl);
  const redis: Redis = createRedis(redisUrl);
  const app = createApp({ prisma, redis, baseUrl, createLimit, recordAccess: () => {}, adminApiKey: 'x' });
  const close = async () => {
    if (redis.isOpen) redis.destroy();
    await prisma.$disconnect();
  };
  return { prisma, redis, app, close };
};

beforeAll(async () => {
  [database, redisServer] = await Promise.all([startDatabase(), startRedis()]);
  // Cada instância tem o próprio pool, como dois servidores atrás de um load balancer.
  instances = [
    createInstance(database.url, redisServer.url),
    createInstance(database.url, redisServer.url),
  ];
  await vi.waitUntil(() => instances.every(({ redis }) => redis.isReady));
}, 60_000);

afterAll(async () => {
  await Promise.all((instances ?? []).map((instance) => instance.close()));
  await Promise.all([database?.stop(), redisServer?.stop()]);
});

beforeEach(async () => {
  await instances[0]!.prisma.$executeRaw`TRUNCATE urls`;
  await instances[0]!.redis.flushDb();
});

const shorten = (instance: number, url: string) =>
  request(instances[instance]!.app).post('/api/urls').send({ url });

describe('duas instâncias', () => {
  it('a mesma URL vira um único link', async () => {
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) => shorten(i % 2, 'https://example.com/mesma')),
    );
    expect(results.filter((res) => res.status === 201)).toHaveLength(1);
    expect(results.filter((res) => res.status === 200)).toHaveLength(39);
    expect(new Set(results.map((res) => res.body.code)).size).toBe(1);
  });

  it('URLs diferentes nunca recebem o mesmo código', async () => {
    const results = await Promise.all(
      Array.from({ length: 200 }, (_, i) => shorten(i % 2, `https://example.com/${i}`)),
    );
    expect(results.every((res) => res.status === 201)).toBe(true);
    expect(new Set(results.map((res) => res.body.code)).size).toBe(200);
  });
});

describe('rate limit', () => {
  it('soma os envios das duas instâncias e não limita as aberturas', async () => {
    const limited = [1, 2].map(() => createInstance(database.url, redisServer.url, 5));
    await vi.waitUntil(() => limited.every(({ redis }) => redis.isReady));

    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        request(limited[i % 2]!.app).post('/api/urls').send({ url: 'https://example.com/a' }),
      ),
    );
    const accepted = results.filter((res) => res.status < 300);
    const refused = results.filter((res) => res.status === 429);
    expect(accepted).toHaveLength(5);
    expect(refused).toHaveLength(7);
    expect(Number(refused[0]!.headers['retry-after'])).toBeGreaterThan(0);

    const open = await request(limited[0]!.app).get(`/${accepted[0]!.body.code}`);
    expect(open.status).toBe(302);

    const [key] = await limited[0]!.redis.keys('ratelimit:*');
    expect(await limited[0]!.redis.ttl(key!)).toBeGreaterThan(0);
    await Promise.all(limited.map((instance) => instance.close()));
  });
});

describe('Redis indisponível', () => {
  it('continua criando e abrindo links, ainda com limite', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, close } = createInstance(database.url, 'redis://127.0.0.1:1', 2);
    for (const status of [201, 200]) {
      const res = await request(app).post('/api/urls').send({ url: 'https://example.com/a' });
      expect(res.status).toBe(status);
      expect((await request(app).get(`/${res.body.code}`)).status).toBe(302);
    }
    const refused = await request(app).post('/api/urls').send({ url: 'https://example.com/a' });
    expect(refused.status).toBe(429);
    await close();
    vi.restoreAllMocks();
  });
});

describe('banco indisponível', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    return () => vi.restoreAllMocks();
  });

  it('responde 503 se o banco travar, e a nova tentativa funciona', async () => {
    const url = 'https://example.com/travada';
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const ready = new Promise<void>((resolve) => (locked = resolve));

    const lock = instances[1]!.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`LOCK TABLE urls IN ACCESS EXCLUSIVE MODE`;
        locked();
        await released;
      },
      { timeout: 15_000 },
    );
    await ready;

    const blocked = await shorten(0, url);
    release();
    await lock;

    expect(blocked.status).toBe(503);
    expect(blocked.headers['retry-after']).toBe('1');
    expect((await shorten(0, url)).status).toBe(201);
    expect(await instances[0]!.prisma.url.count()).toBe(1);
  }, 15_000);

  it('responde 503 se não conseguir conectar', async () => {
    const { app, close } = createInstance('postgres://x:x@127.0.0.1:1/x', redisServer.url);
    expect((await request(app).get('/abc')).status).toBe(503);
    await close();
  });
});
