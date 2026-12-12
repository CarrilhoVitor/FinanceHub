import { Transaction } from './finance-data';
import {
  availableMonths,
  categoryBudgets,
  daysLeftInMonth,
  entriesOfMonth,
  formatMonthLabel,
  getMonthKey,
  sumByType,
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
