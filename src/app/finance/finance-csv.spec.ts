import { Transaction } from './finance-data';
import {
  exportCsv,
  parseAmount,
  parseStatement,
  parseStatementDate,
  suggestCategory,
} from './finance-csv';

const interStatement = [
  'Data Lançamento;Histórico;Descrição;Valor;Saldo',
  '01/12/2026;Pix recebido;Empresa XYZ;5.000,00;5.000,00',
  '02/12/2026;Compra no débito;Supermercado Bom Preço;-350,75;4.649,25',
  '03/12/2026;Pagamento;Uber;-25,90;4.623,35',
  '03/12/2026;Pagamento;Uber;-25,90;4.597,45',
  '04/12/2026;Saldo do dia;;0,00;4.597,45',
].join('\n');

describe('parseAmount e parseStatementDate', () => {
  it('interpreta valores pt-BR e decimais', () => {
    expect(parseAmount('1.234,56')).toBe(1234.56);
    expect(parseAmount('-50,00')).toBe(-50);
    expect(parseAmount('R$ 99,90')).toBe(99.9);
    expect(parseAmount('1234.56')).toBe(1234.56);
    expect(parseAmount('abc')).toBeNull();
  });

  it('converte datas para dd/mm/aa', () => {
    expect(parseStatementDate('05/12/2026')).toBe('05/12/26');
    expect(parseStatementDate('05/12/26')).toBe('05/12/26');
    expect(parseStatementDate('2026-12-05')).toBe('05/12/26');
    expect(parseStatementDate('ontem')).toBeNull();
  });
});

describe('suggestCategory', () => {
  it('sugere pela descrição e cai em Outros', () => {
    expect(suggestCategory('Supermercado Bom Preço', 'expense')).toBe('Alimentação');
    expect(suggestCategory('UBER *TRIP', 'expense')).toBe('Transporte');
    expect(suggestCategory('Netflix.com', 'expense')).toBe('Lazer');
    expect(suggestCategory('Pix recebido', 'income')).toBe('Outros');
    expect(suggestCategory('Salário mensal', 'income')).toBe('Salário');
    expect(suggestCategory('Loja qualquer', 'expense')).toBe('Outros');
  });
});

describe('parseStatement', () => {
  it('lê o extrato do Inter, classifica pelo sinal e sugere categoria', () => {
    const { rows, skipped } = parseStatement(interStatement, []);
    expect(rows).toHaveLength(4);
    expect(skipped).toBe(1);
    expect(rows[0]).toMatchObject({ type: 'income', amount: 5000, date: '01/12/26' });
    expect(rows[1]).toMatchObject({ type: 'expense', amount: 350.75, category: 'Alimentação' });
    expect(rows[2].category).toBe('Transporte');
  });

  it('marca duplicadas dentro do arquivo e contra existentes', () => {
    const existing: Transaction[] = [
      {
        id: 1,
        type: 'expense',
        description: 'Pagamento - Uber',
        category: 'Transporte',
        amount: 25.9,
        date: '03/12/26',
      },
    ];
    const { rows } = parseStatement(interStatement, existing);
    // As duas linhas do Uber são duplicadas: uma contra o existente,
    // a outra contra a primeira do arquivo.
    expect(rows.filter((row) => row.duplicate)).toHaveLength(2);
    expect(rows[0].duplicate).toBe(false);
  });

  it('rejeita CSV sem as colunas esperadas', () => {
    expect(() => parseStatement('a;b\n1;2', [])).toThrow(/Não reconheci/);
  });

  it('respeita categoria válida vinda do arquivo', () => {
    const csv = 'Data;Lançamento;Categoria;Valor\n05/12/2026;Padaria Central;Alimentação;-40,00';
    const { rows } = parseStatement(csv, []);
    expect(rows[0].category).toBe('Alimentação');
  });
});

describe('exportCsv', () => {
  it('exporta e reimporta reproduzindo as movimentações', () => {
    const entries: Transaction[] = [
      { id: 1, type: 'income', description: 'Salário', category: 'Salário', amount: 5000, date: '01/12/26' },
      { id: 2, type: 'expense', description: 'Mercado; feira', category: 'Alimentação', amount: 350.75, date: '02/12/26' },
    ];
    const { rows } = parseStatement(exportCsv(entries), []);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ type: 'income', amount: 5000, category: 'Salário', date: '01/12/26' });
    expect(rows[1]).toMatchObject({
      type: 'expense',
      amount: 350.75,
      category: 'Alimentação',
      description: 'Mercado; feira',
    });
  });
});
