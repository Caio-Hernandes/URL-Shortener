import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createPrisma } from './lib/database.js';
import { createRedis } from './lib/redis.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

const { port, baseUrl, databaseUrl, redisUrl, createLimit } = loadConfig();
const prisma = createPrisma(databaseUrl);
const redis = createRedis(redisUrl);
const app = createApp({ prisma, redis, baseUrl, createLimit });

const server = app.listen(port, (err) => {
  if (err) throw err; // ex.: porta em uso
  console.log(`Servidor rodando em ${baseUrl} (porta ${port})`);
});

// Para de aceitar conexões, termina as requisições em andamento e só então fecha banco e Redis.
function shutdown(signal: string) {
  console.log(`${signal} recebido, encerrando...`);

  // Se algo ficar preso, encerra assim mesmo. O unref evita que o timer segure o processo.
  setTimeout(() => {
    console.error('Encerramento forçado: ainda havia requisições em andamento.');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();

  server.close(async () => {
    if (redis.isOpen) redis.destroy();
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.once('SIGTERM', shutdown); // enviado pelo Docker e pelas plataformas de deploy
process.once('SIGINT', shutdown); // Ctrl + C
