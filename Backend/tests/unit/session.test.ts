import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAuth } from '../../src/modules/auth/session.js';

afterEach(() => void vi.useRealTimers());

describe('sessão', () => {
  const auth = createAuth('chave-de-teste');

  it('vence depois de 8 horas', () => {
    vi.useFakeTimers();
    const session = auth.createSession();
    vi.advanceTimersByTime(8 * 3_600_000 - 1000);
    expect(auth.isValidSession(session)).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(auth.isValidSession(session)).toBe(false);
  });

  it('não aceita vencimento alterado, lixo nem sessão de outra chave', () => {
    const [expiresAt, signature] = auth.createSession().split('.');
    expect(auth.isValidSession(`${Number(expiresAt) + 1}.${signature}`)).toBe(false);
    for (const value of ['', '.', 'x.y', `${expiresAt}.`]) {
      expect(auth.isValidSession(value)).toBe(false);
    }
    expect(createAuth('chave-nova').isValidSession(`${expiresAt}.${signature}`)).toBe(false);
  });
});
