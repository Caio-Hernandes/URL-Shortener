import { connect } from 'amqp-connection-manager';
import { createThrottledLog } from './throttled-log.js';

/** Conecta em segundo plano e reconecta sozinho: a aplicação sobe mesmo sem o RabbitMQ. */
export function createRabbit(url: string) {
  const connection = connect([url], { heartbeatIntervalInSeconds: 5, reconnectTimeInSeconds: 2 });
  const logFailure = createThrottledLog('RabbitMQ indisponível, tentando reconectar:');
  connection.on('connectFailed', ({ err }) => logFailure(err));
  connection.on('disconnect', ({ err }) => logFailure(err));
  return connection;
}

export type Rabbit = ReturnType<typeof createRabbit>;
