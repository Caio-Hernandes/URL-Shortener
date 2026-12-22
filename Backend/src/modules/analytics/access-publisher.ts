import { setTimeout as sleep } from 'node:timers/promises';
import type { Rabbit } from '../../lib/rabbitmq.js';
import { createThrottledLog } from '../../lib/throttled-log.js';
import { ACCESS_QUEUE, assertAccessQueues, createAccessEvent } from './access-event.js';
import type { AccessEvent, RecordAccess } from './access-event.js';

// Uma mensagem por acesso custava cerca de 30% da vazão do redirecionamento (medido com k6).
const GROUP_SIZE = 100;
const GROUP_MS = 50;
// Com o RabbitMQ fora, os eventos esperam na memória até este limite; depois são descartados.
const MAX_WAITING = 50_000;
const RETRY_MS = 500;
const STOP_TIMEOUT_MS = 3000;

export function createAccessPublisher(rabbit: Rabbit) {
  const channel = rabbit.createChannel({ json: true, setup: assertAccessQueues });
  const logFailure = createThrottledLog('Falha ao enviar eventos de acesso:');
  channel.on('error', logFailure);

  let group: AccessEvent[] = [];
  let timer: NodeJS.Timeout | undefined;
  let waiting = 0; // registrados e ainda não confirmados pelo RabbitMQ
  let stopped = false;

  const recordAccess: RecordAccess = (access) => {
    if (waiting >= MAX_WAITING) {
      logFailure(new Error('limite de espera atingido, descartando eventos'));
      return;
    }
    waiting++;
    group.push(createAccessEvent(access));
    if (group.length >= GROUP_SIZE) sendGroup();
    else timer ??= setTimeout(sendGroup, GROUP_MS);
  };

  function sendGroup() {
    clearTimeout(timer);
    timer = undefined;
    const events = group;
    group = [];
    if (events.length > 0) void deliver(events);
  }

  // Sem confirmação, não dá para saber se a mensagem chegou. Reenviar é seguro: o worker
  // ignora eventos repetidos.
  async function deliver(events: AccessEvent[]): Promise<void> {
    while (!stopped) {
      try {
        await channel.sendToQueue(ACCESS_QUEUE, events, { persistent: true });
        waiting -= events.length;
        return;
      } catch (err) {
        logFailure(err);
        await sleep(RETRY_MS);
      }
    }
  }

  return {
    recordAccess,
    /** Envia o que falta e espera a confirmação, com limite de tempo. */
    async stop(): Promise<void> {
      sendGroup();
      const deadline = performance.now() + STOP_TIMEOUT_MS;
      while (waiting > 0 && performance.now() < deadline) await sleep(20);
      stopped = true;
      if (waiting > 0) console.error(`${waiting} eventos de acesso não foram enviados.`);
    },
  };
}
