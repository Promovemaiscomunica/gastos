/**
 * Importador de OFX e CSV.
 *
 * Este e o caminho que nao depende de ninguem: Nubank e Itau exportam OFX
 * (e o Nubank tambem CSV) direto do internet banking. Se o Pluggy sumir,
 * mudar de preco ou voce simplesmente preferir nao conectar, o app continua
 * inteiro por aqui.
 */
import type { IncomingTransaction } from '../ingest.ts';
import { normalize } from '../categorize.ts';

/** OFX e SGML: tags sem fechamento. Um parser generico nao serve. */
function ofxTag(block: string, tag: string): string | null {
  const m = block.match(new RegExp(`<${tag}>([^<\r\n]*)`, 'i'));
  return m?.[1]?.trim() ?? null;
}

/** OFX usa YYYYMMDD, as vezes com hora e fuso colados: 20260115120000[-3:BRT] */
function parseOfxDate(value: string | null): string | null {
  if (!value) return null;
  const m = value.match(/^(\d{4})(\d{2})(\d{2})/);
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

export function parseOFX(content: string, accountId: number | null): IncomingTransaction[] {
  const rows: IncomingTransaction[] = [];
  const blocks = content.split(/<STMTTRN>/i).slice(1);

  for (const block of blocks) {
    const body = block.split(/<\/STMTTRN>/i)[0] ?? block;
    const date = parseOfxDate(ofxTag(body, 'DTPOSTED'));
    const amountRaw = ofxTag(body, 'TRNAMT');
    if (!date || !amountRaw) continue;

    const amount = Number(amountRaw.replace(',', '.'));
    if (!Number.isFinite(amount)) continue;

    const memo = ofxTag(body, 'MEMO');
    const name = ofxTag(body, 'NAME');
    const description = (memo || name || 'Sem descrição').trim();

    rows.push({
      externalId: ofxTag(body, 'FITID'),
      accountId,
      date,
      description,
      descriptionRaw: description,
      signedAmount: amount,
      source: 'ofx',
    });
  }

  return rows;
}

function splitCsvLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === sep && !inQuotes) {
      out.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  out.push(current);
  return out.map((s) => s.trim());
}

function parseDateFlexible(value: string): string | null {
  const v = value.trim();
  // 2026-01-15
  let m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  // 15/01/2026 ou 15-01-26
  m = v.match(/^(\d{2})[/-](\d{2})[/-](\d{2,4})/);
  if (m) {
    const year = m[3]!.length === 2 ? `20${m[3]}` : m[3];
    return `${year}-${m[2]}-${m[1]}`;
  }
  return null;
}

function parseAmountFlexible(value: string): number | null {
  let v = value.trim().replace(/[R$\s]/g, '');
  if (!v) return null;
  // 1.234,56 (pt-BR) vs 1234.56 (en)
  if (/,\d{1,2}$/.test(v)) v = v.replace(/\./g, '').replace(',', '.');
  else v = v.replace(/,/g, '');
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const HEADER_ALIASES = {
  date: ['date', 'data', 'data da compra', 'data lancamento', 'data do lançamento'],
  description: ['description', 'descricao', 'descrição', 'title', 'estabelecimento', 'historico', 'histórico', 'lancamento', 'lançamento', 'detalhes'],
  amount: ['amount', 'valor', 'value', 'valor (r$)', 'quantia'],
} as const;

function findColumn(headers: string[], aliases: readonly string[]): number {
  const normalized = headers.map(normalize);
  for (const alias of aliases) {
    const idx = normalized.indexOf(normalize(alias));
    if (idx !== -1) return idx;
  }
  return -1;
}

/**
 * CSV do Nubank (conta: date,category,title,amount / cartao: date,title,amount)
 * e planilhas do Itau. Detecta separador e nomes de coluna em pt e en.
 */
export function parseCSV(content: string, accountId: number | null): IncomingTransaction[] {
  const text = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content; // BOM
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const first = lines[0]!;
  const sep = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ',';

  const headers = splitCsvLine(first, sep);
  const iDate = findColumn(headers, HEADER_ALIASES.date);
  const iDesc = findColumn(headers, HEADER_ALIASES.description);
  const iAmount = findColumn(headers, HEADER_ALIASES.amount);

  if (iDate === -1 || iAmount === -1) {
    throw new Error(
      `Não reconheci as colunas do CSV. Cabeçalho lido: ${headers.join(' | ')}. ` +
        'É preciso ter ao menos uma coluna de data e uma de valor.',
    );
  }

  const rows: IncomingTransaction[] = [];
  for (const line of lines.slice(1)) {
    const cols = splitCsvLine(line, sep);
    const date = parseDateFlexible(cols[iDate] ?? '');
    const amount = parseAmountFlexible(cols[iAmount] ?? '');
    if (!date || amount === null) continue;

    const description = (iDesc !== -1 ? cols[iDesc] : '')?.trim() || 'Sem descrição';

    rows.push({
      externalId: null, // CSV nao tem id estavel: o ingest gera hash do conteudo
      accountId,
      date,
      description,
      descriptionRaw: description,
      signedAmount: amount,
      source: 'csv',
    });
  }

  return rows;
}

/**
 * O CSV de fatura do Nubank lista compras como valores positivos.
 * Quem chama informa se e extrato de conta (sinal ja correto) ou fatura.
 */
export function asCreditCardExpenses(rows: IncomingTransaction[]): IncomingTransaction[] {
  return rows.map((r) => ({ ...r, signedAmount: -Math.abs(r.signedAmount) }));
}

export function parseFile(
  filename: string,
  content: string,
  accountId: number | null,
): IncomingTransaction[] {
  if (/\.ofx$/i.test(filename) || /<OFX>/i.test(content)) return parseOFX(content, accountId);
  return parseCSV(content, accountId);
}
