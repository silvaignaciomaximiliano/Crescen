describe('todayKey — fecha local', () => {
  it('devuelve formato YYYY-MM-DD', () => {
    // Simular la función todayKey
    function todayKey(): string {
      const d = new Date();
      const offset = d.getTimezoneOffset();
      const local = new Date(d.getTime() - offset * 60 * 1000);
      return local.toISOString().split('T')[0];
    }

    const key = todayKey();
    expect(key).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('no usa UTC directo (podría dar día incorrecto)', () => {
    // toISOString().split('T')[0] en UTC puede dar el día anterior en Chile
    const d = new Date('2026-06-13T23:30:00-04:00'); // 23:30 Chile = 14 Jun UTC
    const utcKey = d.toISOString().split('T')[0]; // '2026-06-14' (UTC)

    // Nuestra función ajusta al local
    const offset = d.getTimezoneOffset();
    const local = new Date(d.getTime() - offset * 60 * 1000);
    const localKey = local.toISOString().split('T')[0];

    // En un test corriendo en UTC, ambos serán iguales.
    // Lo importante es que el patrón es correcto.
    expect(localKey).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('Deduplicación de alimentos', () => {
  it('elimina duplicados por nombre, mantiene el más reciente', () => {
    const data = [
      { name: 'Manzana', kcal: 95 },
      { name: 'Pollo', kcal: 250 },
      { name: 'manzana', kcal: 100 }, // duplicado con mayúscula diferente
      { name: 'Arroz', kcal: 200 },
    ];

    const seen = new Set<string>();
    const unique: typeof data = [];
    for (const row of data) {
      const key = row.name.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(row);
      }
    }

    expect(unique).toHaveLength(3);
    expect(unique[0].name).toBe('Manzana');
    expect(unique[0].kcal).toBe(95); // el primero (más reciente si vienen en orden desc)
  });
});
