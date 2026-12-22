import { execFileSync } from 'node:child_process';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer } from '@testcontainers/redis';

/** Sobe um PostgreSQL descartável com as migrations reais, as mesmas do deploy. */
export async function startDatabase() {
  const container = await new PostgreSqlContainer('postgres:18-alpine').start();
  const url = container.getConnectionUri();
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
  return { url, stop: () => container.stop() };
}

export async function startRedis() {
  const container = await new RedisContainer('redis:8-alpine').start();
  return { url: container.getConnectionUrl(), stop: () => container.stop() };
}
