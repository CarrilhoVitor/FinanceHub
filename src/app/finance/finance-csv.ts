import { Transaction, TransactionType } from './finance-data';
import { categoriesForType, normalizeText } from './finance-logic';

/**
 * Importação de extrato CSV (bancos brasileiros, ex.: Inter) e exportação
 * das movimentações em CSV que abre direto no Excel/Sheets em pt-BR.
 */

export interface StatementRow {
  /** Data no formato de armazenamento dd/mm/aa. */
  date: string;
  description: string;
  category: string;
  type: TransactionType;
  amount: number;
  /** Já existe uma movimentação igual (mesma data, valor e descrição). */
  duplicate: boolean;
}

export interface ParsedStatement {
  rows: StatementRow[];
  /** Linhas ignoradas por não terem data/valor/descritivo válidos. */
  skipped: number;
}

/** Divide o texto CSV em linhas de campos, respeitando aspas. */
export function parseCsvRows(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0)
    ? ';'
    : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const char = clean[i];
    if (inQuotes) {
      if (char === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && clean[i + 1] === '\n') {
        i++;
      }
      row.push(field.trim());
      field = '';
      if (row.some((cell) => cell !== '')) {
        rows.push(row);
      }
      row = [];
    } else {
      field += char;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell !== '')) {
    rows.push(row);
  }
  return rows;
}

/** Interpreta valor em pt-BR ("1.234,56", "-50,00", "R$ 50,00") ou decimal simples. */
export function parseAmount(raw: string): number | null {
  const cleaned = raw.replace(/[R$\s]/g, '').replace(/^\+/, '');
  if (!cleaned) {
    return null;
  }
  const normalized = cleaned.includes(',')
    ? cleaned.replace(/\./g, '').replace(',', '.')
    : cleaned;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

/** Converte dd/mm/aaaa, dd/mm/aa ou aaaa-mm-dd para dd/mm/aa. */
export function parseStatementDate(raw: string): string | null {
  const value = raw.trim();
  const br = /^(\d{2})\/(\d{2})\/(\d{2}|\d{4})$/.exec(value);
  if (br) {
    const [, day, month, year] = br;
    return `${day}/${month}/${year.slice(-2)}`;
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (iso) {
    const [, year, month, day] = iso;
    return `${day}/${month}/${year.slice(-2)}`;
  }
  return null;
}

const CATEGORY_KEYWORDS: [string, string[]][] = [
  ['Alimentação', ['mercado', 'supermercado', 'ifood', 'restaurante', 'padaria', 'lanchonete', 'acougue', 'hortifruti']],
  ['Transporte', ['uber', '99app', '99 ', 'posto', 'combustivel', 'gasolina', 'onibus', 'metro', 'estacionamento', 'pedagio']],
  ['Moradia', ['aluguel', 'condominio', 'energia', 'eletrica', 'agua', 'internet', 'telefone', 'gas']],
  ['Saúde', ['farmacia', 'drogaria', 'medico', 'clinica', 'hospital', 'plano de saude', 'dentista']],
  ['Educação', ['curso', 'escola', 'faculdade', 'universidade', 'livraria', 'udemy', 'alura']],
  ['Lazer', ['netflix', 'spotify', 'cinema', 'steam', 'playstation', 'xbox', 'amazon prime', 'hbo', 'disney']],
];

/** Sugere a categoria pela descrição; receita de salário vira Salário. */
export function suggestCategory(description: string, type: TransactionType): string {
  const text = normalizeText(description);
  if (type === 'income') {
    return text.includes('salario') || text.includes('folha') ? 'Salário' : 'Outros';
  }
  for (const [category, keywords] of CATEGORY_KEYWORDS) {
    if (keywords.some((keyword) => text.includes(keyword))) {
      return category;
    }
  }
  return 'Outros';
}

function findColumn(header: string[], names: string[]): number {
  return header.findIndex((cell) => names.includes(normalizeText(cell)));
}

function dedupeKey(date: string, amount: number, description: string): string {
  return `${date}|${amount.toFixed(2)}|${normalizeText(description)}`;
}

/**
 * Interpreta o extrato: detecta as colunas de data, descrição e valor
 * (formatos do Inter e genéricos), classifica receita/despesa pelo sinal,
 * sugere categoria e marca duplicadas contra as movimentações existentes
 * e dentro do próprio arquivo.
 */
export function parseStatement(text: string, existing: Transaction[]): ParsedStatement {
  const table = parseCsvRows(text);
  if (table.length < 2) {
    return { rows: [], skipped: 0 };
  }

  const header = table[0];
  const dateColumn = findColumn(header, ['data', 'data lancamento', 'data de lancamento', 'date']);
  const amountColumn = findColumn(header, ['valor', 'amount', 'valor (r$)']);
  const descriptionColumns = [
    findColumn(header, ['historico', 'lancamento', 'titulo', 'detalhe']),
    findColumn(header, ['descricao', 'description']),
  ].filter((index) => index >= 0);
  const categoryColumn = findColumn(header, ['categoria', 'category']);

  if (dateColumn < 0 || amountColumn < 0 || descriptionColumns.length === 0) {
    throw new Error(
      'Não reconheci as colunas deste CSV. Ele precisa ter data, descrição e valor (como o extrato do Inter).'
    );
  }

  const seen = new Set(
    existing.map((entry) =>
      dedupeKey(entry.date, entry.type === 'expense' ? -entry.amount : entry.amount, entry.description)
    )
  );

  const rows: StatementRow[] = [];
  let skipped = 0;

  for (const cells of table.slice(1)) {
    const date = parseStatementDate(cells[dateColumn] ?? '');
    const signedAmount = parseAmount(cells[amountColumn] ?? '');
    const description = descriptionColumns
      .map((index) => cells[index] ?? '')
      .filter(Boolean)
      .join(' - ')
      .trim();

    if (!date || signedAmount === null || signedAmount === 0 || !description) {
      skipped++;
      continue;
    }
    if (normalizeText(description).startsWith('saldo')) {
      skipped++;
      continue;
    }

    const type: TransactionType = signedAmount > 0 ? 'income' : 'expense';
    const amount = Math.abs(signedAmount);
    const fileCategory = categoryColumn >= 0 ? (cells[categoryColumn] ?? '').trim() : '';
    const category = categoriesForType(type).includes(fileCategory)
      ? fileCategory
      : suggestCategory(description, type);

    const key = dedupeKey(date, signedAmount, description);
    const duplicate = seen.has(key);
    seen.add(key);

    rows.push({ date, description, category, type, amount, duplicate });
  }

  return { rows, skipped };
}

function csvField(value: string): string {
  return /[";\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function formatAmountPtBr(value: number): string {
  return value.toFixed(2).replace('.', ',');
}

/**
 * Exporta em CSV pt-BR (ponto e vírgula, vírgula decimal, valor com sinal).
 * Reimportar este arquivo reproduz as mesmas movimentações.
 */
export function exportCsv(entries: Transaction[]): string {
  const lines = ['Data;Descrição;Categoria;Tipo;Valor'];
  for (const entry of entries) {
    const [day, month, year] = entry.date.split('/');
    const signed = entry.type === 'expense' ? -entry.amount : entry.amount;
    lines.push(
      [
        `${day}/${month}/20${year}`,
        csvField(entry.description),
        csvField(entry.category),
        entry.type === 'income' ? 'Receita' : 'Despesa',
        formatAmountPtBr(signed),
      ].join(';')
    );
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
