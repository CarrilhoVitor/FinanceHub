import { Component, computed, effect, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

export type TransactionType = 'income' | 'expense';

export interface Transaction {
  id: number;
  type: TransactionType;
  description: string;
  category: string;
  amount: number;
  date: string;
}

export interface CategoryBudget {
  category: string;
  spent: number;
  limit: number | null;
  percent: number;
  remaining: number | null;
  over: boolean;
  remainingText: string;
}

const STORAGE_KEY = 'financehub-transactions';
const BUDGETS_KEY = 'financehub-budgets';
const RECENT_LIMIT = 8;

const brl = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  maximumFractionDigits: 0,
});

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

  protected readonly entries = signal<Transaction[]>(this.loadEntries());
  protected readonly budgets = signal<Record<string, number>>(this.loadBudgets());
  protected readonly totalIncome = computed(() =>
    this.entries()
      .filter((entry) => entry.type === 'income')
      .reduce((sum, entry) => sum + entry.amount, 0)
  );
  protected readonly totalExpense = computed(() =>
    this.entries()
      .filter((entry) => entry.type === 'expense')
      .reduce((sum, entry) => sum + entry.amount, 0)
  );
  protected readonly balance = computed(() => this.totalIncome() - this.totalExpense());
  protected selectedMonth = signal(this.getMonthKey(new Date()));

  /** Meses com dados, do mais antigo ao atual, sempre incluindo o mês atual. */
  protected readonly availableMonths = computed(() => {
    const keys = new Set<string>([this.getMonthKey(new Date())]);
    this.entries().forEach((entry) => keys.add(this.entryMonth(entry)));
    return [...keys].sort((a, b) => this.monthKeyToDate(a).getTime() - this.monthKeyToDate(b).getTime());
  });

  protected readonly selectedMonthLabel = computed(() =>
    this.formatMonthLabel(this.selectedMonth())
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
    this.entries().filter((entry) => this.entryMonth(entry) === this.selectedMonth())
  );

  protected readonly monthIncome = computed(() =>
    this.filteredEntriesByMonth()
      .filter((entry) => entry.type === 'income')
      .reduce((sum, entry) => sum + entry.amount, 0)
  );

  protected readonly monthExpense = computed(() =>
    this.filteredEntriesByMonth()
      .filter((entry) => entry.type === 'expense')
      .reduce((sum, entry) => sum + entry.amount, 0)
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

  protected readonly essentialCategories = [
    'Moradia',
    'Alimentação',
    'Transporte',
    'Saúde',
    'Educação',
    'Lazer',
    'Outros',
  ];

  /** Dias que faltam para o mês selecionado acabar (0 se já acabou). */
  protected readonly daysLeftInMonth = computed(() => {
    const now = new Date();
    if (this.selectedMonth() !== this.getMonthKey(now)) {
      return 0;
    }
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    return daysInMonth - now.getDate() + 1;
  });

  /** Gasto do mês selecionado por categoria, com limite e progresso do orçamento. */
  protected readonly monthCategoryBudgets = computed<CategoryBudget[]>(() => {
    const spentByCategory = new Map<string, number>(
      this.essentialCategories.map((category) => [category, 0])
    );

    this.filteredEntriesByMonth().forEach((entry) => {
      if (entry.type !== 'expense') {
        return;
      }
      const categoryKey = this.essentialCategories.includes(entry.category)
        ? entry.category
        : 'Outros';
      spentByCategory.set(categoryKey, (spentByCategory.get(categoryKey) ?? 0) + entry.amount);
    });

    const daysLeft = this.daysLeftInMonth();
    return this.essentialCategories.map((category) => {
      const spent = spentByCategory.get(category) ?? 0;
      const limit = this.budgets()[category] ?? null;
      const remaining = limit === null ? null : limit - spent;
      const over = limit !== null && spent > limit;
      return {
        category,
        spent,
        limit,
        percent: limit === null || limit <= 0 ? 0 : Math.min((spent / limit) * 100, 100),
        remaining,
        over,
        remainingText: this.buildRemainingText(limit, remaining, over, daysLeft),
      };
    });
  });

  /** Movimentações do mês selecionado, as mais recentes primeiro. */
  protected readonly recentEntries = computed(() =>
    this.filteredEntriesByMonth().slice(0, RECENT_LIMIT)
  );

  protected readonly recentTotal = computed(() => this.filteredEntriesByMonth().length);

  constructor() {
    effect(() => {
      if (typeof window === 'undefined' || !('localStorage' in window)) {
        return;
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.entries()));
    });
    effect(() => {
      if (typeof window === 'undefined' || !('localStorage' in window)) {
        return;
      }
      localStorage.setItem(BUDGETS_KEY, JSON.stringify(this.budgets()));
    });
  }

  protected addTransaction() {
    if (!this.description.trim() || !this.amount || this.amount <= 0) {
      return;
    }

    const transaction: Transaction = {
      id: Date.now(),
      type: this.type,
      description: this.description.trim(),
      category: this.category,
      amount: this.amount,
      date: new Date().toLocaleDateString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: '2-digit',
      }),
    };

    this.entries.update((current) => [transaction, ...current]);
    this.selectedMonth.set(this.getMonthKey(new Date()));
    this.description = '';
    this.amount = null;
    this.category = 'Salário';
    this.type = 'income';
  }

  protected removeTransaction(id: number) {
    this.entries.update((current) => current.filter((entry) => entry.id !== id));
  }

  protected goToPreviousMonth() {
    const months = this.availableMonths();
    const index = months.indexOf(this.selectedMonth());
    if (index > 0) {
      this.selectedMonth.set(months[index - 1]);
    }
  }

  protected goToNextMonth() {
    const months = this.availableMonths();
    const index = months.indexOf(this.selectedMonth());
    if (index >= 0 && index < months.length - 1) {
      this.selectedMonth.set(months[index + 1]);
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
    const monthLabel = this.formatMonthLabel(this.selectedMonth());
    const confirmed = typeof window !== 'undefined'
      ? window.confirm(`Tem certeza que deseja deletar todas as operações de ${monthLabel}? Esta ação não pode ser desfeita.`)
      : false;

    if (!confirmed) {
      return;
    }

    this.entries.update((current) =>
      current.filter((entry) => this.entryMonth(entry) !== this.selectedMonth())
    );
    // Se o mês apagado não tem mais dados, volta para o mês atual.
    if (!this.availableMonths().includes(this.selectedMonth())) {
      this.selectedMonth.set(this.getMonthKey(new Date()));
    }
  }

  private buildRemainingText(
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

  private getMonthKey(date: Date): string {
    return `${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getFullYear()).slice(-2)}`;
  }

  private monthKeyToDate(key: string): Date {
    const [month, year] = key.split('/');
    return new Date(2000 + Number(year), Number(month) - 1, 1);
  }

  private formatMonthLabel(key: string): string {
    const months = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    const [month, year] = key.split('/');
    return `${months[Number(month) - 1]}/${year}`;
  }

  private entryMonth(entry: Transaction): string {
    const [day, month, year] = entry.date.split('/');
    return `${month}/${year}`;
  }

  private loadEntries(): Transaction[] {
    try {
      if (typeof window === 'undefined' || !('localStorage' in window)) {
        return [];
      }
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved ? (JSON.parse(saved) as Transaction[]) : [];
    } catch {
      return [];
    }
  }

  private loadBudgets(): Record<string, number> {
    try {
      if (typeof window === 'undefined' || !('localStorage' in window)) {
        return {};
      }
      const saved = localStorage.getItem(BUDGETS_KEY);
      if (!saved) {
        return {};
      }
      const parsed = JSON.parse(saved) as Record<string, unknown>;
      const budgets: Record<string, number> = {};
      for (const [category, value] of Object.entries(parsed)) {
        if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
          budgets[category] = value;
        }
      }
      return budgets;
    } catch {
      return {};
    }
  }
}
