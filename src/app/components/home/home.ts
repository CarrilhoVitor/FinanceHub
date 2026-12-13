import { Component, computed, effect, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  BUDGETS_KEY,
  LAST_BACKUP_KEY,
  TRANSACTIONS_KEY,
  Transaction,
  TransactionType,
  createBackup,
  parseBackup,
  parseBudgets,
  parseTransactions,
  quarantine,
  shouldRemindBackup,
} from '../../finance/finance-data';
import {
  CategoryBudget,
  ESSENTIAL_CATEGORIES,
  HistorySort,
  availableMonths,
  categoriesForType,
  categoryBudgets,
  categoryDistribution,
  compareWithPreviousMonth,
  daysLeftInMonth,
  entriesOfMonth,
  entryMonth,
  filterEntries,
  formatMonthLabel,
  getMonthKey,
  inputDateToStorage,
  buildSeries,
  futureSeriesEntries,
  isFutureEntry,
  monthlyTrend,
  sortEntries,
  storageDateToInput,
  sumByType,
  todayInputDate,
} from '../../finance/finance-logic';
import { StatementRow, exportCsv, parseStatement } from '../../finance/finance-csv';

export type { Transaction, TransactionType } from '../../finance/finance-data';
export type { CategoryBudget } from '../../finance/finance-logic';

const RECENT_LIMIT = 8;

interface InitialData {
  entries: Transaction[];
  budgets: Record<string, number>;
  lastBackupAt: string | null;
  warning: string | null;
}

function browserStorage(): Storage | null {
  if (typeof window === 'undefined' || !('localStorage' in window)) {
    return null;
  }
  return window.localStorage;
}

/**
 * Carrega os dados salvos validando o formato. Conteúdo corrompido ou itens
 * inválidos são preservados em quarentena antes de qualquer sobrescrita.
 */
function loadInitialData(): InitialData {
  const storage = browserStorage();
  if (!storage) {
    return { entries: [], budgets: {}, lastBackupAt: null, warning: null };
  }

  const rawTransactions = storage.getItem(TRANSACTIONS_KEY);
  const transactions = parseTransactions(rawTransactions);
  if (rawTransactions && (transactions.corrupted || transactions.dropped > 0)) {
    quarantine(storage, TRANSACTIONS_KEY, rawTransactions);
  }

  const rawBudgets = storage.getItem(BUDGETS_KEY);
  const budgets = parseBudgets(rawBudgets);
  if (rawBudgets && (budgets.corrupted || budgets.dropped > 0)) {
    quarantine(storage, BUDGETS_KEY, rawBudgets);
  }

  const warnings: string[] = [];
  if (transactions.corrupted) {
    warnings.push('Os dados salvos estavam corrompidos e foram preservados numa cópia de segurança no navegador.');
  } else if (transactions.dropped > 0) {
    warnings.push(`${transactions.dropped} movimentação(ões) em formato inválido foram ignoradas e preservadas numa cópia de segurança.`);
  }
  if (budgets.corrupted || budgets.dropped > 0) {
    warnings.push('Alguns limites de orçamento salvos estavam inválidos e foram ignorados.');
  }

  return {
    entries: transactions.entries,
    budgets: budgets.budgets,
    lastBackupAt: storage.getItem(LAST_BACKUP_KEY),
    warning: warnings.length ? warnings.join(' ') : null,
  };
}

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './home.html',
  styleUrls: ['./home.scss'],
})
export class Home {
  protected description = '';
  protected amount: number | null = null;
  protected category = 'Salário';
  protected type: TransactionType = 'income';
  protected date = todayInputDate();
  protected editingId: number | null = null;
  protected repetition: 'none' | 'recurring' | 'installment' = 'none';
  protected repeatCount = 12;
  protected editScope: 'one' | 'series' = 'one';
  protected readonly lastDeleted = signal<{ entries: Transaction[]; index: number } | null>(null);
  protected readonly pendingSeriesDelete = signal<Transaction | null>(null);
  private undoTimer: ReturnType<typeof setTimeout> | null = null;

  protected readonly searchQuery = signal('');
  protected readonly filterType = signal<TransactionType | 'all'>('all');
  protected readonly filterCategory = signal('all');
  protected readonly sortOrder = signal<HistorySort>('recent');
  protected readonly showAllHistory = signal(false);

  protected get formCategories(): string[] {
    return categoriesForType(this.type);
  }

