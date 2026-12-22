import { describe, expect, it } from 'vitest';
import { encodeNumber, isCode } from '../../src/modules/url/shortcode.js';
import { parseHttpUrl } from '../../src/modules/url/url.js';

describe('shortcode', () => {
  // Se este teste falhar, códigos novos podem repetir os já salvos. Não atualize os valores:
  // desfaça a mudança no alfabeto ou na versão do sqids.
  it('mantém estável a geração de códigos', () => {
    expect([1n, 2n, 11157n].map(encodeNumber)).toEqual(['hZ', 'Ir', 'BNBE']);
  });

  it('gera códigos únicos e válidos', () => {
    const codes = Array.from({ length: 10_000 }, (_, i) => encodeNumber(BigInt(i + 1)));
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes.every(isCode)).toBe(true);
  });

  it.each(['', '-', 'favicon.ico', 'a b', '\0'])('rejeita o código %j', (code) => {
    expect(isCode(code)).toBe(false);
  });
});

describe('parseHttpUrl', () => {
  it.each([
    'HTTPS://Example.COM/a',
    'https://example.com:443/a',
    'https://example.com/a?',
    'https://example.com/a#',
    ' https://example.com/a ',
  ])('padroniza %j como https://example.com/a', (value) => {
    expect(parseHttpUrl(value)?.href).toBe('https://example.com/a');
  });

  it.each([
    'http://example.com/a',
    'https://example.com/A',
    'https://example.com/a/',
    'https://example.com/a?x=1',
    'https://example.com/a#secao',
  ])('mantém %s como outro destino', (value) => {
    expect(parseHttpUrl(value)?.href).toBe(value);
  });

  it.each([undefined, null, 1, {}, '', 'texto', 'ftp://x', 'javascript:alert(1)', `https://e.com/${'a'.repeat(2048)}`])(
    'rejeita %j',
    (value) => {
      expect(parseHttpUrl(value)).toBeNull();
    },
  );
});
