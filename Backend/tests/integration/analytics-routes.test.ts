import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createPrisma } from '../../src/lib/database.js';
import { createRedis } from '../../src/lib/redis.js';
import type { Redis } from '../../src/lib/redis.js';
import { startDatabase } from '../helpers/services.js';

const adminApiKey = 'chave-de-teste';
let database: Awaited<ReturnType<typeof startDatabase>>;
let prisma: PrismaClient;
let redis: Redis;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  database = await startDatabase();
  prisma = createPrisma(database.url);
  redis = createRedis('redis://127.0.0.1:1'); // estas rotas não usam o Redis
  app = createApp({
    prisma, redis, adminApiKey,
    baseUrl: 'http://curto.test', createLimit: 1, recordAccess: () => {},
  });
}, 60_000);

afterAll(async () => {
  if (redis?.isOpen) redis.destroy();
  await prisma?.$disconnect();
  await database?.stop();
});

/** Meio-dia de "n" dias atrás, no horário de Brasília. */
const daysAgo = (days: number) => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format();
  return new Date(Date.parse(`${today}T12:00:00-03:00`) - days * 86_400_000);
};
const dateOf = (days: number) => daysAgo(days).toISOString().slice(0, 10);

beforeEach(async () => {
  await prisma.$executeRaw`TRUNCATE urls, access_daily, access_sources_daily`;
  await prisma.url.createMany({
    data: [
      { code: 'a', originalUrl: 'https://um.com/1', createdAt: daysAgo(0) },
      { code: 'b', originalUrl: 'https://um.com:8080/2?x=http://z.com', createdAt: daysAgo(6) },
      { code: 'c', originalUrl: 'https://user:p@dois.com/3', createdAt: daysAgo(3) },
      { code: 'velho', originalUrl: 'https://tres.com/', createdAt: daysAgo(7) },
    ],
  });
  await prisma.accessDaily.createMany({
    data: [
      { code: 'a', date: new Date(dateOf(0)), count: 5 },
      { code: 'b', date: new Date(dateOf(6)), count: 2 },
      { code: 'velho', date: new Date(dateOf(1)), count: 10 },
      { code: 'velho', date: new Date(dateOf(7)), count: 100 },
    ],
  });
});

const get = (path: string) => request(app).get(path).set('Authorization', `Bearer ${adminApiKey}`);

describe('proteção', () => {
  const paths = ['overview', 'top-urls', 'top-domains', 'timeseries', 'devices', 'referrers', 'inexistente']
    .map((name) => `/api/analytics/${name}`)
    .concat('/api/urls', '/api/urls/a/stats');

  it.each(paths)('%s exige a chave', async (path) => {
    expect((await request(app).get(path)).status).toBe(401);
    const wrong = await request(app).get(path).set('Authorization', 'Bearer errada');
    expect(wrong.status).toBe(401);
  });

  it('não deixa a resposta ser guardada em cache', async () => {
    expect((await get('/api/analytics/overview')).headers['cache-control']).toBe('no-store');
  });
});

it('overview: totais do período e taxa de conversão', async () => {
  const { body } = await get('/api/analytics/overview?period=7d');
  // 3 links criados em 7 dias, 2 deles abertos; o link antigo entra só nos acessos.
  expect(body).toEqual({
    period: '7d', links: 3, accesses: 17, conversionRate: 2 / 3,
    previous: { links: 1, accesses: 100 }, // o que aconteceu há 7 dias
  });
});

it('overview: sem links, a taxa é nula', async () => {
  await prisma.$executeRaw`TRUNCATE urls, access_daily`;
  const { body } = await get('/api/analytics/overview');
  expect(body).toEqual({
    period: '30d', links: 0, accesses: 0, conversionRate: null,
    previous: { links: 0, accesses: 0 },
  });
});

it('top-urls: mais acessados do período, com limite', async () => {
  const { body } = await get('/api/analytics/top-urls?period=7d&limit=2');
  expect(body.items).toEqual([
    { code: 'velho', originalUrl: 'https://tres.com/', accesses: 10, shortUrl: 'http://curto.test/velho' },
    { code: 'a', originalUrl: 'https://um.com/1', accesses: 5, shortUrl: 'http://curto.test/a' },
  ]);
});