  private readonly initial = loadInitialData();
  protected readonly entries = signal<Transaction[]>(this.initial.entries);
  protected readonly budgets = signal<Record<string, number>>(this.initial.budgets);
  protected readonly lastBackupAt = signal<string | null>(this.initial.lastBackupAt);
  protected readonly dataWarning = signal<string | null>(this.initial.warning);
  protected readonly backupMessage = signal<string | null>(null);
  protected readonly importPreview = signal<(StatementRow & { include: boolean })[] | null>(null);
  protected readonly importMessage = signal<string | null>(null);

  protected readonly backupReminder = computed(() =>
    shouldRemindBackup(this.entries().length, this.lastBackupAt())
  );

  protected readonly lastBackupLabel = computed(() => {
    const last = this.lastBackupAt();
    if (!last) {
      return 'Nenhum backup feito ainda.';
    }
    const date = new Date(last);
    return Number.isFinite(date.getTime())
      ? `Último backup em ${date.toLocaleDateString('pt-BR')}.`
      : 'Nenhum backup feito ainda.';
  });

  protected readonly totalIncome = computed(() => sumByType(this.entries(), 'income'));
  protected readonly totalExpense = computed(() => sumByType(this.entries(), 'expense'));
  protected readonly balance = computed(() => this.totalIncome() - this.totalExpense());
  protected selectedMonth = signal(getMonthKey(new Date()));

  protected readonly availableMonths = computed(() => availableMonths(this.entries()));

  protected readonly selectedMonthLabel = computed(() =>
    formatMonthLabel(this.selectedMonth())
  );

  protected readonly canGoPreviousMonth = computed(() => {
    const months = this.availableMonths();
    return months.indexOf(this.selectedMonth()) > 0;
  });

  protected readonly canGoNextMonth = computed(() => {
    const months = this.availableMonths();
    const index = months.indexOf(this.selectedMonth());
    return index >= 0 && index < months.length - 1;
  });

  protected readonly filteredEntriesByMonth = computed(() =>
    entriesOfMonth(this.entries(), this.selectedMonth())
  );

  protected readonly monthIncome = computed(() =>
    sumByType(this.filteredEntriesByMonth(), 'income')
  );

  protected readonly monthExpense = computed(() =>
    sumByType(this.filteredEntriesByMonth(), 'expense')
  );

  protected readonly monthBalance = computed(() => this.monthIncome() - this.monthExpense());

  protected readonly monthChartBackground = computed(() => {
    const income = this.monthIncome();
    const expense = this.monthExpense();

    if (income === 0 && expense === 0) {
      return 'linear-gradient(180deg, #0f1b2b, #08101f)';
    }

    const expensePercent = Math.round((expense / Math.max(income + expense, 1)) * 100);
    const incomePercent = 100 - expensePercent;
    return `conic-gradient(#79d5ae 0 ${incomePercent}%, #ff8a66 ${incomePercent}% 100%)`;
  });

  protected readonly essentialCategories = ESSENTIAL_CATEGORIES;

  protected readonly daysLeftInMonth = computed(() =>
    daysLeftInMonth(this.selectedMonth())
  );

  protected readonly monthCategoryBudgets = computed<CategoryBudget[]>(() =>
    categoryBudgets(this.filteredEntriesByMonth(), this.budgets(), this.daysLeftInMonth())
  );

  /** Categorias presentes no mês selecionado, para o filtro do histórico. */
  protected readonly historyCategories = computed(() =>
    [...new Set(this.filteredEntriesByMonth().map((entry) => entry.category))].sort((a, b) =>
      a.localeCompare(b, 'pt-BR')
    )
  );

  protected readonly hasActiveFilters = computed(
    () =>
      this.searchQuery().trim() !== '' ||
      this.filterType() !== 'all' ||
      this.filterCategory() !== 'all' ||
      this.sortOrder() !== 'recent'
  );

  /** Histórico do mês já filtrado e ordenado. */
  protected readonly filteredHistory = computed(() =>
    sortEntries(
      filterEntries(this.filteredEntriesByMonth(), {
        query: this.searchQuery(),
        type: this.filterType(),
        category: this.filterCategory(),
      }),
      this.sortOrder()
    )
  );

  protected readonly visibleEntries = computed(() =>
    this.showAllHistory()
      ? this.filteredHistory()
      : this.filteredHistory().slice(0, RECENT_LIMIT)
  );

