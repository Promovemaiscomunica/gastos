/**
 * Popula categorias e regras iniciais.
 *
 * As categorias sao exatamente as da planilha "controle de gastos.xlsx".
 * As regras vieram dos 141 lancamentos ja registrados nela -- sao um chute
 * inicial, nao verdade absoluta. Corrigir uma transacao na UI cria uma regra
 * nova com prioridade maior, entao isso melhora sozinho com o uso.
 */
import { db, getSetting, setSetting } from './db.ts';

/**
 * Cor por categoria, nao so por tipo.
 *
 * A mesma cor aparece no grafico, na barra da tabela, no badge e no
 * orcamento. E isso que faz voce reconhecer "Mercado" sem ler o rotulo --
 * e o que faltava quando tudo virou verde/rosa/azul por tipo.
 *
 * Matizes espacados no circulo cromatico para que vizinhas na tabela nao se
 * confundam; saturacao e luminosidade parecidas para nenhuma gritar mais que
 * as outras.
 */
const CATEGORIES: {
  name: string;
  type: 'income' | 'expense' | 'savings';
  color: string;
  /** Nome do icone lucide; a interface resolve o desenho. */
  icon: string;
  /** Gasto que continua existindo mesmo sem renda. */
  essential?: boolean;
  /** Receita: fixa (conta como previsto), variável, ou reembolso (não é renda). */
  incomeKind?: 'fixed' | 'variable' | 'reimbursement';
  /** Poupança: reserva (caixinha) ou carteira (ação, FII). */
  savingsKind?: 'reserve' | 'wallet';
}[] = [
  { name: 'Salário', type: 'income', color: '#2f9e44', icon: 'banknote', incomeKind: 'fixed' },
  { name: 'Reembolso', type: 'income', color: '#74c0fc', icon: 'receipt', incomeKind: 'reimbursement' },

  { name: 'Casa', type: 'expense', color: '#1971c2', icon: 'house', essential: true },
  { name: 'Carro', type: 'expense', color: '#4263eb', icon: 'car', essential: true },
  { name: 'Viagem', type: 'expense', color: '#1098ad', icon: 'plane' },
  { name: 'Comida', type: 'expense', color: '#e8590c', icon: 'utensils' },
  { name: 'Mercado', type: 'expense', color: '#2f9e44', icon: 'shopping-cart', essential: true },
  { name: 'Saúde e Bem-Estar', type: 'expense', color: '#099268', icon: 'heart-pulse', essential: true },
  { name: 'Entretenimento e Lazer', type: 'expense', color: '#9c36b5', icon: 'clapperboard' },
  { name: 'Educação', type: 'expense', color: '#f08c00', icon: 'graduation-cap' },
  { name: 'Despesas Pessoais', type: 'expense', color: '#c2255c', icon: 'shirt' },
  { name: 'Família e Presentes', type: 'expense', color: '#e64980', icon: 'gift' },
  { name: 'Imprevistos', type: 'expense', color: '#e03131', icon: 'triangle-alert' },
  { name: 'Outros', type: 'expense', color: '#868e96', icon: 'shapes' },
  { name: 'Assinaturas', type: 'expense', color: '#0c8599', icon: 'repeat' },
  { name: 'Jogos', type: 'expense', color: '#6741d9', icon: 'gamepad-2' },
  { name: 'Pet', type: 'expense', color: '#74b816', icon: 'paw-print' },

  { name: 'Reserva de emergência', type: 'savings', color: '#1971c2', icon: 'piggy-bank', savingsKind: 'reserve' },
  // Aporte e resgate da carteira. Uma categoria so, porque sao a mesma coisa
  // em direcoes opostas -- o sinal do lancamento diz qual delas foi.
  { name: 'Carteira de investimentos', type: 'savings', color: '#0c8599', icon: 'trending-up', savingsKind: 'wallet' },
];

interface SeedRule {
  pattern: string;
  category: string;
  type: 'income' | 'expense' | 'savings';
  priority: number;
  regex?: boolean;
}

/**
 * priority menor roda primeiro. A ordem importa: "MERCADO PAGO" precisa ser
 * testado antes de "MERCADO", senao todo Pix cai em compras de supermercado.
 */
