import { describe, expect, it } from 'vitest';
import { createAccessEvent, parseAccessEvents } from '../../src/modules/analytics/access-event.js';

const event = createAccessEvent({ code: 'abc', referer: undefined, userAgent: undefined });

describe('evento', () => {
  it('não carrega o endereço completo de origem nem o user-agent', () => {
    const event = createAccessEvent({
      code: 'abc',
      referer: 'https://site.com/perfil?email=a@b.com',
      userAgent: 'Mozilla/5.0 (iPhone) Mobile',
    });
    expect(event).toMatchObject({ refererHost: 'site.com', device: 'mobile' });
    expect(JSON.stringify(event)).not.toMatch(/email|Mozilla/);
  });

  it.each([
    ['Mozilla/5.0 (Windows NT 10.0)', 'desktop'],
    ['Googlebot/2.1', 'bot'],
    ['WhatsApp/2.23.20.0 A', 'bot'],
    ['TelegramBot (like TwitterBot)', 'bot'],
    [undefined, 'unknown'],
  ])('classifica %s como %s', (userAgent, device) => {
    expect(createAccessEvent({ code: 'a', referer: 'lixo', userAgent })).toMatchObject({
      device,
      refererHost: null,
    });
  });

  it.each([
    '{',
    'null',
    '[]',
    '[null]',
    JSON.stringify(event),
    JSON.stringify([event, { ...event, id: 'x' }]),
  ])('recusa %s', (text) => {
    expect(parseAccessEvents(Buffer.from(text))).toBeNull();
  });
});
