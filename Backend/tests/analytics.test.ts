import type { ChannelWrapper } from 'amqp-connection-manager';
import type { ConfirmChannel } from 'amqplib';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createPrisma } from '../src/lib/database.js';
import { createRabbit } from '../src/lib/rabbitmq.js';
import type { Rabbit } from '../src/lib/rabbitmq.js';
import { createAccessConsumer } from '../src/modules/analytics/access-consumer.js';
import {
  ACCESS_QUEUE,
  FAILED_ACCESS_QUEUE,
  assertAccessQueues,
  createAccessEvent,
  parseAccessEvents,
} from '../src/modules/analytics/access-event.js';
import type { AccessEvent } from '../src/modules/analytics/access-event.js';
import { createAccessPublisher } from '../src/modules/analytics/access-publisher.js';
import { createAccessRepository } from '../src/modules/analytics/access-repository.js';
import { startDatabase, startRabbit } from './helpers/services.js';

let database: Awaited<ReturnType<typeof startDatabase>>;
let rabbitServer: Awaited<ReturnType<typeof startRabbit>>;
let prisma: PrismaClient;
let rabbit: Rabbit;
let channel: ChannelWrapper;
let repository: ReturnType<typeof createAccessRepository>;
let consumers: ReturnType<typeof createAccessConsumer>[] = [];

beforeAll(async () => {
  [database, rabbitServer] = await Promise.all([startDatabase(), startRabbit()]);
  prisma = createPrisma(database.url);
  repository = createAccessRepository(prisma);
  rabbit = createRabbit(rabbitServer.url);
  channel = rabbit.createChannel({ json: true, setup: assertAccessQueues });
  await channel.waitForConnect();
}, 90_000);

afterAll(async () => {
  await rabbit?.close();
  await prisma?.$disconnect();
  await Promise.all([database?.stop(), rabbitServer?.stop()]);
});

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await prisma.$executeRaw`TRUNCATE access_events, access_daily, access_sources_daily`;
  await channel.addSetup(async (ch: ConfirmChannel) => {
    await ch.purgeQueue(ACCESS_QUEUE);
    await ch.purgeQueue(FAILED_ACCESS_QUEUE);
  });
});

afterEach(async () => {
  await Promise.all(consumers.map((consumer) => consumer.stop()));
  consumers = [];
  vi.restoreAllMocks();
});

async function startConsumer(...args: [Parameters<typeof createAccessConsumer>[1]?, object?]) {
  const consumer = createAccessConsumer(rabbit, args[0] ?? repository, { retryMs: 50, ...args[1] });
  consumers.push(consumer);
  await consumer.ready();
  return consumer;
}

const newEvent = (over: Partial<AccessEvent> = {}): AccessEvent => ({
  ...createAccessEvent({ code: 'abc', referer: undefined, userAgent: undefined }),
  ...over,
});
const send = (...events: unknown[]) => channel.sendToQueue(ACCESS_QUEUE, events);
const total = async (code = 'abc') =>
  (await prisma.accessDaily.aggregate({ where: { code }, _sum: { count: true } }))._sum.count ?? 0;
const waitForTotal = (expected: number, code?: string) =>
  vi.waitFor(async () => expect(await total(code)).toBe(expected), { timeout: 10_000, interval: 50 });

describe('evento', () => {
  it('não carrega o endereço completo de origem nem o user-agent', () => {
    const event = createAccessEvent({
      code: 'abc',
      referer: 'https://site.com/perfil?email=a@b.com',
      userAgent: 'Mozilla/5.0 (iPhone) Mobile',
    });
    expect(event).toMatchObject({ refererHost: 'site.com', device: 'mobile' });
    expect(JSON.stringify(event)).not.toMatch(/email|Mozilla/);
  });

  it.each([
    ['Mozilla/5.0 (Windows NT 10.0)', 'desktop'],
    ['Googlebot/2.1', 'bot'],
    ['WhatsApp/2.23.20.0 A', 'bot'],
    ['TelegramBot (like TwitterBot)', 'bot'],
    [undefined, 'unknown'],
  ])('classifica %s como %s', (userAgent, device) => {
    expect(createAccessEvent({ code: 'a', referer: 'lixo', userAgent })).toMatchObject({
      device,
      refererHost: null,
    });
  });

  it.each([
    '{',
    'null',
    '[]',
    '[null]',
    JSON.stringify(newEvent()),
    JSON.stringify([newEvent(), { ...newEvent(), id: 'x' }]),
  ])('recusa %s', (text) => {
    expect(parseAccessEvents(Buffer.from(text))).toBeNull();
  });
});

