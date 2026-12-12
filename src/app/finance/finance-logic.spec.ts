import { Transaction } from './finance-data';
import {
  addMonthsToStorageDate,
  availableMonths,
  buildSeries,
  futureSeriesEntries,
  isFutureEntry,
  splitInstallments,
  categoriesForType,
  categoryBudgets,
  categoryDistribution,
  compareWithPreviousMonth,
  daysLeftInMonth,
  entriesOfMonth,
  filterEntries,
  formatMonthLabel,
  getMonthKey,
  inputDateToStorage,
  lastMonthKeys,
  monthlyTrend,
  normalizeText,
  previousMonthKey,
  sortEntries,
  storageDateToInput,
  sumByType,
  todayInputDate,
} from './finance-logic';

function tx(partial: Partial<Transaction>): Transaction {
  return {
    id: Math.random(),
    type: 'expense',
    description: 'Item',
    category: 'Lazer',
    amount: 100,
    date: '05/12/26',
    ...partial,
  };
}

const entries: Transaction[] = [
  tx({ type: 'income', category: 'Salário', amount: 5000, date: '01/12/26' }),
  tx({ category: 'Alimentação', amount: 800, date: '03/12/26' }),
  tx({ category: 'Lazer', amount: 350, date: '10/12/26' }),
  tx({ category: 'CategoriaInventada', amount: 50, date: '11/12/26' }),
  tx({ type: 'income', category: 'Freelance', amount: 1000, date: '15/11/26' }),
  tx({ category: 'Moradia', amount: 1500, date: '05/11/26' }),
];

describe('meses', () => {
  it('gera a chave mm/aa e o rótulo do mês', () => {
    expect(getMonthKey(new Date(2026, 11, 12))).toBe('12/26');
    expect(formatMonthLabel('12/26')).toBe('Dez/26');
    expect(formatMonthLabel('01/27')).toBe('Jan/27');
  });

  it('lista os meses com dados em ordem, incluindo o atual', () => {
    expect(availableMonths(entries, new Date(2026, 11, 12))).toEqual(['11/26', '12/26']);
    expect(availableMonths([], new Date(2026, 11, 12))).toEqual(['12/26']);
  });

  it('filtra as movimentações do mês selecionado', () => {
    expect(entriesOfMonth(entries, '11/26')).toHaveLength(2);
    expect(entriesOfMonth(entries, '10/26')).toHaveLength(0);
  });

  it('conta os dias restantes só no mês atual', () => {
    expect(daysLeftInMonth('12/26', new Date(2026, 11, 12))).toBe(20);
    expect(daysLeftInMonth('11/26', new Date(2026, 11, 12))).toBe(0);
  });
});

describe('totais', () => {
  it('soma receitas e despesas separadamente', () => {
    const december = entriesOfMonth(entries, '12/26');
    expect(sumByType(december, 'income')).toBe(5000);
    expect(sumByType(december, 'expense')).toBe(1200);
    expect(sumByType([], 'income')).toBe(0);
  });
});

describe('categoryBudgets', () => {
  const december = entriesOfMonth(entries, '12/26');

  it('soma o gasto por categoria e manda categoria desconhecida para Outros', () => {
    const budgets = categoryBudgets(december, {}, 20);
    const byCategory = Object.fromEntries(budgets.map((b) => [b.category, b]));
    expect(byCategory['Alimentação'].spent).toBe(800);
    expect(byCategory['Lazer'].spent).toBe(350);
    expect(byCategory['Outros'].spent).toBe(50);
    expect(byCategory['Moradia'].spent).toBe(0);
    expect(byCategory['Lazer'].limit).toBeNull();
    expect(byCategory['Lazer'].remainingText).toContain('Sem limite');
  });

  it('calcula progresso, restante e restante por dia', () => {
    const budgets = categoryBudgets(december, { Alimentação: 1000 }, 20);
    const food = budgets.find((b) => b.category === 'Alimentação')!;
    expect(food.percent).toBe(80);
    expect(food.remaining).toBe(200);
    expect(food.over).toBe(false);
    expect(food.remainingText).toContain('/dia');
  });

  it('marca estouro do limite e trava o progresso em 100%', () => {
    const budgets = categoryBudgets(december, { Lazer: 300 }, 20);
    const leisure = budgets.find((b) => b.category === 'Lazer')!;
    expect(leisure.over).toBe(true);
    expect(leisure.percent).toBe(100);
    expect(leisure.remaining).toBe(-50);
    expect(leisure.remainingText).toContain('Estourou');
  });

  it('sem dias restantes, mostra só o restante', () => {
    const budgets = categoryBudgets(december, { Alimentação: 1000 }, 0);
    const food = budgets.find((b) => b.category === 'Alimentação')!;
    expect(food.remainingText).not.toContain('/dia');
  });
});

