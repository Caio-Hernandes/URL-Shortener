import { createClient } from 'redis';
import { createThrottledLog } from './throttled-log.js';

const TIMEOUT_MS = 200;

const logFailure = createThrottledLog('Redis indisponível, seguindo sem ele:');

export function createRedis(url: string) {
  const client = createClient({
    url,
    // Sem conexão, falha na hora em vez de enfileirar comandos esperando o Redis voltar.
    disableOfflineQueue: true,
    commandsQueueMaxLength: 5000,
    socket: { connectTimeout: 2000 },
  });
  client.on('error', logFailure); // sem listener, o erro derrubaria o processo

  // Não esperamos a conexão: o servidor sobe mesmo sem Redis, e o cliente reconecta sozinho.
  client.connect().catch(logFailure);
  return client;
}

export type Redis = ReturnType<typeof createRedis>;

/**
 * Executa uma operação opcional: se o Redis falhar ou demorar, devolve null e a aplicação segue.
 * O Redis acelera e protege o sistema, mas não pode derrubá-lo.
 */
export async function redisOrNull<T>(operation: Promise<T>): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Redis não respondeu a tempo')), TIMEOUT_MS);
  });

  try {
    return await Promise.race([operation, timeout]);
  } catch (err) {
    logFailure(err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
