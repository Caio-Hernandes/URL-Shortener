import Sqids from 'sqids';

// NÃO ALTERAR depois do deploy: com outro alfabeto, um código novo poderia repetir um já salvo.
// Isto é ofuscação, não segurança: quem conhece o alfabeto descobre a sequência dos códigos.
const ALPHABET = 'a0ejJobqWMv52fFELPkys3lUR7HVKBx8whSO9dYXAinZupGQ6T4Dc1CIrNtzmg';

const sqids = new Sqids({ alphabet: ALPHABET });

/** Números diferentes sempre geram códigos diferentes. Lança erro acima do limite seguro de number. */
export function encodeNumber(value: bigint): string {
  return sqids.encode([Number(value)]);
}

/** Descarta caminhos como "favicon.ico" sem consultar o banco. */
export function isCode(value: string): boolean {
  return /^[0-9A-Za-z]+$/.test(value);
}