describe('categorias por tipo e datas do formulário', () => {
  it('separa categorias de receita e despesa', () => {
    expect(categoriesForType('income')).toEqual(['Salário', 'Freelance', 'Outros']);
    expect(categoriesForType('expense')).toContain('Moradia');
    expect(categoriesForType('expense')).not.toContain('Salário');
    expect(categoriesForType('expense')).toContain('Outros');
  });

  it('converte entre o input date e o formato salvo', () => {
    expect(inputDateToStorage('2026-12-05')).toBe('05/12/26');
    expect(storageDateToInput('05/12/26')).toBe('2026-12-05');
    expect(inputDateToStorage('2025-11-30')).toBe('30/11/25');
  });

  it('rejeita data inválida do formulário', () => {
    expect(inputDateToStorage('2026-02-31')).toBeNull();
    expect(inputDateToStorage('')).toBeNull();
    expect(inputDateToStorage('05/12/2026')).toBeNull();
  });

  it('gera a data de hoje no formato do input', () => {
    expect(todayInputDate(new Date(2026, 0, 3))).toBe('2026-01-03');
  });
});

describe('busca, filtros e ordenação do histórico', () => {
  const history: Transaction[] = [
    tx({ description: 'Salário de dezembro', type: 'income', category: 'Salário', amount: 5000, date: '01/12/26' }),
    tx({ description: 'Mercado do mês', category: 'Alimentação', amount: 800, date: '03/12/26' }),
    tx({ description: 'Cinema com a família', category: 'Lazer', amount: 120, date: '10/12/26' }),
    tx({ description: 'Aluguel', category: 'Moradia', amount: 1500, date: '05/12/26' }),
  ];

  it('busca sem diferenciar acento nem caixa', () => {
    expect(normalizeText('Alimentação')).toBe('alimentacao');
    const found = filterEntries(history, { query: 'salario', type: 'all', category: 'all' });
    expect(found).toHaveLength(1);
    expect(found[0].description).toContain('Salário');
    expect(filterEntries(history, { query: 'ALIMENTACAO', type: 'all', category: 'all' })).toHaveLength(1);
  });

  it('combina busca, tipo e categoria', () => {
    expect(filterEntries(history, { query: '', type: 'expense', category: 'all' })).toHaveLength(3);
    expect(filterEntries(history, { query: '', type: 'income', category: 'Lazer' })).toHaveLength(0);
    expect(filterEntries(history, { query: 'mercado', type: 'expense', category: 'Alimentação' })).toHaveLength(1);
    expect(filterEntries(history, { query: '', type: 'all', category: 'all' })).toHaveLength(4);
  });

  it('ordena por data e por valor sem perder o padrão recente', () => {
    expect(sortEntries(history, 'recent')).toEqual(history);
    expect(sortEntries(history, 'date-asc')[0].description).toContain('Salário');
    expect(sortEntries(history, 'date-desc')[0].description).toContain('Cinema');
    expect(sortEntries(history, 'amount-desc')[0].amount).toBe(5000);
    expect(sortEntries(history, 'amount-asc')[0].amount).toBe(120);
  });
});