const RULES: SeedRule[] = [
  // --- Renda -------------------------------------------------------------
  { pattern: 'SALARIO', category: 'Salário', type: 'income', priority: 10 },
  { pattern: 'PAGAMENTO DE SALARIO', category: 'Salário', type: 'income', priority: 5 },
  { pattern: 'ESTORNO', category: 'Reembolso', type: 'income', priority: 20 },
  { pattern: 'REEMBOLSO', category: 'Reembolso', type: 'income', priority: 20 },
  { pattern: 'DEVOLUCAO', category: 'Reembolso', type: 'income', priority: 20 },
  { pattern: 'CREDITO EM CONTA', category: 'Reembolso', type: 'income', priority: 30 },

  // --- Falsos amigos: precisam vir antes das regras genericas -------------
  { pattern: 'MERCADO PAGO', category: 'Outros', type: 'expense', priority: 10 },
  { pattern: 'MERCADOLIVRE', category: 'Outros', type: 'expense', priority: 10 },
  { pattern: 'MERCADO LIVRE', category: 'Outros', type: 'expense', priority: 10 },
  { pattern: 'MERCADO[*]MERCADOLIVRE', category: 'Outros', type: 'expense', priority: 10, regex: true },
  { pattern: 'MP [*]MELIMAIS', category: 'Assinaturas', type: 'expense', priority: 10, regex: true },

  // --- Comida (delivery e restaurante) -----------------------------------
  { pattern: '^IFD[*]', category: 'Comida', type: 'expense', priority: 20, regex: true },
  { pattern: 'IFOOD CLUB', category: 'Assinaturas', type: 'expense', priority: 15 },
  { pattern: 'IFOOD', category: 'Comida', type: 'expense', priority: 25 },
  { pattern: 'RAPPI', category: 'Comida', type: 'expense', priority: 25 },
  { pattern: 'UBER [*]EATS', category: 'Comida', type: 'expense', priority: 25, regex: true },
  { pattern: 'SF PAGA[*]', category: 'Comida', type: 'expense', priority: 30, regex: true },
  { pattern: '(BURGUER|BURGER|PIZZA|LANCHES|HAMBURGUERIA|RESTAURANT|CAFE|PADARIA|BOTECO|GRILL|SUSHI|ACAI)', category: 'Comida', type: 'expense', priority: 40, regex: true },
  { pattern: 'ALIMENT', category: 'Comida', type: 'expense', priority: 45 },

  // --- Mercado -----------------------------------------------------------
  { pattern: '(SUPERMERC|MERCEARIA|HORTIFRUT|ATACAD|MINI MERCADO)', category: 'Mercado', type: 'expense', priority: 30, regex: true },
  { pattern: 'ANGELONI', category: 'Mercado', type: 'expense', priority: 20 },
  { pattern: 'BISTEK', category: 'Mercado', type: 'expense', priority: 20 },

  // --- Jogos -------------------------------------------------------------
  { pattern: 'STEAM', category: 'Jogos', type: 'expense', priority: 20 },
  { pattern: 'NUUVEM', category: 'Jogos', type: 'expense', priority: 20 },
  { pattern: 'TEBEX', category: 'Jogos', type: 'expense', priority: 20 },
  { pattern: '(PLAYSTATION|XBOX|NINTENDO|EPIC GAMES|RIOT GAMES|BLIZZARD)', category: 'Jogos', type: 'expense', priority: 20, regex: true },

  // --- Assinaturas -------------------------------------------------------
  { pattern: '(NETFLIX|SPOTIFY|AMAZONPRIME|PRIME VIDEO|HBO MAX|DISNEY|GLOBOPLAY|DEEZER|CRUNCHYROLL)', category: 'Assinaturas', type: 'expense', priority: 20, regex: true },
  { pattern: 'GOOGLE (ONE|YOUTUBE|STORAGE)', category: 'Assinaturas', type: 'expense', priority: 20, regex: true },
  { pattern: 'LINKEDIN', category: 'Assinaturas', type: 'expense', priority: 20 },
  { pattern: '(OPENAI|ANTHROPIC|CLAUDE|CHATGPT|GITHUB|NOTION|ICLOUD|DROPBOX)', category: 'Assinaturas', type: 'expense', priority: 20, regex: true },

  // --- Casa (contas fixas) -----------------------------------------------
  { pattern: '^LUZ$', category: 'Casa', type: 'expense', priority: 15, regex: true },
  { pattern: '^INTERNET$', category: 'Casa', type: 'expense', priority: 15, regex: true },
  { pattern: '^CELULAR$', category: 'Casa', type: 'expense', priority: 15, regex: true },
  { pattern: '(ALUGUEL|CONDOMINIO|CELESC|CASAN|COPEL|SABESP|ENEL|COMGAS|VIVO|CLARO|OI FIBRA)', category: 'Casa', type: 'expense', priority: 25, regex: true },

  // --- Saude -------------------------------------------------------------
  { pattern: '(FARMACIA|DROGARIA|DROGASIL|PANVEL|RAIA)', category: 'Saúde e Bem-Estar', type: 'expense', priority: 20, regex: true },
  { pattern: 'PLANO DE SAUDE', category: 'Saúde e Bem-Estar', type: 'expense', priority: 15 },
  { pattern: '(UNIMED|AMIL|BRADESCO SAUDE|HAPVIDA)', category: 'Saúde e Bem-Estar', type: 'expense', priority: 20, regex: true },
  { pattern: '(ACADEMIA|SMARTFIT|CENTRO DE TREINAMENTO|GYMPASS|TOTALPASS|CROSSFIT)', category: 'Saúde e Bem-Estar', type: 'expense', priority: 25, regex: true },
  { pattern: '(CLINICA|LABORATORIO|DENTISTA|PSICOLOG|FISIOTERAP)', category: 'Saúde e Bem-Estar', type: 'expense', priority: 30, regex: true },

  // --- Pet ---------------------------------------------------------------
  { pattern: '(PETSHOP|PET SHOP|CLINICA VET|PETZ|COBASI|VETERINAR)', category: 'Pet', type: 'expense', priority: 15, regex: true },

  // --- Carro / Viagem ----------------------------------------------------
  { pattern: '(POSTO|IPIRANGA|SHELL|PETROBRAS|BR MANIA|ESTACIONAMENTO|AUTO POSTO|SEM PARAR|CONECTCAR)', category: 'Carro', type: 'expense', priority: 20, regex: true },
  { pattern: '(IPVA|DETRAN|LICENCIAMENTO|MECANIC|PNEU|OFICINA)', category: 'Carro', type: 'expense', priority: 20, regex: true },
  { pattern: '(LATAM|GOL LINHAS|AZUL LINHAS|BOOKING|AIRBNB|DECOLAR|123MILHAS|HOTEL|HOSTEL|LOCALIZA|MOVIDA|UNIDAS|RENTCAR|URENTCAR)', category: 'Viagem', type: 'expense', priority: 20, regex: true },
  { pattern: '(UBER|99APP|CABIFY)', category: 'Carro', type: 'expense', priority: 30, regex: true },

  // --- Despesas pessoais / vestuario -------------------------------------
  { pattern: '(ADIDAS|NIKE|FISIA|DECATHLON|DECATLHON|CENTAURO|RENNER|ZARA|RIACHUELO|HERING)', category: 'Despesas Pessoais', type: 'expense', priority: 25, regex: true },
  { pattern: '(BARBEARIA|CABELEIREIRO|SALAO)', category: 'Despesas Pessoais', type: 'expense', priority: 25, regex: true },

  // --- Educacao ----------------------------------------------------------
  { pattern: '(UDEMY|ALURA|COURSERA|ROCKETSEAT|HOTMART|FACULDADE|UNIVERSIDADE|CURSO)', category: 'Educação', type: 'expense', priority: 20, regex: true },

  // --- Entretenimento ----------------------------------------------------
  { pattern: '(CINEMA|CINEMARK|INGRESSO|TEATRO|SYMPLA|EVENTIM|CERVEJARIA)', category: 'Entretenimento e Lazer', type: 'expense', priority: 30, regex: true },


  // --- Outras regras comuns ---------------------------------------------
  { pattern: 'UNIMED', category: 'Saúde e Bem-Estar', type: 'expense', priority: 15 },
  { pattern: 'AGROPET', category: 'Pet', type: 'expense', priority: 15 },
  { pattern: '(ALAMBIQUE|CHOPERIA|BOTECO)', category: 'Entretenimento e Lazer', type: 'expense', priority: 25, regex: true },
  { pattern: "MC DONALD", category: 'Comida', type: 'expense', priority: 25 },
  { pattern: '(PARAMOUNT|PATREON|DISCORD|ASSINATURA MAX|MAX DESCONTO)', category: 'Assinaturas', type: 'expense', priority: 20, regex: true },
  { pattern: 'DISKGAS', category: 'Casa', type: 'expense', priority: 20 },
  { pattern: '(ALLPARK|AUTOPISTA|ESTAPAR|PEDAGIO)', category: 'Carro', type: 'expense', priority: 25, regex: true },
  { pattern: 'FORT ATACADISTA', category: 'Mercado', type: 'expense', priority: 20 },
  // IOF de compra internacional nao cita o estabelecimento, entao nao da para
  // herdar a categoria como no "IOF de \"loja\"". Vai para Outros.
  { pattern: '^IOF (DE COMPRA|GERADO)', category: 'Outros', type: 'expense', priority: 30, regex: true },
  { pattern: '^SAQUE', category: 'Outros', type: 'expense', priority: 40, regex: true },

  // --- Marketplace generico (rede final antes do "sem categoria") ---------
  { pattern: 'AMAZON', category: 'Outros', type: 'expense', priority: 60 },
  { pattern: 'KABUM', category: 'Outros', type: 'expense', priority: 60 },
  { pattern: 'ALIEXPRESS', category: 'Outros', type: 'expense', priority: 60 },
  { pattern: 'SHOPEE', category: 'Outros', type: 'expense', priority: 60 },
  { pattern: 'MAGAZINE LUIZA', category: 'Outros', type: 'expense', priority: 60 },
];

