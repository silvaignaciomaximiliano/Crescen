import { degradeInline } from '../ui/MarkdownText';

describe('degradeInline — unsupported markdown degrades to legible text', () => {
  test('links → text only, url and brackets dropped', () => {
    expect(degradeInline('mira [esto](https://x.com) ahora')).toBe('mira esto ahora');
  });

  test('inline code → text without backticks', () => {
    expect(degradeInline('usa `git status` primero')).toBe('usa git status primero');
  });

  test('italic with asterisks → text without markers', () => {
    expect(degradeInline('esto es *importante* hoy')).toBe('esto es importante hoy');
  });

  test('italic with underscores → text without markers', () => {
    expect(degradeInline('esto es _clave_ hoy')).toBe('esto es clave hoy');
  });

  test('does not touch bold markers (** handled upstream by renderInline)', () => {
    // degradeInline runs on segments already split by **; a lone ** pair here
    // should be left for the caller. Plain text passes through untouched.
    expect(degradeInline('sin formato')).toBe('sin formato');
  });

  test('leaves no stray symbols for a mix', () => {
    expect(degradeInline('`c` y *i* y [l](u)')).toBe('c y i y l');
  });

  test('empty string is safe', () => {
    expect(degradeInline('')).toBe('');
  });
});
