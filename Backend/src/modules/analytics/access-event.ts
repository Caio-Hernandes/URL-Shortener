import { randomUUID } from 'node:crypto';
import type { Channel } from 'amqplib';
import { isCode } from '../url/shortcode.js';

export const ACCESS_QUEUE = 'access-events';
/** Mensagens que não puderam ser processadas ficam aqui para análise. */
export const FAILED_ACCESS_QUEUE = 'access-events.failed';

const DEVICES = ['desktop', 'mobile', 'bot', 'unknown'] as const;

export type AccessEvent = {
  /** Identifica a abertura: se a mensagem chegar duas vezes, só a primeira conta. */
  id: string;
  code: string;
  accessedAt: string;
  refererHost: string | null;
  device: (typeof DEVICES)[number];
};

type Access = { code: string; referer: string | undefined; userAgent: string | undefined };
export type RecordAccess = (access: Access) => void;

/** Reduz os dados já na origem: endereço completo de origem e user-agent não são guardados. */
export function createAccessEvent({ code, referer, userAgent }: Access): AccessEvent {
  return {
    id: randomUUID(),
    code,
    accessedAt: new Date().toISOString(),
    refererHost: referer && URL.canParse(referer) ? new URL(referer).hostname || null : null,
    device: detectDevice(userAgent),
  };
}

// Programas que abrem links sozinhos: buscadores, prévias de link e ferramentas de linha de comando.
// Só reconhece quem se identifica; um robô que se passe por navegador conta como pessoa.
const BOT = /bot|crawl|spider|preview|whatsapp|facebookexternalhit|curl|wget/i;

function detectDevice(userAgent: string | undefined): AccessEvent['device'] {
  if (!userAgent) return 'unknown';
  if (BOT.test(userAgent)) return 'bot';
  return /mobi|android|iphone|ipad/i.test(userAgent) ? 'mobile' : 'desktop';
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Lê uma mensagem da fila, que traz um grupo de eventos; retorna null se estiver malformada. */
export function parseAccessEvents(content: Buffer): AccessEvent[] | null {
  try {
    const events: unknown = JSON.parse(content.toString());
    return Array.isArray(events) && events.length > 0 && events.every(isAccessEvent) ? events : null;
  } catch {
    return null;
  }
}

function isAccessEvent(value: unknown): value is AccessEvent {
  const event = value as Partial<Record<keyof AccessEvent, unknown>> | null;
  return (
    typeof event?.id === 'string' && UUID.test(event.id) &&
    typeof event.code === 'string' && isCode(event.code) &&
    typeof event.accessedAt === 'string' && !Number.isNaN(Date.parse(event.accessedAt)) &&
    (event.refererHost === null || typeof event.refererHost === 'string') &&
    DEVICES.some((device) => device === event.device)
  );
}

/** Servidor e worker declaram as filas, então não importa qual dos dois sobe primeiro. */
export async function assertAccessQueues(channel: Channel): Promise<void> {
  const quorum = { durable: true, arguments: { 'x-queue-type': 'quorum' } };
  await channel.assertQueue(FAILED_ACCESS_QUEUE, quorum);
  await channel.assertQueue(ACCESS_QUEUE, {
    ...quorum,
    deadLetterExchange: '',
    deadLetterRoutingKey: FAILED_ACCESS_QUEUE,
  });
}
