import { Colors } from '../../constants/colors';

// Lógica extraída de TabHoy — colores dinámicos según objetivo
function ingColor(pct: number, goal: string): string {
  if (goal === 'deficit') return pct < 100 ? Colors.eat : Colors.error;
  if (goal === 'super')   return pct >= 100 ? Colors.eat : Colors.burn;
  return pct >= 90 && pct <= 110 ? Colors.eat : pct > 110 ? Colors.error : Colors.burn;
}

function protColor(pct: number): string {
  if (pct >= 80) return Colors.eat;
  if (pct >= 60) return Colors.burn;
  return Colors.error;
}

function balanceLabel(ingPct: number): string {
  return ingPct < 90 ? 'DÉFICIT' : ingPct <= 110 ? 'MANTENCIÓN' : 'SUPERÁVIT';
}

describe('Balance calórico — colores dinámicos', () => {
  describe('Objetivo déficit', () => {
    it('verde si ingeridas < gastadas', () => {
      expect(ingColor(80, 'deficit')).toBe(Colors.eat);
    });
    it('rojo si ingeridas >= gastadas', () => {
      expect(ingColor(105, 'deficit')).toBe(Colors.error);
    });
  });

  describe('Objetivo mantención', () => {
    it('verde si 90-110%', () => {
      expect(ingColor(95, 'manten')).toBe(Colors.eat);
      expect(ingColor(110, 'manten')).toBe(Colors.eat);
    });
    it('rojo si >110%', () => {
      expect(ingColor(120, 'manten')).toBe(Colors.error);
    });
    it('naranja si <90%', () => {
      expect(ingColor(85, 'manten')).toBe(Colors.burn);
    });
  });

  describe('Objetivo superávit', () => {
    it('verde si ingeridas >= gastadas', () => {
      expect(ingColor(100, 'super')).toBe(Colors.eat);
      expect(ingColor(120, 'super')).toBe(Colors.eat);
    });
    it('naranja si ingeridas < gastadas', () => {
      expect(ingColor(85, 'super')).toBe(Colors.burn);
    });
  });
});

describe('Proteína — colores', () => {
  it('verde si >= 80%', () => {
    expect(protColor(80)).toBe(Colors.eat);
    expect(protColor(100)).toBe(Colors.eat);
  });
  it('naranja si 60-79%', () => {
    expect(protColor(60)).toBe(Colors.burn);
    expect(protColor(79)).toBe(Colors.burn);
  });
  it('rojo si < 60%', () => {
    expect(protColor(50)).toBe(Colors.error);
  });
});

describe('Balance label', () => {
  it('DÉFICIT si <90%', () => {
    expect(balanceLabel(70)).toBe('DÉFICIT');
  });
  it('MANTENCIÓN si 90-110%', () => {
    expect(balanceLabel(100)).toBe('MANTENCIÓN');
  });
  it('SUPERÁVIT si >110%', () => {
    expect(balanceLabel(115)).toBe('SUPERÁVIT');
  });
});
