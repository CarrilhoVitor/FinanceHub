import { Transaction, TransactionType } from './finance-data';

export interface CategoryBudget {
  category: string;
  spent: number;
  limit: number | null;
  percent: number;
  remaining: number | null;
  over: boolean;
  remainingText: string;
}

export const ESSENTIAL_CATEGORIES = [
  'Moradia',
  'Alimentação',
  'Transporte',
  'Saúde',
  'Educação',
  'Lazer',
  'Outros',
];

const brl = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  maximumFractionDigits: 0,
});

/** Chave de mês no formato mm/aa, a mesma usada nas datas salvas. */
export function getMonthKey(date: Date): string {
  return `${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getFullYear()).slice(-2)}`;
}

export function monthKeyToDate(key: string): Date {
  const [month, year] = key.split('/');
  return new Date(2000 + Number(year), Number(month) - 1, 1);
}

export function formatMonthLabel(key: string): string {
  const months = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const [month, year] = key.split('/');
  return `${months[Number(month) - 1]}/${year}`;
}

export function entryMonth(entry: Transaction): string {
  const [, month, year] = entry.date.split('/');
  return `${month}/${year}`;
}

/** Meses com dados, do mais antigo ao atual, sempre incluindo o mês atual. */
export function availableMonths(entries: Transaction[], now: Date = new Date()): string[] {
  const keys = new Set<string>([getMonthKey(now)]);
  entries.forEach((entry) => keys.add(entryMonth(entry)));
  return [...keys].sort(
    (a, b) => monthKeyToDate(a).getTime() - monthKeyToDate(b).getTime()
  );
}

export function entriesOfMonth(entries: Transaction[], monthKey: string): Transaction[] {
  return entries.filter((entry) => entryMonth(entry) === monthKey);
}

export function sumByType(entries: Transaction[], type: TransactionType): number {
  return entries
    .filter((entry) => entry.type === type)
    .reduce((sum, entry) => sum + entry.amount, 0);
}

/** Dias que faltam para o mês selecionado acabar (0 se não for o mês atual). */
export function daysLeftInMonth(selectedMonth: string, now: Date = new Date()): number {
  if (selectedMonth !== getMonthKey(now)) {
    return 0;
  }
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return daysInMonth - now.getDate() + 1;
}

export function buildRemainingText(
  limit: number | null,
  remaining: number | null,
  over: boolean,
  daysLeft: number
): string {
  if (limit === null || remaining === null) {
    return 'Sem limite definido para esta categoria.';
  }
  if (over) {
    return `Estourou ${brl.format(Math.abs(remaining))} do limite.`;
  }
  if (daysLeft > 0) {
    const perDay = remaining / daysLeft;
    return `Restam ${brl.format(remaining)} — ${brl.format(perDay)}/dia até o fim do mês.`;
  }
  return `Restam ${brl.format(remaining)}.`;
}

/** Gasto do mês por categoria essencial, com limite e progresso do orçamento. */
export function categoryBudgets(
  monthEntries: Transaction[],
  budgets: Record<string, number>,
  daysLeft: number,
  categories: string[] = ESSENTIAL_CATEGORIES
): CategoryBudget[] {
  const spentByCategory = new Map<string, number>(
    categories.map((category) => [category, 0])
  );

  monthEntries.forEach((entry) => {
    if (entry.type !== 'expense') {
      return;
    }
    const categoryKey = categories.includes(entry.category) ? entry.category : 'Outros';
    spentByCategory.set(categoryKey, (spentByCategory.get(categoryKey) ?? 0) + entry.amount);
  });

  return categories.map((category) => {
    const spent = spentByCategory.get(category) ?? 0;
    const limit = budgets[category] ?? null;
    const remaining = limit === null ? null : limit - spent;
    const over = limit !== null && spent > limit;
    return {
      category,
      spent,
      limit,
      percent: limit === null || limit <= 0 ? 0 : Math.min((spent / limit) * 100, 100),
      remaining,
      over,
      remainingText: buildRemainingText(limit, remaining, over, daysLeft),
    };
  });
}

export const INCOME_CATEGORIES = ['Salário', 'Freelance', 'Outros'];

/** Categorias válidas para cada tipo de movimentação. */
export function categoriesForType(type: TransactionType): string[] {
  return type === 'income' ? INCOME_CATEGORIES : ESSENTIAL_CATEGORIES;
}

/** Data de hoje no formato do input date (aaaa-mm-dd), no fuso local. */
export function todayInputDate(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/** Converte aaaa-mm-dd (input date) para dd/mm/aa (formato salvo). Null se inválida. */
export function inputDateToStorage(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return null;
  }
  const [, year, month, day] = match;
  const date = new Date(Number(year), Number(month) - 1, Number(day));
  if (
    date.getFullYear() !== Number(year) ||
    date.getMonth() !== Number(month) - 1 ||
    date.getDate() !== Number(day)
  ) {
    return null;
  }
  return `${day}/${month}/${year.slice(-2)}`;
}

/** Converte dd/mm/aa (formato salvo) para aaaa-mm-dd (input date). */
export function storageDateToInput(value: string): string {
  const [day, month, year] = value.split('/');
  return `20${year}-${month}-${day}`;
}

export type HistorySort = 'recent' | 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc';

export interface HistoryFilters {
  query: string;
  type: TransactionType | 'all';
  category: string;
}

