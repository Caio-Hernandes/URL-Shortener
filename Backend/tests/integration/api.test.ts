import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createPrisma } from '../../src/lib/database.js';
import { createRedis } from '../../src/lib/redis.js';
import type { Redis } from '../../src/lib/redis.js';
import { startDatabase, startRedis } from '../helpers/services.js';

const baseUrl = 'http://curto.test';
const recordAccess = vi.fn();
let database: Awaited<ReturnType<typeof startDatabase>>;
let redisServer: Awaited<ReturnType<typeof startRedis>>;
let prisma: PrismaClient;
let redis: Redis;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  [database, redisServer] = await Promise.all([startDatabase(), startRedis()]);
  prisma = createPrisma(database.url);
  redis = createRedis(redisServer.url);
  await vi.waitUntil(() => redis.isReady);
  app = createApp({ prisma, redis, baseUrl, createLimit: 10_000, recordAccess, adminApiKey: 'x' });
}, 60_000);

afterAll(async () => {
  redis?.destroy();
  await prisma?.$disconnect();
  await Promise.all([database?.stop(), redisServer?.stop()]);
});

beforeEach(async () => {
  recordAccess.mockClear();
  await prisma.$executeRaw`TRUNCATE urls`;
});

const shorten = (url: unknown) => request(app).post('/api/urls').send({ url });

describe('POST /api/urls', () => {
  it('cria um link que redireciona com 302', async () => {
    const created = await shorten('https://example.com/a?b=1');
    expect(created.status).toBe(201);
    expect(created.body).toEqual({
      code: expect.any(String),
      shortUrl: `${baseUrl}/${created.body.code}`,
    });

    const res = await request(app).get(`/${created.body.code}`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('https://example.com/a?b=1');
  });

  it('devolve o mesmo código, com 200, para URLs equivalentes', async () => {
    const first = await shorten('https://example.com/a');
    const second = await shorten('HTTPS://EXAMPLE.com:443/a?');
    expect(second.status).toBe(200);
    expect(second.body).toEqual(first.body);

    expect(await prisma.url.count()).toBe(1);
  });

  it('não gasta números da sequence com URLs repetidas', async () => {
    const lastNumber = () => prisma.$queryRaw`SELECT last_value FROM url_number_seq`;
    await shorten('https://example.com/a');
    const before = await lastNumber();
    await shorten('https://example.com/a');
    expect(await lastNumber()).toEqual(before);
  });

  it('requisições simultâneas com a mesma URL criam um único link', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => shorten('https://example.com/corrida')),
    );
    expect(results.filter((res) => res.status === 201)).toHaveLength(1);
    expect(results.filter((res) => res.status === 200)).toHaveLength(19);
    expect(new Set(results.map((res) => res.body.code)).size).toBe(1);
    expect(await prisma.url.count()).toBe(1);
  });

  it('aceita uma URL no limite de tamanho', async () => {
    // Conteúdo aleatório: o PostgreSQL não consegue comprimir para caber no índice.
    const prefix = 'https://example.com/';
    const url = prefix + randomBytes(2048).toString('hex').slice(0, 2048 - prefix.length);
    expect((await shorten(url)).status).toBe(201);
    expect((await shorten(url)).status).toBe(200);
  });

  it.each([undefined, 'ftp://x', 'texto', `${baseUrl}/abc`])('responde 400 para %j', async (url) => {
    const res = await shorten(url);
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual(expect.any(String));
  });

  it('responde 400 em JSON para corpo malformado', async () => {
    const res = await request(app).post('/api/urls').type('json').send('{url');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Requisição inválida.' });
  });
});

describe('GET /:code', () => {
  it.each(['zzz', 'favicon.ico', 'health', '%00', 'a'.repeat(200)])('responde 404 para /%s', async (code) => {
    expect((await request(app).get(`/${code}`)).status).toBe(404);
  });

  it('continua funcionando depois de recriar a aplicação', async () => {
    const { body } = await shorten('https://example.com/persistente');
    const restarted = createApp({ prisma, redis, baseUrl, createLimit: 10_000, recordAccess, adminApiKey: 'x' });
    const res = await request(restarted).get(`/${body.code}`);
    expect(res.headers.location).toBe('https://example.com/persistente');
  });
});

describe('registro de acessos', () => {
  it('registra cada abertura, inclusive as que vêm do cache', async () => {
    const { body } = await shorten('https://example.com/acesso');
    for (let i = 0; i < 2; i++) {
      await request(app).get(`/${body.code}`).set('Referer', 'https://a.com/b').set('User-Agent', 'x');
    }
    expect(recordAccess).toHaveBeenCalledTimes(2);
    expect(recordAccess).toHaveBeenLastCalledWith({
      code: body.code,
      referer: 'https://a.com/b',
      userAgent: 'x',
    });
  });

  it('não registra 404 nem HEAD', async () => {
    const { body } = await shorten('https://example.com/acesso');
    await request(app).get('/naoexiste');
    await request(app).head(`/${body.code}`);
    expect(recordAccess).not.toHaveBeenCalled();
  });
});

describe('cache', () => {
  it('a segunda abertura não depende do banco', async () => {
    const { body } = await shorten('https://example.com/cache');
    await request(app).get(`/${body.code}`);
    await vi.waitUntil(() => redis.exists(`url:${body.code}`));

    await prisma.url.delete({ where: { code: body.code } });
    const res = await request(app).get(`/${body.code}`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('https://example.com/cache');

    const ttl = await redis.ttl(`url:${body.code}`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(3600);
  });

  it('não guarda códigos inexistentes', async () => {
    await request(app).get('/naoexiste');
    expect(await redis.exists('url:naoexiste')).toBe(0);
  });
});

describe('banco', () => {
  const link = { code: 'abc', originalUrl: 'https://example.com/' };

  it.each([
    { ...link, code: 'outro' },
    { ...link, originalUrl: 'https://example.com/outra' },
  ])('recusa código ou URL repetidos (%#)', async (data) => {
    await prisma.url.create({ data: link });
    await expect(prisma.url.create({ data })).rejects.toMatchObject({ code: 'P2002' });
  });

  it.each([
    { ...link, code: 'a.b' },
    { ...link, originalUrl: 'ftp://x' },
  ])('os CHECKs recusam dados inválidos (%#)', async (data) => {
    await expect(prisma.url.create({ data })).rejects.toThrow(/check/i);
  });
});