  protected readonly filteredTotal = computed(() => this.filteredHistory().length);
  protected readonly recentTotal = computed(() => this.filteredEntriesByMonth().length);

  /** Evolução dos 6 meses até o selecionado, com altura das barras em %. */
  protected readonly reportTrend = computed(() => {
    const trend = monthlyTrend(this.entries(), this.selectedMonth(), 6);
    const max = Math.max(...trend.flatMap((month) => [month.income, month.expense]), 1);
    return trend.map((month) => ({
      ...month,
      incomeHeight: Math.round((month.income / max) * 100),
      expenseHeight: Math.round((month.expense / max) * 100),
      selected: month.key === this.selectedMonth(),
    }));
  });

  protected readonly monthComparison = computed(() =>
    compareWithPreviousMonth(this.entries(), this.selectedMonth())
  );

  protected readonly categoryShares = computed(() =>
    categoryDistribution(this.filteredEntriesByMonth())
  );

  protected clearFilters() {
    this.searchQuery.set('');
    this.filterType.set('all');
    this.filterCategory.set('all');
    this.sortOrder.set('recent');
    this.showAllHistory.set(false);
  }

  protected toggleShowAllHistory() {
    this.showAllHistory.update((current) => !current);
  }

  constructor() {
    effect(() => {
      browserStorage()?.setItem(TRANSACTIONS_KEY, JSON.stringify(this.entries()));
    });
    effect(() => {
      browserStorage()?.setItem(BUDGETS_KEY, JSON.stringify(this.budgets()));
    });
  }

  protected setType(type: TransactionType) {
    this.type = type;
    if (!categoriesForType(type).includes(this.category)) {
      this.category = categoriesForType(type)[0];
    }
  }

  protected addTransaction() {
    const storageDate = inputDateToStorage(this.date);
    if (!this.description.trim() || !this.amount || this.amount <= 0 || !storageDate) {
      return;
    }
    if (!categoriesForType(this.type).includes(this.category)) {
      return;
    }

    if (this.editingId !== null) {
      const editingId = this.editingId;
      const editing = this.entries().find((entry) => entry.id === editingId);
      const applyToSeries =
        this.editScope === 'series' && editing?.seriesId !== undefined;
      this.entries.update((current) =>
        current.map((entry) => {
          if (entry.id === editingId) {
            return {
              ...entry,
              type: this.type,
              description: this.description.trim(),
              category: this.category,
              amount: this.amount as number,
              date: storageDate,
            };
          }
          if (applyToSeries && entry.seriesId === editing?.seriesId) {
            // Na série toda mudam descrição, categoria, tipo e valor;
            // a data de cada ocorrência é mantida.
            return {
              ...entry,
              type: this.type,
              description:
                entry.seriesKind === 'installment' && entry.installmentTotal
                  ? `${this.description.trim().replace(/ \(\d+\/\d+\)$/, '')} (${entry.installmentCurrent}/${entry.installmentTotal})`
                  : this.description.trim(),
              category: this.category,
              amount: this.amount as number,
            };
          }
          return entry;
        })
      );
    } else if (this.repetition !== 'none') {
      const count = Math.min(60, Math.max(2, Math.round(this.repeatCount) || 2));
      const series = buildSeries(
        {
          type: this.type,
          description: this.description.trim(),
          category: this.category,
          amount: this.amount,
          date: storageDate,
        },
        this.repetition,
        count,
        Date.now()
      );
      this.entries.update((current) => [...series, ...current]);
    } else {
      const transaction: Transaction = {
        id: Date.now(),
        type: this.type,
        description: this.description.trim(),
        category: this.category,
        amount: this.amount,
        date: storageDate,
      };
      this.entries.update((current) => [transaction, ...current]);
    }

    this.selectedMonth.set(entryMonth({ date: storageDate } as Transaction));
    this.resetForm();
  }

  protected get editingSeries(): boolean {
    if (this.editingId === null) {
      return false;
    }
    return this.entries().some(
      (entry) => entry.id === this.editingId && entry.seriesId !== undefined
    );
  }

  protected isPlanned(entry: Transaction): boolean {
    return isFutureEntry(entry, inputDateToStorage(todayInputDate()) ?? '');
  }

