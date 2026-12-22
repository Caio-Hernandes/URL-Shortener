import { loadWorkerConfig } from './config.js';
import { createPrisma } from './lib/database.js';
import { createRabbit } from './lib/rabbitmq.js';
import { createAccessConsumer } from './modules/analytics/access-consumer.js';
import { createAccessRepository } from './modules/analytics/access-repository.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

// Processo separado do servidor: se o analytics atrasar ou cair, os links continuam abrindo.
const { databaseUrl, rabbitUrl } = loadWorkerConfig();
const prisma = createPrisma(databaseUrl);
const rabbit = createRabbit(rabbitUrl);
const consumer = createAccessConsumer(rabbit, createAccessRepository(prisma));

void consumer.ready().then(() => console.log('Worker de analytics consumindo a fila.'));

async function shutdown(signal: string) {
  console.log(`${signal} recebido, gravando o que falta...`);
  // Se passar do tempo, tudo bem sair: o que não foi confirmado volta para a fila.
  setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();

  await consumer.stop();
  await rabbit.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