/** Remove acentos e normaliza caixa/espaços para busca. */
export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Filtra por busca na descrição/categoria, tipo e categoria (combináveis). */
export function filterEntries(entries: Transaction[], filters: HistoryFilters): Transaction[] {
  const query = normalizeText(filters.query);
  return entries.filter((entry) => {
    if (filters.type !== 'all' && entry.type !== filters.type) {
      return false;
    }
    if (filters.category !== 'all' && entry.category !== filters.category) {
      return false;
    }
    if (query) {
      const haystack = normalizeText(`${entry.description} ${entry.category}`);
      if (!haystack.includes(query)) {
        return false;
      }
    }
    return true;
  });
}

function storageDateValue(value: string): number {
  const [day, month, year] = value.split('/').map(Number);
  return new Date(2000 + year, month - 1, day).getTime();
}

/** Ordena o histórico; 'recent' mantém a ordem atual (mais recentes primeiro). */
export function sortEntries(entries: Transaction[], sort: HistorySort): Transaction[] {
  if (sort === 'recent') {
    return entries;
  }
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => {
      let diff = 0;
      if (sort === 'date-desc') {
        diff = storageDateValue(b.entry.date) - storageDateValue(a.entry.date);
      } else if (sort === 'date-asc') {
        diff = storageDateValue(a.entry.date) - storageDateValue(b.entry.date);
      } else if (sort === 'amount-desc') {
        diff = b.entry.amount - a.entry.amount;
      } else {
        diff = a.entry.amount - b.entry.amount;
      }
      return diff !== 0 ? diff : a.index - b.index;
    })
    .map(({ entry }) => entry);
}

export interface MonthTotals {
  key: string;
  label: string;
  income: number;
  expense: number;
  balance: number;
}

export interface CategoryChange {
  category: string;
  current: number;
  previous: number;
  delta: number;
}

export interface MonthComparison {
  current: MonthTotals;
  previous: MonthTotals;
  incomeDelta: number;
  expenseDelta: number;
  balanceDelta: number;
  /** (receitas - despesas) / receitas do mês, ou null sem receita. */
  savingsRate: number | null;
  biggestCategoryChange: CategoryChange | null;
}

export interface CategoryShare {
  category: string;
  spent: number;
  /** Percentual das despesas do mês (0-100). */
  percent: number;
}

/** Os N meses terminando no mês dado, do mais antigo ao mais recente. */
export function lastMonthKeys(endKey: string, count: number): string[] {
  const end = monthKeyToDate(endKey);
  const keys: string[] = [];
  for (let offset = count - 1; offset >= 0; offset--) {
    keys.push(getMonthKey(new Date(end.getFullYear(), end.getMonth() - offset, 1)));
  }
  return keys;
}

export function previousMonthKey(key: string): string {
  return lastMonthKeys(key, 2)[0];
}

export function monthTotals(entries: Transaction[], key: string): MonthTotals {
  const monthEntries = entriesOfMonth(entries, key);
  const income = sumByType(monthEntries, 'income');
  const expense = sumByType(monthEntries, 'expense');
  return { key, label: formatMonthLabel(key), income, expense, balance: income - expense };
}

/** Totais dos últimos N meses até o mês selecionado; meses sem dados vêm zerados. */
export function monthlyTrend(entries: Transaction[], endKey: string, count = 6): MonthTotals[] {
  return lastMonthKeys(endKey, count).map((key) => monthTotals(entries, key));
}

function spentByCategory(entries: Transaction[]): Map<string, number> {
  const spent = new Map<string, number>();
  entries.forEach((entry) => {
    if (entry.type !== 'expense') {
      return;
    }
    const category = ESSENTIAL_CATEGORIES.includes(entry.category) ? entry.category : 'Outros';
    spent.set(category, (spent.get(category) ?? 0) + entry.amount);
  });
  return spent;
}

/** Comparativo do mês selecionado com o mês anterior de calendário. */
export function compareWithPreviousMonth(
  entries: Transaction[],
  selectedKey: string
): MonthComparison {
  const current = monthTotals(entries, selectedKey);
  const previous = monthTotals(entries, previousMonthKey(selectedKey));

  const currentSpent = spentByCategory(entriesOfMonth(entries, selectedKey));
  const previousSpent = spentByCategory(entriesOfMonth(entries, previous.key));
  let biggest: CategoryChange | null = null;
  for (const category of ESSENTIAL_CATEGORIES) {
    const change: CategoryChange = {
      category,
      current: currentSpent.get(category) ?? 0,
      previous: previousSpent.get(category) ?? 0,
      delta: (currentSpent.get(category) ?? 0) - (previousSpent.get(category) ?? 0),
    };
    if (change.delta !== 0 && (!biggest || Math.abs(change.delta) > Math.abs(biggest.delta))) {
      biggest = change;
    }
  }

  return {
    current,
    previous,
    incomeDelta: current.income - previous.income,
    expenseDelta: current.expense - previous.expense,
    balanceDelta: current.balance - previous.balance,
    savingsRate: current.income > 0 ? current.balance / current.income : null,
    biggestCategoryChange: biggest,
  };
}

/** Distribuição das despesas do mês por categoria, da maior para a menor. */
export function categoryDistribution(monthEntries: Transaction[]): CategoryShare[] {
  const total = sumByType(monthEntries, 'expense');
  if (total <= 0) {
    return [];
  }
  return [...spentByCategory(monthEntries).entries()]
    .filter(([, spent]) => spent > 0)
    .map(([category, spent]) => ({ category, spent, percent: (spent / total) * 100 }))
    .sort((a, b) => b.spent - a.spent);
}
