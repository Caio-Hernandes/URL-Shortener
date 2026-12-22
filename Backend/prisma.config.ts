import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// O Prisma não lê o .env sozinho. Variáveis já definidas no ambiente têm prioridade.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Vazio é aceitável aqui: "prisma generate" não conecta no banco.
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
