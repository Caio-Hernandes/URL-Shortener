const BASE62_ALPHABET =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = BASE62_ALPHABET.length; // 62

export function encodeBase62(id: number): string {
  if (id === 0) return BASE62_ALPHABET[0]!;

  let code = '';
  let n = id;
  while (n > 0) {
    code = BASE62_ALPHABET[n % BASE] + code; // resto vira o próximo dígito (à esquerda)
    n = Math.floor(n / BASE);
  }
  return code;
}

export function decodeBase62(code: string): number | null {
  let n = 0;
  for (const char of code) {
    const value = BASE62_ALPHABET.indexOf(char);
    if (value === -1) return null; // caractere fora do alfabeto → código inválido
    n = n * BASE + value;
  }
  return n;
}
