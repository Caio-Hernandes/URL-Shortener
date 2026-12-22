import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { freePort, startProcess } from '../helpers/processes.js';
import type { AppProcess } from '../helpers/processes.js';
import { startDatabase, startRabbit, startRedis } from '../helpers/services.js';

// O sistema inteiro, como em produção: servidor e worker compilados, cada um no seu processo,
// com PostgreSQL, Redis e RabbitMQ de verdade. Tudo é feito por HTTP, como um usuário faria.
const BROWSER = 'Mozilla/5.0 (Windows NT 10.0) Chrome/140.0';
const adminApiKey = 'chave-de-teste-com-mais-de-32-caracteres';

let services: { stop: () => Promise<unknown> }[] = [];
let env: Record<string, string>;
let baseUrl: string;
let server: AppProcess;
let worker: AppProcess;

const startServer = () => startProcess('dist/server.js', env, 'Servidor rodando');
const startWorker = () => startProcess('dist/worker.js', env, 'consumindo a fila');

beforeAll(async () => {
  const [database, redis, rabbit, port] = await Promise.all([
    startDatabase(),
    startRedis(),
    startRabbit(),
    freePort(),
  ]);
  services = [database, redis, rabbit];
  baseUrl = `http://127.0.0.1:${port}`;
  env = {
    PORT: String(port),
    BASE_URL: baseUrl,
    DATABASE_URL: database.url,
    REDIS_URL: redis.url,
    RABBITMQ_URL: rabbit.url,
    ADMIN_API_KEY: adminApiKey,
  };
  [server, worker] = await Promise.all([startServer(), startWorker()]);
}, 120_000);

afterAll(async () => {
  await Promise.all([server?.stop('SIGKILL'), worker?.stop('SIGKILL')]);
  await Promise.all(services.map((service) => service.stop()));
}, 30_000);

const post = (path: string, body: object) =>
  fetch(baseUrl + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

async function shorten(url: string): Promise<{ code: string; shortUrl: string }> {
  const res = await post('/api/urls', { url });
  expect(res.status).toBe(201);
  return res.json() as Promise<{ code: string; shortUrl: string }>;
}

async function open(shortUrl: string, userAgent = BROWSER) {
  const res = await fetch(shortUrl, { redirect: 'manual', headers: { 'User-Agent': userAgent } });
  expect(res.status).toBe(302);
  return res.headers.get('location');
}

async function login() {
  const res = await post('/api/admin/session', { key: adminApiKey });
  expect(res.status).toBe(204);
  return res.headers.get('set-cookie')!.split(';')[0]!;
}

/** O worker grava depois da resposta, então o total demora um instante para aparecer. */
const waitForAccesses = (code: string, cookie: string, expected: number) =>
  vi.waitFor(
    async () => {
      const res = await fetch(`${baseUrl}/api/urls/${code}/stats`, { headers: { cookie } });
      expect(await res.json()).toMatchObject({ code, totalAccesses: expected });
    },
    { timeout: 15_000, interval: 100 },
  );

it('encurta, redireciona e mostra os acessos ao admin', async () => {
  const { code, shortUrl } = await shorten('https://example.com/caminho-completo');
  expect(await open(shortUrl, 'WhatsApp/2.23')).toBe('https://example.com/caminho-completo');
  await open(shortUrl);
  await open(shortUrl);

  const stats = await fetch(`${baseUrl}/api/urls/${code}/stats`);
  expect(stats.status).toBe(401); // sem login

  await waitForAccesses(code, await login(), 2); // a prévia do WhatsApp não conta
}, 30_000);

it('com o worker parado, os links abrem e os acessos são contados depois', async () => {
  const { code, shortUrl } = await shorten('https://example.com/worker-parado');
  const cookie = await login();

  await worker.stop('SIGKILL'); // queda, sem chance de encerrar direito
  for (let i = 0; i < 5; i++) await open(shortUrl);
  await waitForAccesses(code, cookie, 0);

  worker = await startWorker();
  await waitForAccesses(code, cookie, 5);
}, 60_000);

// O Windows não tem SIGTERM: lá o processo é morto na hora. No CI (Linux) este teste roda.
it.skipIf(process.platform === 'win32')('ao encerrar, não perde acessos em andamento', async () => {
  const { code, shortUrl } = await shorten('https://example.com/encerramento');
  await open(shortUrl);
  // O acesso ainda está na memória do servidor, esperando o grupo ser enviado.
  expect(await server.stop('SIGTERM')).toBe(0);
  expect(await worker.stop('SIGTERM')).toBe(0);

  [server, worker] = await Promise.all([startServer(), startWorker()]);
  await waitForAccesses(code, await login(), 1);
}, 60_000);