it('top-domains: ignora porta, credenciais e parâmetros', async () => {
  const { body } = await get('/api/analytics/top-domains?period=7d');
  expect(body.items).toEqual([
    { domain: 'um.com', links: 2 },
    { domain: 'dois.com', links: 1 },
  ]);
});

it('devices e referrers: somam só o período', async () => {
  const row = (days: number, device: string, refererHost: string, count: number) => ({
    date: new Date(dateOf(days)), device, refererHost, count,
  });
  await prisma.accessSourcesDaily.createMany({
    data: [
      row(0, 'mobile', 'site.com', 4), row(1, 'mobile', '', 3),
      row(6, 'desktop', 'site.com', 2), row(7, 'desktop', 'site.com', 50),
    ],
  });
  expect((await get('/api/analytics/devices?period=7d')).body.items).toEqual([
    { device: 'mobile', accesses: 7 }, { device: 'desktop', accesses: 2 },
  ]);
  expect((await get('/api/analytics/referrers?period=7d')).body.items).toEqual([
    { domain: 'site.com', accesses: 6 }, { domain: null, accesses: 3 },
  ]);
});

it('timeseries: inclui os dias sem movimento', async () => {
  const { body } = await get('/api/analytics/timeseries?period=7d');
  expect(body.items).toEqual([
    { date: dateOf(6), links: 1, accesses: 2 },
    { date: dateOf(5), links: 0, accesses: 0 },
    { date: dateOf(4), links: 0, accesses: 0 },
    { date: dateOf(3), links: 1, accesses: 0 },
    { date: dateOf(2), links: 0, accesses: 0 },
    { date: dateOf(1), links: 0, accesses: 10 },
    { date: dateOf(0), links: 1, accesses: 5 },
  ]);
});

it.each(['week', 'month'])('timeseries: agrupar por %s mantém os totais', async (interval) => {
  const { body } = await get(`/api/analytics/timeseries?period=30d&interval=${interval}`);
  const sum = (key: string) =>
    body.items.reduce((total: number, item: Record<string, number>) => total + item[key]!, 0);
  expect([sum('links'), sum('accesses')]).toEqual([4, 117]);
});

it('lista de links: do mais novo ao mais antigo, em páginas, com os nunca abertos', async () => {
  // Mesmo instante de criação que "c": a ordem precisa continuar estável entre páginas.
  await prisma.url.create({
    data: { code: 'd', originalUrl: 'https://quatro.com/', createdAt: daysAgo(3) },
  });

  const first = (await get('/api/urls?limit=2')).body;
  const second = (await get(`/api/urls?limit=2&cursor=${first.nextCursor}`)).body;
  const third = (await get(`/api/urls?limit=2&cursor=${second.nextCursor}`)).body;

  const all = [first, second, third].flatMap(({ items }) => items);
  expect(all.map(({ code, accesses }) => [code, accesses])).toEqual([
    ['a', 5], ['d', 0], ['c', 0], ['b', 2], ['velho', 110],
  ]);
  expect(third.nextCursor).toBeNull();
  expect(first.items[0]).toEqual({
    code: 'a', originalUrl: 'https://um.com/1', shortUrl: 'http://curto.test/a',
    createdAt: daysAgo(0).toISOString(), accesses: 5,
  });
  expect((await get('/api/urls?cursor=a.b')).status).toBe(400);
});

it('stats: total de sempre e detalhe do período', async () => {
  const { body } = await get('/api/urls/velho/stats?period=7d');
  expect(body).toMatchObject({
    code: 'velho', originalUrl: 'https://tres.com/', shortUrl: 'http://curto.test/velho',
    totalAccesses: 110, period: '7d',
  });
  expect(body.daily).toHaveLength(7);
  expect(body.daily[5]).toEqual({ date: dateOf(1), accesses: 10 });
  expect((await get('/api/urls/naoexiste/stats')).status).toBe(404);
});

it.each([
  'overview?period=5d', 'overview?period=365d', 'overview?period=toString', 'overview?period=7d&period=30d',
  'timeseries?interval=hour', 'top-urls?limit=0', 'top-urls?limit=101', 'top-domains?limit=abc',
])('responde 400 para %s', async (path) => {
  expect((await get(`/api/analytics/${path}`)).status).toBe(400);
});