  protected seriesLabel(entry: Transaction): string | null {
    if (entry.seriesKind === 'installment' && entry.installmentTotal) {
      return `Parcela ${entry.installmentCurrent}/${entry.installmentTotal}`;
    }
    if (entry.seriesKind === 'recurring') {
      return 'Recorrente';
    }
    return null;
  }

  protected startEdit(entry: Transaction) {
    this.editingId = entry.id;
    this.editScope = 'one';
    this.description = entry.description;
    this.amount = entry.amount;
    this.type = entry.type;
    this.category = categoriesForType(entry.type).includes(entry.category)
      ? entry.category
      : 'Outros';
    this.date = storageDateToInput(entry.date);
    document
      .getElementById('transaction-form')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  protected cancelEdit() {
    this.resetForm();
  }

  private resetForm() {
    this.editingId = null;
    this.repetition = 'none';
    this.repeatCount = 12;
    this.editScope = 'one';
    this.description = '';
    this.amount = null;
    this.category = 'Salário';
    this.type = 'income';
    this.date = todayInputDate();
  }

  protected removeTransaction(id: number) {
    const entry = this.entries().find((item) => item.id === id);
    if (!entry) {
      return;
    }
    if (entry.seriesId !== undefined) {
      // Série: pergunta o escopo antes de remover.
      this.pendingSeriesDelete.set(entry);
      return;
    }
    this.deleteEntries([entry]);
  }

  protected confirmSeriesDelete(scope: 'one' | 'future') {
    const entry = this.pendingSeriesDelete();
    this.pendingSeriesDelete.set(null);
    if (!entry) {
      return;
    }
    if (scope === 'one') {
      this.deleteEntries([entry]);
      return;
    }
    const today = inputDateToStorage(todayInputDate()) ?? '';
    const future = futureSeriesEntries(this.entries(), entry, today);
    // Excluir a série remove só as ocorrências futuras; as já
    // realizadas ficam. Se esta também é futura, ela sai junto.
    const toDelete = future.length ? future : [entry];
    this.deleteEntries(toDelete);
  }

  protected cancelSeriesDelete() {
    this.pendingSeriesDelete.set(null);
  }

  private deleteEntries(toDelete: Transaction[]) {
    const ids = new Set(toDelete.map((entry) => entry.id));
    const index = this.entries().findIndex((entry) => ids.has(entry.id));
    this.entries.update((current) => current.filter((item) => !ids.has(item.id)));
    if (this.editingId !== null && ids.has(this.editingId)) {
      this.resetForm();
    }
    this.lastDeleted.set({ entries: toDelete, index: Math.max(index, 0) });
    if (this.undoTimer) {
      clearTimeout(this.undoTimer);
    }
    this.undoTimer = setTimeout(() => this.lastDeleted.set(null), 8000);
  }

  protected undoDelete() {
    const deleted = this.lastDeleted();
    if (!deleted) {
      return;
    }
    this.entries.update((current) => {
      const next = [...current];
      next.splice(Math.min(deleted.index, next.length), 0, ...deleted.entries);
      return next;
    });
    this.lastDeleted.set(null);
    if (this.undoTimer) {
      clearTimeout(this.undoTimer);
      this.undoTimer = null;
    }
  }

  protected goToPreviousMonth() {
    const months = this.availableMonths();
    const index = months.indexOf(this.selectedMonth());
    if (index > 0) {
      this.selectedMonth.set(months[index - 1]);
      this.showAllHistory.set(false);
    }
  }

  protected goToNextMonth() {
    const months = this.availableMonths();
    const index = months.indexOf(this.selectedMonth());
    if (index >= 0 && index < months.length - 1) {
      this.selectedMonth.set(months[index + 1]);
      this.showAllHistory.set(false);
    }
  }

  /** Define o limite mensal de uma categoria; valor vazio ou inválido remove o limite. */
  protected setBudget(category: string, value: number) {
    this.budgets.update((current) => {
      const next = { ...current };
      if (!Number.isFinite(value) || value <= 0) {
        delete next[category];
      } else {
        next[category] = Math.round(value);
      }
      return next;
    });
  }

  protected deleteMonthEntries() {
    const monthLabel = formatMonthLabel(this.selectedMonth());
    const confirmed = typeof window !== 'undefined'
      ? window.confirm(`Tem certeza que deseja deletar todas as operações de ${monthLabel}? Esta ação não pode ser desfeita.`)
      : false;

    if (!confirmed) {
      return;
    }

    this.entries.update((current) =>
      current.filter((entry) => entryMonth(entry) !== this.selectedMonth())
    );
    // Se o mês apagado não tem mais dados, volta para o mês atual.
    if (!this.availableMonths().includes(this.selectedMonth())) {
      this.selectedMonth.set(getMonthKey(new Date()));
    }
  }

  protected categoriesOf(type: TransactionType): string[] {
    return categoriesForType(type);
  }

  /** Lê o extrato CSV e monta a prévia, sem salvar nada ainda. */
  protected async previewStatement(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) {
      return;
    }
    try {
      const { rows, skipped } = parseStatement(await file.text(), this.entries());
      if (!rows.length) {
        this.importMessage.set('Nenhuma movimentação válida encontrada neste arquivo.');
        this.importPreview.set(null);
        return;
      }
      this.importPreview.set(rows.map((row) => ({ ...row, include: !row.duplicate })));
      const duplicates = rows.filter((row) => row.duplicate).length;
      this.importMessage.set(
        `${rows.length} movimentação(ões) encontradas` +
          (duplicates ? `, ${duplicates} duplicada(s) desmarcada(s)` : '') +
          (skipped ? `, ${skipped} linha(s) ignorada(s)` : '') +
          '. Confira e confirme a importação.'
      );
    } catch (error) {
      this.importPreview.set(null);
      this.importMessage.set(
        error instanceof Error ? error.message : 'Não foi possível ler este arquivo.'
      );
    }
  }

