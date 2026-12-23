import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createPrisma } from '../../src/lib/database.js';
import { createRedis } from '../../src/lib/redis.js';
import type { Redis } from '../../src/lib/redis.js';
import { encodeNumber } from '../../src/modules/url/shortcode.js';
import { startDatabase } from '../helpers/services.js';

let database: Awaited<ReturnType<typeof startDatabase>>;
let prisma: PrismaClient;
let redis: Redis;
let dir: string;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'frontend-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), 'pagina');
  writeFileSync(join(dir, 'assets', 'app.js'), 'script');

  database = await startDatabase();
  prisma = createPrisma(database.url);
  redis = createRedis('redis://127.0.0.1:1'); // sem Redis, os links vêm do banco
  app = createApp({
    prisma, redis, frontendDir: dir,
    baseUrl: 'http://curto.test', createLimit: 1, recordAccess: () => {}, adminApiKey: 'x',
  });
}, 60_000);

afterAll(async () => {
  if (redis?.isOpen) redis.destroy();
  await prisma?.$disconnect();
  await database?.stop();
  rmSync(dir, { recursive: true, force: true });
});

it.each(['/', '/admin'])('%s entrega a página', async (path) => {
  const res = await request(app).get(path);
  expect([res.status, res.text]).toEqual([200, 'pagina']);
});

it('entrega os arquivos da página com cache longo', async () => {
  const res = await request(app).get('/assets/app.js');
  expect(res.status).toBe(200);
  expect(res.headers['cache-control']).toContain('immutable');
});

it('links com código parecido com o de uma página abrem o destino', async () => {
  expect(encodeNumber(472_179n)).toBe('ADMiN'); // é um código que o sistema gera de verdade
  for (const code of ['ADMiN', 'assets']) {
    const originalUrl = `https://example.com/${code}`;
    await prisma.url.create({ data: { code, originalUrl } });
    const res = await request(app).get(`/${code}`);
    expect([res.status, res.headers.location]).toEqual([302, originalUrl]);
  }
});

it('link inexistente mostra a página no navegador e JSON para os outros clientes', async () => {
  const browser = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';
  const page = await request(app).get('/naoexiste').set('Accept', browser);
  expect([page.status, page.text]).toEqual([404, 'pagina']);

  const json = { error: 'Link não encontrado.' };
  const other = await request(app).get('/naoexiste').set('Accept', '*/*');
  expect([other.status, other.body]).toEqual([404, json]);

  const api = await request(app)
    .get('/api/urls/naoexiste/stats')
    .set({ Accept: browser, Authorization: 'Bearer x' });
  expect([api.status, api.body]).toEqual([404, json]);
});