describe('relatórios', () => {
  it('monta a janela de 6 meses atravessando o ano', () => {
    expect(lastMonthKeys('02/27', 6)).toEqual(['09/26', '10/26', '11/26', '12/26', '01/27', '02/27']);
    expect(previousMonthKey('01/27')).toBe('12/26');
  });

  it('evolução traz meses sem dados zerados e totais certos', () => {
    const trend = monthlyTrend(entries, '12/26', 6);
    expect(trend).toHaveLength(6);
    expect(trend[0]).toMatchObject({ key: '07/26', income: 0, expense: 0, balance: 0 });
    expect(trend[4]).toMatchObject({ key: '11/26', income: 1000, expense: 1500, balance: -500 });
    expect(trend[5]).toMatchObject({ key: '12/26', income: 5000, expense: 1200, balance: 3800 });
  });

  it('comparativo usa o mês selecionado contra o anterior de calendário', () => {
    const comparison = compareWithPreviousMonth(entries, '12/26');
    expect(comparison.previous.key).toBe('11/26');
    expect(comparison.incomeDelta).toBe(4000);
    expect(comparison.expenseDelta).toBe(-300);
    expect(comparison.balanceDelta).toBe(4300);
    expect(comparison.savingsRate).toBeCloseTo(0.76);
    expect(comparison.biggestCategoryChange).toMatchObject({ category: 'Moradia', delta: -1500 });
  });

  it('sem receita no mês, taxa de poupança é nula', () => {
    const comparison = compareWithPreviousMonth(entries, '11/26');
    expect(comparison.savingsRate).toBeCloseTo(-0.5);
    expect(compareWithPreviousMonth([], '12/26').savingsRate).toBeNull();
    expect(compareWithPreviousMonth([], '12/26').biggestCategoryChange).toBeNull();
  });

  it('distribuição por categoria ordenada com percentual das despesas', () => {
    const shares = categoryDistribution(entriesOfMonth(entries, '12/26'));
    expect(shares.map((share) => share.category)).toEqual(['Alimentação', 'Lazer', 'Outros']);
    expect(shares[0].spent).toBe(800);
    expect(shares[0].percent).toBeCloseTo((800 / 1200) * 100);
    expect(categoryDistribution([])).toEqual([]);
  });

  it('soma meses prendendo o dia ao fim do mês', () => {
    expect(addMonthsToStorageDate('31/01/26', 1)).toBe('28/02/26');
    expect(addMonthsToStorageDate('31/01/26', 2)).toBe('31/03/26');
    expect(addMonthsToStorageDate('15/12/26', 1)).toBe('15/01/27');
  });

  it('divide parcelas com ajuste de centavos na última', () => {
    expect(splitInstallments(100, 3)).toEqual([33.33, 33.33, 33.34]);
    expect(splitInstallments(1200, 12).every((value) => value === 100)).toBe(true);
    const parts = splitInstallments(999.99, 7);
    expect(parts.reduce((sum, value) => sum + value, 0)).toBeCloseTo(999.99);
  });

  it('gera série recorrente mensal com mesmo valor', () => {
    const series = buildSeries(
      { type: 'expense', description: 'Aluguel', category: 'Moradia', amount: 1500, date: '10/12/26' },
      'recurring',
      3,
      1000
    );
    expect(series.map((entry) => entry.date)).toEqual(['10/12/26', '10/01/27', '10/02/27']);
    expect(series.every((entry) => entry.amount === 1500 && entry.seriesId === 1000)).toBe(true);
  });

  it('gera parcelamento numerado dividindo o total', () => {
    const series = buildSeries(
      { type: 'expense', description: 'Celular', category: 'Lazer', amount: 100, date: '05/12/26' },
      'installment',
      3,
      2000
    );
    expect(series.map((entry) => entry.description)).toEqual([
      'Celular (1/3)',
      'Celular (2/3)',
      'Celular (3/3)',
    ]);
    expect(series.map((entry) => entry.amount)).toEqual([33.33, 33.33, 33.34]);
    expect(series[1].installmentCurrent).toBe(2);
  });

  it('identifica previstas e futuras da série preservando realizadas', () => {
    const series = buildSeries(
      { type: 'expense', description: 'Academia', category: 'Saúde', amount: 100, date: '10/11/26' },
      'recurring',
      4,
      3000
    );
    expect(isFutureEntry(series[0], '12/12/26')).toBe(false);
    expect(isFutureEntry(series[2], '12/12/26')).toBe(true);
    const future = futureSeriesEntries(series, series[0], '12/12/26');
    expect(future.map((entry) => entry.date)).toEqual(['10/01/27', '10/02/27']);
  });
});
