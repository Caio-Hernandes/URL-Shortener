import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const SESSION_DURATION_MS = 8 * 60 * 60 * 1000;

const sha256 = (value: string) => createHash('sha256').update(value).digest();

// Comparação em tempo constante: o tempo de resposta não revela quanto do valor está certo.
// Comparar os hashes garante tamanhos iguais, o que timingSafeEqual exige.
const isEqual = (a: string, b: string) => timingSafeEqual(sha256(a), sha256(b));

/**
 * A sessão é "<vencimento>.<assinatura>". Só quem tem a chave consegue assinar, então não é
 * preciso guardar nada no banco nem no Redis. Trocar a chave encerra todas as sessões.
 */
export function createAdminAuth(adminApiKey: string) {
  const sign = (expiresAt: string) =>
    createHmac('sha256', adminApiKey).update(`admin-session:${expiresAt}`).digest('base64url');

  return {
    isValidKey: (key: unknown): boolean => typeof key === 'string' && isEqual(key, adminApiKey),

    createSession(): string {
      const expiresAt = String(Date.now() + SESSION_DURATION_MS);
      return `${expiresAt}.${sign(expiresAt)}`;
    },

    isValidSession(session: string): boolean {
      const [expiresAt = '', signature = ''] = session.split('.');
      return isEqual(signature, sign(expiresAt)) && Number(expiresAt) > Date.now();
    },
  };
}

export type AdminAuth = ReturnType<typeof createAdminAuth>;