export function seed(): { categories: number; rules: number } {
  const insertCategory = db.prepare(`
    INSERT INTO categories (name, type, sort_order, color, icon, essential)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(name, type) DO UPDATE SET
      -- Cor so e preenchida se ainda nao houver: uma escolha sua nunca
      -- e sobrescrita por um novo seed.
      color = COALESCE(categories.color, excluded.color),
      icon  = COALESCE(categories.icon, excluded.icon)
  `);
  const insertRule = db.prepare(
    `INSERT INTO rules (pattern, is_regex, category_id, type, priority)
     SELECT ?, ?, id, ?, ? FROM categories WHERE name = ? AND type = ?
       AND NOT EXISTS (SELECT 1 FROM rules WHERE pattern = ? AND type = ?)`,
  );

  let categories = 0;
  let rules = 0;

  const markEssential = db.prepare(
    'UPDATE categories SET essential = 1 WHERE name = ? AND type = ?',
  );
  const renameCategory = db.prepare(
    `UPDATE categories SET name = ? WHERE name = ? AND type = ?
       AND NOT EXISTS (SELECT 1 FROM categories WHERE name = ? AND type = ?)`,
  );
  const setIncomeKind = db.prepare(
    'UPDATE categories SET income_kind = ? WHERE name = ? AND type = ? AND income_kind IS NULL',
  );
  const setSavingsKind = db.prepare(
    'UPDATE categories SET savings_kind = ? WHERE name = ? AND type = ? AND savings_kind IS NULL',
  );

  const run = db.transaction(() => {
    /*
     * Marcacao inicial do que e gasto essencial, uma unica vez.
     *
     * Nao vai no ON CONFLICT porque isso reverteria a sua escolha a cada
     * reinicio do servidor: quem desmarcasse "Carro" veria a marca voltar.
     */
    if (!getSetting('seeded_essential')) {
      for (const c of CATEGORIES) if (c.essential) markEssential.run(c.name, c.type);
      setSetting('seeded_essential', new Date().toISOString());
    }

    /*
     * Nomes corrigidos. "Rembolso" e "Viajem" nasceram com erro de digitação;
     * quem já tem o banco ganha o nome certo na MESMA categoria — mesmo id,
     * mesmos lançamentos e regras — em vez de uma segunda ao lado da antiga.
     */
    for (const [antigo, novo, tipo] of [
      ['Rembolso', 'Reembolso', 'income'],
      ['Viajem', 'Viagem', 'expense'],
    ] as const) {
      renameCategory.run(novo, antigo, tipo, novo, tipo);
    }

    CATEGORIES.forEach((c, i) => {
      categories += insertCategory
        .run(c.name, c.type, i, c.color, c.icon, c.essential ? 1 : 0)
        .changes;
    });

    /*
     * O que cada categoria significa, só onde ainda ninguém decidiu. Sem isto,
     * num banco novo o reembolso contaria como renda e a venda de um FII
     * entraria na história da reserva. Uma escolha sua nunca é sobrescrita.
     */
    for (const c of CATEGORIES) {
      if (c.incomeKind) setIncomeKind.run(c.incomeKind, c.name, c.type);
      if (c.savingsKind) setSavingsKind.run(c.savingsKind, c.name, c.type);
    }
    for (const r of RULES) {
      rules += insertRule.run(
        r.pattern,
        r.regex ? 1 : 0,
        r.type,
        r.priority,
        r.category,
        r.type,
        r.pattern,
        r.type,
      ).changes;
    }
  });
  run();

  return { categories, rules };
}
