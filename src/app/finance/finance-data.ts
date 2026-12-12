export type TransactionType = 'income' | 'expense';

export interface Transaction {
  id: number;
  type: TransactionType;
  description: string;
  category: string;
  amount: number;
  /** Data no formato dd/mm/aa, como já era salvo nas versões anteriores. */
  date: string;
  /** Agrupa ocorrências de uma recorrência ou de um parcelamento. */
  seriesId?: number;
  seriesKind?: 'recurring' | 'installment';
  /** Posição da parcela na série (1-based) e total de parcelas. */
  installmentCurrent?: number;
  installmentTotal?: number;
}

export const TRANSACTIONS_KEY = 'financehub-transactions';
export const BUDGETS_KEY = 'financehub-budgets';
export const LAST_BACKUP_KEY = 'financehub-last-backup';
export const BACKUP_VERSION = 1;
/** Depois de quantos dias sem backup o app volta a lembrar. */
export const BACKUP_REMINDER_DAYS = 30;

export interface ParsedTransactions {
  entries: Transaction[];
  /** Itens descartados por estarem fora do formato esperado. */
  dropped: number;
  /** O conteúdo salvo não era um JSON válido de lista de transações. */
  corrupted: boolean;
}

export interface ParsedBudgets {
  budgets: Record<string, number>;
  dropped: number;
  corrupted: boolean;
}

export interface FinanceBackup {
  app: 'FinanceHub';
  version: number;
  exportedAt: string;
  transactions: Transaction[];
  budgets: Record<string, number>;
}

const DATE_PATTERN = /^(\d{2})\/(\d{2})\/(\d{2})$/;

/** Valida um item qualquer e devolve a transação normalizada, ou null se inválido. */
export function validateTransaction(value: unknown): Transaction | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const item = value as Record<string, unknown>;
  const { id, type, description, category, amount, date } = item;

  if (typeof id !== 'number' || !Number.isFinite(id)) {
    return null;
  }
  if (type !== 'income' && type !== 'expense') {
    return null;
  }
  if (typeof description !== 'string' || !description.trim()) {
    return null;
  }
  if (typeof category !== 'string' || !category.trim()) {
    return null;
  }
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
    return null;
  }
  if (typeof date !== 'string' || !isValidDate(date)) {
    return null;
  }
  const transaction: Transaction = {
    id,
    type,
    description: description.trim(),
    category: category.trim(),
    amount,
    date,
  };
  // Campos de série são opcionais: só entram se estiverem bem formados,
  // para dados antigos (sem série) continuarem carregando normalmente.
  const { seriesId, seriesKind, installmentCurrent, installmentTotal } = item;
  if (typeof seriesId === 'number' && Number.isFinite(seriesId)) {
    transaction.seriesId = seriesId;
  }
  if (seriesKind === 'recurring' || seriesKind === 'installment') {
    transaction.seriesKind = seriesKind;
  }
  if (
    typeof installmentCurrent === 'number' &&
    typeof installmentTotal === 'number' &&
    Number.isInteger(installmentCurrent) &&
    Number.isInteger(installmentTotal) &&
    installmentCurrent >= 1 &&
    installmentTotal >= installmentCurrent
  ) {
    transaction.installmentCurrent = installmentCurrent;
    transaction.installmentTotal = installmentTotal;
  }
  return transaction;
}

function isValidDate(date: string): boolean {
  const match = DATE_PATTERN.exec(date);
  if (!match) {
    return false;
  }
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = 2000 + Number(match[3]);
  if (month < 1 || month > 12 || day < 1) {
    return false;
  }
  const daysInMonth = new Date(year, month, 0).getDate();
  return day <= daysInMonth;
}

