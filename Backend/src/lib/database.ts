import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

export function createPrisma(connectionString: string): PrismaClient {
  // Sem estes limites, um banco travado prenderia as requisições indefinidamente.
  const adapter = new PrismaPg({
    connectionString,
    connectionTimeoutMillis: 3000, // espera por uma conexão, inclusive na fila do pool
    statement_timeout: 2000, // o PostgreSQL cancela a consulta
    query_timeout: 3000, // o driver desiste, caso o PostgreSQL nem responda
  });
  return new PrismaClient({ adapter });
}

const UNAVAILABLE_CODES = new Set([
  // Prisma: sem conexão, tempo esgotado ou conexão fechada
  'P1001', 'P1002', 'P1008', 'P1017', 'P2024',
  // Rede
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND',
  // PostgreSQL: consulta cancelada por tempo, desligando, iniciando, conexões esgotadas
  '57014', '57P01', '57P02', '57P03', '53300',
]);

// Erros que o driver lança sem código, só com mensagem.
const UNAVAILABLE_MESSAGE =
  /^(Query read timeout|timeout exceeded when trying to connect|Connection terminated)/;

/** O banco está fora do ar, travado ou sobrecarregado: tentar de novo pode funcionar. */
export function isDatabaseUnavailable(err: unknown): boolean {
  if (!(err instanceof Error)) return false;

  const { code, meta } = err as {
    code?: string;
    meta?: { driverAdapterError?: { cause?: { originalCode?: string } } };
  };
  const postgresCode = meta?.driverAdapterError?.cause?.originalCode;

  return (
    UNAVAILABLE_CODES.has(code ?? '') ||
    UNAVAILABLE_CODES.has(postgresCode ?? '') ||
    UNAVAILABLE_MESSAGE.test(err.message)
  );
}
