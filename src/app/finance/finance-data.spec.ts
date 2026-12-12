import {
  createBackup,
  parseBackup,
  parseBudgets,
  parseTransactions,
  quarantine,
  shouldRemindBackup,
  validateTransaction,
} from './finance-data';

const valid = {
  id: 1,
  type: 'expense',
  description: 'Mercado',
  category: 'Alimentação',
  amount: 250.5,
  date: '05/12/26',
};

describe('validateTransaction', () => {
  it('aceita uma transação no formato salvo', () => {
    expect(validateTransaction(valid)).toEqual(valid);
  });

  it('rejeita valor inválido, tipo desconhecido e data impossível', () => {
    expect(validateTransaction({ ...valid, amount: -10 })).toBeNull();
    expect(validateTransaction({ ...valid, amount: '250' })).toBeNull();
    expect(validateTransaction({ ...valid, type: 'transfer' })).toBeNull();
    expect(validateTransaction({ ...valid, date: '31/02/26' })).toBeNull();
    expect(validateTransaction({ ...valid, date: '2026-12-05' })).toBeNull();
    expect(validateTransaction(null)).toBeNull();
  });
});

describe('parseTransactions', () => {
  it('retorna vazio sem marcar corrupção quando não há nada salvo', () => {
    expect(parseTransactions(null)).toEqual({ entries: [], dropped: 0, corrupted: false });
  });

  it('descarta só os itens inválidos e mantém os válidos', () => {
    const raw = JSON.stringify([valid, { id: 2 }, { ...valid, id: 3, amount: 0 }]);
    const parsed = parseTransactions(raw);
    expect(parsed.entries).toEqual([valid]);
    expect(parsed.dropped).toBe(2);
    expect(parsed.corrupted).toBe(false);
  });

  it('marca corrupção quando o JSON é inválido ou não é uma lista', () => {
    expect(parseTransactions('{quebrado').corrupted).toBe(true);
    expect(parseTransactions('{"a":1}').corrupted).toBe(true);
  });
});

describe('parseBudgets', () => {
  it('mantém limites válidos e descarta os inválidos', () => {
    const parsed = parseBudgets(JSON.stringify({ Lazer: 300, Saúde: -5, Moradia: 'mil' }));
    expect(parsed.budgets).toEqual({ Lazer: 300 });
    expect(parsed.dropped).toBe(2);
  });

  it('marca corrupção para JSON inválido ou lista', () => {
    expect(parseBudgets('nope').corrupted).toBe(true);
    expect(parseBudgets('[1,2]').corrupted).toBe(true);
    expect(parseBudgets(null)).toEqual({ budgets: {}, dropped: 0, corrupted: false });
  });
});

describe('quarantine', () => {
  it('preserva o conteúdo original numa chave separada', () => {
    const store = new Map<string, string>();
    const storage = {
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    } as unknown as Storage;
    quarantine(storage, 'financehub-transactions', '{quebrado');
    expect(store.get('financehub-transactions-corrompido')).toBe('{quebrado');
  });
});

describe('backup', () => {
  it('exportar e reimportar restaura transações e orçamentos idênticos', () => {
    const backup = createBackup([valid as never], { Lazer: 300 }, new Date('2026-12-12T10:00:00Z'));
    const restored = parseBackup(JSON.stringify(backup));
    expect(restored.transactions).toEqual([valid]);
    expect(restored.budgets).toEqual({ Lazer: 300 });
  });

  it('rejeita arquivo que não é backup, versão futura e item inválido', () => {
    expect(() => parseBackup('não é json')).toThrow();
    expect(() => parseBackup(JSON.stringify({ app: 'Outro', version: 1, transactions: [] }))).toThrow();
    expect(() =>
      parseBackup(JSON.stringify({ app: 'FinanceHub', version: 99, transactions: [] }))
    ).toThrow();
    expect(() =>
      parseBackup(
        JSON.stringify({ app: 'FinanceHub', version: 1, transactions: [{ id: 1 }], budgets: {} })
      )
    ).toThrow();
    expect(() =>
      parseBackup(
        JSON.stringify({ app: 'FinanceHub', version: 1, transactions: [], budgets: { Lazer: -1 } })
      )
    ).toThrow();
  });
});

describe('shouldRemindBackup', () => {
  const now = new Date('2026-12-12T10:00:00Z');

  it('não lembra sem dados', () => {
    expect(shouldRemindBackup(0, null, now)).toBe(false);
  });

  it('lembra quando nunca houve backup ou ele está velho', () => {
    expect(shouldRemindBackup(5, null, now)).toBe(true);
    expect(shouldRemindBackup(5, '2026-10-01T10:00:00Z', now)).toBe(true);
    expect(shouldRemindBackup(5, 'data-invalida', now)).toBe(true);
  });

  it('não lembra com backup recente', () => {
    expect(shouldRemindBackup(5, '2026-12-10T10:00:00Z', now)).toBe(false);
  });
});

describe('campos de série', () => {
  it('preserva série válida e ignora campos de série inválidos', () => {
    const withSeries = validateTransaction({
      ...valid,
      seriesId: 42,
      seriesKind: 'installment',
      installmentCurrent: 2,
      installmentTotal: 12,
    });
    expect(withSeries?.seriesId).toBe(42);
    expect(withSeries?.installmentCurrent).toBe(2);

    const invalid = validateTransaction({
      ...valid,
      seriesId: 'x',
      seriesKind: 'semanal',
      installmentCurrent: 13,
      installmentTotal: 12,
    });
    expect(invalid).not.toBeNull();
    expect(invalid?.seriesId).toBeUndefined();
    expect(invalid?.seriesKind).toBeUndefined();
    expect(invalid?.installmentCurrent).toBeUndefined();
  });

  it('dados antigos sem série continuam válidos', () => {
    expect(validateTransaction(valid)?.seriesId).toBeUndefined();
  });
});