/** Interpreta o conteúdo salvo das transações, descartando só os itens inválidos. */
export function parseTransactions(raw: string | null): ParsedTransactions {
  if (raw === null || raw === '') {
    return { entries: [], dropped: 0, corrupted: false };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { entries: [], dropped: 0, corrupted: true };
  }
  if (!Array.isArray(parsed)) {
    return { entries: [], dropped: 0, corrupted: true };
  }
  const entries: Transaction[] = [];
  let dropped = 0;
  for (const item of parsed) {
    const transaction = validateTransaction(item);
    if (transaction) {
      entries.push(transaction);
    } else {
      dropped++;
    }
  }
  return { entries, dropped, corrupted: false };
}

/** Interpreta o conteúdo salvo dos orçamentos, descartando só os limites inválidos. */
export function parseBudgets(raw: string | null): ParsedBudgets {
  if (raw === null || raw === '') {
    return { budgets: {}, dropped: 0, corrupted: false };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { budgets: {}, dropped: 0, corrupted: true };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { budgets: {}, dropped: 0, corrupted: true };
  }
  const budgets: Record<string, number> = {};
  let dropped = 0;
  for (const [category, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      budgets[category] = value;
    } else {
      dropped++;
    }
  }
  return { budgets, dropped, corrupted: false };
}

/**
 * Preserva o conteúdo original numa chave de quarentena antes que ele seja
 * sobrescrito, para nenhum dado sumir silenciosamente.
 */
export function quarantine(storage: Storage, key: string, raw: string): void {
  try {
    storage.setItem(`${key}-corrompido`, raw);
  } catch {
    // Sem espaço ou sem permissão: seguir sem quarentena é melhor que travar o app.
  }
}

export function createBackup(
  transactions: Transaction[],
  budgets: Record<string, number>,
  exportedAt: Date = new Date()
): FinanceBackup {
  return {
    app: 'FinanceHub',
    version: BACKUP_VERSION,
    exportedAt: exportedAt.toISOString(),
    transactions,
    budgets,
  };
}

/**
 * Valida um arquivo de backup inteiro antes de qualquer substituição.
 * Lança Error com mensagem amigável se o arquivo não for um backup válido.
 */
export function parseBackup(text: string): { transactions: Transaction[]; budgets: Record<string, number> } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Este arquivo não é um backup válido do FinanceHub.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Este arquivo não é um backup válido do FinanceHub.');
  }
  const backup = parsed as Record<string, unknown>;
  if (backup['app'] !== 'FinanceHub' || typeof backup['version'] !== 'number') {
    throw new Error('Este arquivo não é um backup válido do FinanceHub.');
  }
  if (backup['version'] > BACKUP_VERSION) {
    throw new Error('Este backup foi feito numa versão mais nova do FinanceHub.');
  }
  if (!Array.isArray(backup['transactions'])) {
    throw new Error('O backup está sem a lista de movimentações.');
  }
  const transactions: Transaction[] = [];
  for (const item of backup['transactions']) {
    const transaction = validateTransaction(item);
    if (!transaction) {
      throw new Error('O backup tem uma movimentação em formato inválido.');
    }
    transactions.push(transaction);
  }
  const rawBudgets = backup['budgets'] ?? {};
  if (typeof rawBudgets !== 'object' || rawBudgets === null || Array.isArray(rawBudgets)) {
    throw new Error('O backup tem orçamentos em formato inválido.');
  }
  const budgets: Record<string, number> = {};
  for (const [category, value] of Object.entries(rawBudgets as Record<string, unknown>)) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw new Error('O backup tem um limite de orçamento inválido.');
    }
    budgets[category] = value;
  }
  return { transactions, budgets };
}

/** Lembra de fazer backup se há dados e o último backup é antigo (ou nunca houve). */
export function shouldRemindBackup(
  transactionCount: number,
  lastBackupAt: string | null,
  now: Date = new Date()
): boolean {
  if (transactionCount === 0) {
    return false;
  }
  if (!lastBackupAt) {
    return true;
  }
  const last = new Date(lastBackupAt).getTime();
  if (!Number.isFinite(last)) {
    return true;
  }
  const elapsedDays = (now.getTime() - last) / (24 * 60 * 60 * 1000);
  return elapsedDays >= BACKUP_REMINDER_DAYS;
}
