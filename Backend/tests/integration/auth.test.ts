import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { createPrisma } from '../../src/lib/database.js';
import { createRedis } from '../../src/lib/redis.js';
import type { Redis } from '../../src/lib/redis.js';

// Nada aqui chega ao banco, e sem Redis o limite de tentativas conta na memória.
const key = 'chave-de-teste';
const prisma = createPrisma('postgres://x:x@127.0.0.1:1/x');
let redis: Redis;
let app: ReturnType<typeof createApp>;

const build = (baseUrl: string, trustedProxies?: number) =>
  createApp({
    prisma,
    redis,
    baseUrl,
    trustedProxies,
    adminApiKey: key,
    createLimit: 1,
    recordAccess: () => {},
  });
const login = (body: object, target = app) => request(target).post('/api/admin/session').send(body);
const check = (cookie: string) => request(app).get('/api/admin/session').set('Cookie', cookie);
const cookieOf = (res: request.Response) => res.headers['set-cookie']![0]!;

beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  redis = createRedis('redis://127.0.0.1:1');
});
beforeEach(() => void (app = build('http://curto.test')));
afterAll(async () => {
  if (redis.isOpen) redis.destroy();
  await prisma.$disconnect();
  vi.restoreAllMocks();
});

it('troca a chave por um cookie que dá acesso e não contém a chave', async () => {
  const res = await login({ key });
  expect(res.status).toBe(204);
  const cookie = cookieOf(res);
  expect(cookie).toMatch(/HttpOnly/);
  expect(cookie).toMatch(/SameSite=Strict/);
  expect(cookie).toMatch(/Path=\/api/);
  expect(cookie).not.toMatch(/Secure/);
  expect(cookie).not.toContain(key);
  expect((await check(`outro=1; ${cookie.split(';')[0]}`)).status).toBe(204);
});

it('em HTTPS, o cookie é Secure', async () => {
  expect(cookieOf(await login({ key }, build('https://curto.test')))).toMatch(/Secure/);
});

it.each([{}, { key: '' }, { key: 'errada' }, { key: [key] }])('recusa o login com %j', async (body) => {
  const res = await login(body);
  expect(res.status).toBe(401);
  expect(res.headers['set-cookie']).toBeUndefined();
});

it('limita as tentativas de login', async () => {
  for (let i = 0; i < 5; i++) expect((await login({ key: 'errada' })).status).toBe(401);
  expect((await login({ key })).status).toBe(429);
});

describe('limite por IP', () => {
  /** Faz 6 tentativas, uma a mais que o limite, e devolve o último status. */
  async function lastStatus(target: typeof app, forwardedFor: (i: number) => string) {
    let status = 0;
    for (let i = 0; i < 6; i++) {
      const res = await login({ key: 'errada' }, target).set('X-Forwarded-For', forwardedFor(i));
      status = res.status;
    }
    return status;
  }

  it('atrás de um proxy, cada visitante tem o próprio limite', async () => {
    expect(await lastStatus(build('http://curto.test', 1), (i) => `203.0.113.${i}`)).toBe(401);
  });

  it('atrás de um proxy, só vale o IP que ele acrescentou, no fim da lista', async () => {
    const forged = (i: number) => `198.51.100.${i}, 203.0.113.1`;
    expect(await lastStatus(build('http://curto.test', 1), forged)).toBe(429);
  });

  it('sem proxy, o cabeçalho é ignorado', async () => {
    expect(await lastStatus(build('http://curto.test'), (i) => `203.0.113.${i}`)).toBe(429);
  });
});

it('sair apaga o cookie', async () => {
  const res = await request(app).delete('/api/admin/session');
  expect(res.status).toBe(204);
  expect(cookieOf(res)).toMatch(/admin_session=;.*Expires=Thu, 01 Jan 1970/);
});
