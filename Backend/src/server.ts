import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { loadServerConfig } from './config.js';
import { createPrisma } from './lib/database.js';
import { createRabbit } from './lib/rabbitmq.js';
import { createRedis } from './lib/redis.js';
import { createAccessPublisher } from './modules/analytics/access-publisher.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

const {
  port,
  baseUrl,
  databaseUrl,
  redisUrl,
  rabbitUrl,
  createLimit,
  adminApiKey,
  trustedProxies,
} = loadServerConfig();
// O mesmo caminho vale para src/ e dist/. Em desenvolvimento, quem entrega as páginas é o Vite.
const frontendDir = fileURLToPath(new URL('../../Frontend/dist', import.meta.url));
const prisma = createPrisma(databaseUrl);
const redis = createRedis(redisUrl);
const rabbit = createRabbit(rabbitUrl);
const publisher = createAccessPublisher(rabbit);
const app = createApp({
  prisma,
  redis,
  baseUrl,
  createLimit,
  recordAccess: publisher.recordAccess,
  adminApiKey,
  trustedProxies,
  frontendDir: existsSync(frontendDir) ? frontendDir : undefined,
});

const server = app.listen(port, (err) => {
  if (err) throw err; // ex.: porta em uso
  console.log(`Servidor rodando em ${baseUrl} (porta ${port})`);
});

// Para de aceitar conexões, termina as requisições em andamento e só então fecha o resto.
function shutdown(signal: string) {
  console.log(`${signal} recebido, encerrando...`);

  // Se algo ficar preso, encerra assim mesmo. O unref evita que o timer segure o processo.
  setTimeout(() => {
    console.error('Encerramento forçado: ainda havia requisições em andamento.');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();

  server.close(async () => {
    await publisher.stop(); // eventos das últimas aberturas
    await rabbit.close();
    if (redis.isOpen) redis.destroy();
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.once('SIGTERM', shutdown); // enviado pelo Docker e pelas plataformas de deploy
process.once('SIGINT', shutdown); // Ctrl + C
