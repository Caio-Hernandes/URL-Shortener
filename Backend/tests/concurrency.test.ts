import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createPrisma } from '../src/lib/database.js';
import { startDatabase } from './helpers/database.js';

const baseUrl = 'http://curto.test';
let database: Awaited<ReturnType<typeof startDatabase>>;
let instances: { prisma: PrismaClient; app: ReturnType<typeof createApp> }[];

const createInstance = (url: string) => {
  const prisma = createPrisma(url);
  return { prisma, app: createApp({ prisma, baseUrl }) };
};

beforeAll(async () => {
  database = await startDatabase();
  // Cada instância tem o próprio pool, como dois servidores atrás de um load balancer.
  instances = [createInstance(database.url), createInstance(database.url)];
}, 60_000);

afterAll(async () => {
  await Promise.all((instances ?? []).map(({ prisma }) => prisma.$disconnect()));
  await database?.stop();
});

beforeEach(async () => {
  await instances[0]!.prisma.$executeRaw`TRUNCATE urls`;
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
    const { app, prisma } = createInstance('postgres://x:x@127.0.0.1:1/x');
    expect((await request(app).get('/abc')).status).toBe(503);
    await prisma.$disconnect();
  });
});