describe('gravação', () => {
  it('separa os dias pelo horário de Brasília', async () => {
    await repository.saveBatch([
      newEvent({ accessedAt: '2026-01-02T02:59:00Z' }), // 23:59 do dia 1º
      newEvent({ accessedAt: '2026-01-02T03:00:00Z' }), // 00:00 do dia 2
    ]);
    const days = await prisma.accessDaily.findMany({ orderBy: { date: 'asc' } });
    expect(days.map(({ date, count }) => [date.toISOString().slice(0, 10), count])).toEqual([
      ['2026-01-01', 1],
      ['2026-01-02', 1],
    ]);
  });

  it('guarda os acessos de robôs, mas não os soma', async () => {
    await repository.saveBatch([
      newEvent({ device: 'bot' }),
      newEvent({ device: 'mobile' }),
      newEvent({ code: 'soRobo', device: 'bot' }),
    ]);
    expect(await prisma.accessEvent.count()).toBe(3);
    expect(await total()).toBe(1);
    expect(await prisma.accessDaily.count({ where: { code: 'soRobo' } })).toBe(0);
    expect(await prisma.accessSourcesDaily.findMany()).toMatchObject([
      { device: 'mobile', refererHost: '', count: 1 },
    ]);
  });

  it('lotes simultâneos com os mesmos links e eventos somam certo', async () => {
    const events = Array.from({ length: 200 }, (_, i) => newEvent({ code: `c${i % 10}` }));
    await Promise.all([
      repository.saveBatch(events),
      repository.saveBatch([...events].reverse()),
      repository.saveBatch(events.slice(50, 150)),
    ]);
    expect(await prisma.accessEvent.count()).toBe(200);
    expect(await total('c0')).toBe(20);
    const { _sum } = await prisma.accessSourcesDaily.aggregate({ _sum: { count: true } });
    expect(_sum.count).toBe(200);
  });
});

describe('fila', () => {
  it('leva os acessos do servidor ao banco, com dois workers', async () => {
    await Promise.all([startConsumer(), startConsumer()]);
    const publisher = createAccessPublisher(rabbit);
    for (let i = 0; i < 1200; i++) {
      publisher.recordAccess({ code: 'abc', referer: undefined, userAgent: undefined });
    }
    await publisher.stop();
    await waitForTotal(1200);
  });

  it('conta uma vez só um evento entregue várias vezes', async () => {
    await startConsumer();
    const event = newEvent();
    await Promise.all([send(event), send(event), send(newEvent())]);
    await waitForTotal(2);
    await send(event); // em outro lote
    await send(newEvent({ code: 'fim' }));
    await waitForTotal(1, 'fim');
    expect(await total()).toBe(2);
  });

  it('separa mensagens malformadas sem travar as outras', async () => {
    await startConsumer();
    await send({ lixo: true });
    await send(newEvent());
    await waitForTotal(1);

    let failed = 0;
    await channel.addSetup(async (ch: ConfirmChannel) => {
      await vi.waitFor(async () => {
        failed = (await ch.checkQueue(FAILED_ACCESS_QUEUE)).messageCount;
        expect(failed).toBe(1);
      }, 5000);
    });
    expect(failed).toBe(1);
  });

  it('com o banco fora, espera e grava quando ele volta', async () => {
    let failures = 3;
    await startConsumer({
      async saveBatch(events) {
        if (failures-- > 0) throw Object.assign(new Error('fora'), { code: 'ECONNREFUSED' });
        await repository.saveBatch(events);
      },
    });
    await send(newEvent());
    await waitForTotal(1);
  });

  it('ao parar, grava o lote que ainda estava se formando', async () => {
    const consumer = await startConsumer(repository, { batchMs: 60_000 });
    await send(newEvent());
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await total()).toBe(0);

    consumers = [];
    await consumer.stop();
    expect(await total()).toBe(1);
  });

  it('com o RabbitMQ fora, registrar um acesso não lança erro', async () => {
    const offline = createRabbit('amqp://127.0.0.1:1');
    const publisher = createAccessPublisher(offline);
    const access = { code: 'abc', referer: undefined, userAgent: undefined };
    expect(() => publisher.recordAccess(access)).not.toThrow();
    await publisher.stop();
    await offline.close();
  });
});