  protected confirmImport() {
    const preview = this.importPreview();
    if (!preview) {
      return;
    }
    const selected = preview.filter((row) => row.include);
    if (!selected.length) {
      this.importMessage.set('Nenhuma movimentação selecionada para importar.');
      return;
    }
    const baseId = Date.now();
    const imported: Transaction[] = selected.map((row, index) => ({
      id: baseId + index,
      type: row.type,
      description: row.description,
      category: row.category,
      amount: row.amount,
      date: row.date,
    }));
    this.entries.update((current) => [...imported, ...current]);
    this.selectedMonth.set(entryMonth(imported[0]));
    this.importPreview.set(null);
    this.importMessage.set(`${imported.length} movimentação(ões) importadas com sucesso.`);
  }

  protected cancelImport() {
    this.importPreview.set(null);
    this.importMessage.set(null);
  }

  /** Exporta as movimentações em CSV (mês selecionado ou todas). */
  protected exportStatementCsv(scope: 'month' | 'all') {
    const entries = scope === 'month' ? this.filteredEntriesByMonth() : this.entries();
    if (!entries.length) {
      this.importMessage.set('Não há movimentações para exportar.');
      return;
    }
    const blob = new Blob([exportCsv(entries)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download =
      scope === 'month'
        ? `financehub-${this.selectedMonth().replace('/', '-')}.csv`
        : 'financehub-todas.csv';
    link.click();
    URL.revokeObjectURL(url);
    this.importMessage.set(`${entries.length} movimentação(ões) exportadas em CSV.`);
  }

  /** Baixa um arquivo .json com todas as movimentações e orçamentos. */
  protected exportBackup() {
    const backup = createBackup(this.entries(), this.budgets());
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `financehub-backup-${backup.exportedAt.slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);

    this.lastBackupAt.set(backup.exportedAt);
    browserStorage()?.setItem(LAST_BACKUP_KEY, backup.exportedAt);
    this.backupMessage.set('Backup exportado. Guarde o arquivo num lugar seguro.');
  }

  /** Importa um backup validando o arquivo inteiro antes de substituir os dados. */
  protected async importBackup(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) {
      return;
    }

    try {
      const restored = parseBackup(await file.text());
      const confirmed = window.confirm(
        `Importar ${restored.transactions.length} movimentação(ões) e ${Object.keys(restored.budgets).length} limite(s) de orçamento? ` +
        'Isso substitui os dados atuais deste navegador.'
      );
      if (!confirmed) {
        return;
      }
      this.entries.set(restored.transactions);
      this.budgets.set(restored.budgets);
      this.selectedMonth.set(getMonthKey(new Date()));
      this.dataWarning.set(null);
      this.backupMessage.set('Backup importado com sucesso.');
    } catch (error) {
      this.backupMessage.set(
        error instanceof Error ? error.message : 'Não foi possível importar este arquivo.'
      );
    }
  }
}
