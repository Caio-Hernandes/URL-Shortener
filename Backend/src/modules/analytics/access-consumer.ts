import { setTimeout as sleep } from 'node:timers/promises';
import type { Channel, ConsumeMessage } from 'amqplib';
import { isDatabaseUnavailable } from '../../lib/database.js';
import type { Rabbit } from '../../lib/rabbitmq.js';
import { createThrottledLog } from '../../lib/throttled-log.js';
import { ACCESS_QUEUE, assertAccessQueues, parseAccessEvents } from './access-event.js';
import type { AccessEvent } from './access-event.js';
import type { AccessRepository } from './access-repository.js';

const DEFAULTS = {
  batchSize: 500, // grava ao juntar esta quantidade de eventos...
  batchMs: 200, // ...ou depois deste tempo, o que vier primeiro
  retryMs: 1000, // espera entre tentativas com o banco fora do ar
  prefetch: 100, // mensagens recebidas e ainda não confirmadas
};

export function createAccessConsumer(
  rabbit: Rabbit,
  repository: Pick<AccessRepository, 'saveBatch'>,
  options: Partial<typeof DEFAULTS> = {},
) {
  const { batchSize, batchMs, retryMs, prefetch } = { ...DEFAULTS, ...options };
  const logFailure = createThrottledLog('Falha ao gravar acessos:');
  let stopping = false;
  let stopCurrent = async () => {};

  // Roda a cada (re)conexão. O lote pertence ao canal em que chegou, porque só nele pode ser
  // confirmado: se o canal cair, o RabbitMQ entrega de novo as mensagens não confirmadas.
  async function subscribe(channel: Channel) {
    let open = true;
    let batch: { message: ConsumeMessage; events: AccessEvent[] }[] = [];
    let batchEvents = 0;
    let timer: NodeJS.Timeout | undefined;
    let saving = Promise.resolve();

    channel.once('close', () => {
      open = false;
      batch = [];
      batchEvents = 0;
      clearTimeout(timer);
    });

    function add(message: ConsumeMessage) {
      const events = parseAccessEvents(message.content);
      if (!events) {
        channel.nack(message, false, false); // malformada: vai para a fila de falhas
        return;
      }
      batch.push({ message, events });
      batchEvents += events.length;
      if (batchEvents >= batchSize) void flush();
      else timer ??= setTimeout(flush, batchMs);
    }

    function flush(): Promise<void> {
      clearTimeout(timer);
      timer = undefined;
      const current = batch;
      batch = [];
      batchEvents = 0;
      if (current.length > 0) saving = saving.then(() => save(current));
      return saving;
    }

    async function save(current: typeof batch): Promise<void> {
      while (open) {
        try {
          await repository.saveBatch(current.flatMap(({ events }) => events));
          // Confirma só depois de gravar: se o worker morrer antes, nada se perde.
          if (open) for (const { message } of current) channel.ack(message);
          return;
        } catch (err) {
          logFailure(err);
          if (!isDatabaseUnavailable(err)) {
            // Volta para a fila; após várias entregas, o RabbitMQ a move para a fila de falhas.
            if (open) for (const { message } of current) channel.nack(message);
            return;
          }
          if (stopping) return; // sem confirmação, as mensagens continuam na fila
          await sleep(retryMs);
        }
      }
    }

    await assertAccessQueues(channel);
    await channel.prefetch(prefetch);
    const { consumerTag } = await channel.consume(ACCESS_QUEUE, (message) => {
      if (message) add(message);
      else console.error('O RabbitMQ cancelou o consumo da fila; reinicie o worker.');
    });

    stopCurrent = async () => {
      if (!open) return;
      await channel.cancel(consumerTag);
      await flush();
    };
  }

  const channel = rabbit.createChannel({ setup: subscribe });
  channel.on('error', logFailure);

  return {
    ready: () => channel.waitForConnect(),
    /** Para de receber, grava o que já chegou e fecha o canal. */
    async stop(): Promise<void> {
      stopping = true;
      await stopCurrent();
      await channel.close();
    },
  };
}
