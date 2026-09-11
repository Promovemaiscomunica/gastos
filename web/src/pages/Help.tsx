/**
 * Ajuda.
 *
 * Guias curtos, na ordem em que as dúvidas aparecem: primeiro "como meus
 * dados entram", depois "como o app os lê". Cada guia é um passo a passo com
 * o nome exato do botão na tela — ajuda que fala em "configure a integração"
 * sem dizer onde clicar não ajuda ninguém.
 *
 * O índice à esquerda leva a cada guia por âncora (`/ajuda#pluggy`), e esse
 * endereço funciona colado de fora: dá para mandar para um amigo o link do
 * guia exato.
 */
import { useEffect, type ReactNode } from 'react';
import { useAppState, type TabId } from '../AppState.tsx';

interface Guia {
  id: string;
  titulo: string;
  corpo: ReactNode;
}

export default function Help() {
  const { setTab } = useAppState();

  // Chegou com #pluggy na URL? Rola até o guia — depois que ele existe.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id) return;
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }));
  }, []);

  const ir = (tab: TabId, texto: string) => (
    <button onClick={() => setTab(tab)} className="font-medium text-ink underline underline-offset-2 hover:text-accent">
      {texto}
    </button>
  );

  const guias: Guia[] = [
    {
      id: 'comecar',
      titulo: 'Primeiros passos',
      corpo: (
        <>
          <p>
            O Gastos junta o que entra e o que sai das suas contas e cartões, separa por categoria e
            responde três perguntas: quanto sobrou, para onde foi, e quanto dá para guardar.
          </p>
          <Passos>
            <li>Traga seus dados: pelo Pluggy (automático) ou importando o extrato do banco.</li>
            <li>Classifique o que ficou sem categoria — as regras aprendem e fazem isso sozinhas depois.</li>
            <li>Diga no {ir('budget', 'Orçamento')} quanto espera receber e gastar por mês.</li>
            <li>Crie a reserva de emergência em {ir('goals', 'Metas')}.</li>
          </Passos>
          <Nota>
            Seus dados ficam neste computador. O app não tem nuvem e não manda nada para lugar nenhum —
            a única conversa com a internet é com o Pluggy, e só se você conectar.
          </Nota>
        </>
      ),
    },
    {
      id: 'pluggy',
      titulo: 'Conectar o banco pelo Pluggy',
      corpo: (
        <>
          <p>
            O Pluggy é o serviço que busca seus extratos nos bancos pelo Open Finance. Cada pessoa usa a
            própria conta — a sua credencial nunca é compartilhada com ninguém.
          </p>
          <Passos>
            <li>
              Crie a conta gratuita em <Externo href="https://meu.pluggy.ai">meu.pluggy.ai</Externo> e
              conecte lá os seus bancos.
            </li>
            <li>
              Em <Externo href="https://dashboard.pluggy.ai">dashboard.pluggy.ai</Externo>, crie uma
              aplicação e copie o <b>Client ID</b> e o <b>Client Secret</b>.
            </li>
            <li>
              Em {ir('settings', 'Contas')}, cole os dois em <b>Sincronização automática</b> e clique em{' '}
              <b>Testar e salvar</b>.
            </li>
            <li>
              Clique em <b>+ Conectar banco</b> e escolha o conector <b>Meu Pluggy</b> — ele traz de uma vez
              todos os bancos que você ligou lá.
            </li>
            <li>
              Clique em <b>Sincronizar</b>. A primeira vez traz até dois anos de histórico.
            </li>
          </Passos>
          <Alerta>
            Só use conectores que te levam para o app do banco. <b>Se alguma tela pedir a senha do seu
            banco, não conecte.</b> Banco de verdade nunca pede senha fora do app dele.
          </Alerta>
          <Nota>
            O segredo fica cifrado neste computador, preso ao seu usuário do Windows: copiar o arquivo de
            dados para outra máquina não leva a credencial junto.
          </Nota>
        </>
      ),
    },
    {
      id: 'extrato',
      titulo: 'Importar extrato (sem Pluggy)',
      corpo: (
        <>
          <p>Não quer conectar nada? O app funciona inteiro com extratos baixados do banco.</p>
          <Passos>
            <li>
              No app ou no internet banking do seu banco, procure <b>exportar extrato</b> e escolha o
              formato <b>OFX</b> (se não houver, CSV).
            </li>
            <li>
              Em {ir('settings', 'Contas')}, no quadro <b>Importar extrato</b>, escolha o arquivo e a conta a
              que ele pertence.
            </li>
            <li>
              Se o arquivo for uma <b>fatura de cartão</b>, marque a opção de fatura — nela as compras vêm
              com sinal trocado.
            </li>
          </Passos>
          <Nota>
            Importar o mesmo extrato duas vezes não duplica nada: o app reconhece o que já tem.
          </Nota>
        </>
      ),
    },
    {
      id: 'classificar',
      titulo: 'Classificar e criar regras',
      corpo: (
        <>
          <Passos>
            <li>
              Em {ir('transactions', 'Lançamentos')}, clique em <b>Sem categoria</b> (ou aperte <Tecla>u</Tecla>)
              para ver só o que falta.
            </li>
            <li>Escolha a categoria no seletor da própria linha.</li>
            <li>
              Clique em <b>criar regra</b> ao lado: a partir daí, tudo com aquela descrição cai na mesma
              categoria sozinho.
            </li>
            <li>
              Transferência entre contas suas não é gasto nem renda: use <b>não contar</b>.
            </li>
          </Passos>
          <Nota>
            Em {ir('rules', 'Regras')} você vê o que cada regra pega, qual vence quando duas casam, e
            reaplica tudo de uma vez.
          </Nota>
        </>
      ),
    },
    {
      id: 'competencia',
      titulo: 'Data da compra × competência',
      corpo: (
        <>
          <p>A barra de cima troca a leitura de todos os números:</p>
          <Passos>
            <li>
              <b>Data da compra</b> — responde “quanto eu gastei neste mês”. A compra de dia 28 conta no
              mês 28.
            </li>
            <li>
              <b>Competência</b> — responde “quanto vou pagar neste mês”. A compra no cartão conta no mês
              em que a fatura vence.
            </li>
          </Passos>
          <Nota>Nenhuma é mais certa: são perguntas diferentes. O app lembra a sua escolha.</Nota>
        </>
      ),
    },
    {
      id: 'orcamento',
      titulo: 'Orçamento e o “previsto”',
      corpo: (
        <>
          <p>
            No {ir('budget', 'Orçamento')} você diz quanto espera por categoria. Renda marcada como{' '}
            <b>fixa</b> e orçada vira o <b>previsto</b> do Painel: no dia 5, antes do salário cair, o app
            já sabe que ele vem.
          </p>
          <Passos>
            <li>
              <b>Fixa</b> — salário, pensão, aluguel que você recebe. Conta como previsto.
            </li>
            <li>
              <b>Variável</b> — freela, venda, bônus. Entra na renda, mas não é prometida.
            </li>
            <li>
              <b>Reembolso</b> — dinheiro que só volta (alguém te pagando uma conta). Não conta como renda.
            </li>
          </Passos>
        </>
      ),
    },
    {
      id: 'metas',
      titulo: 'Metas e reserva de emergência',
      corpo: (
        <>
          <p>
            A reserva é medida em <b>meses do seu gasto essencial</b> — casa, mercado, saúde, transporte:
            o que continuaria existindo se a renda parasse. A referência é de 3 a 6 meses.
          </p>
          <Passos>
            <li>Marque em Orçamento quais categorias são essenciais.</li>
            <li>
              Em {ir('goals', 'Metas')}, crie a reserva e diga quanto já tem guardado.
            </li>
            <li>
              Meta sem data recebe um aporte sugerido a partir do que você consegue guardar por mês.
            </li>
          </Passos>
          <Nota>
            A taxa de poupança conta o que você <b>separou</b>, não o que sobrou na conta: aplicação na
            caixinha entra; dinheiro parado na conta corrente, não.
          </Nota>
        </>
      ),
    },
    {
      id: 'carteira',
      titulo: 'Carteira de investimentos',
      corpo: (
        <>
          <p>
            A {ir('investments', 'Carteira')} mostra o que o Pluggy traz dos seus investimentos: posições,
            proventos por mês e por ativo, cada aplicação de renda fixa com o quanto rendeu, e o que foi
            vendido.
          </p>
          <Nota>
            O app mostra o que você tem e o que aconteceu com ele. <b>Ele não recomenda compra, venda ou
            onde investir</b> — isso exige habilitação que ele não tem.
          </Nota>
        </>
      ),
    },
    {
      id: 'clt',
      titulo: '13º, férias e FGTS (para CLT)',
      corpo: (
        <>
          <p>
            Se você é CLT, o app calcula o que ainda vai cair: as duas parcelas do 13º, as férias com o
            terço e o saque-aniversário do FGTS.
          </p>
          <Passos>
            <li>
              Em {ir('settings', 'Contas')}, no quadro <b>Trabalho</b>, informe o salário bruto — é dele que
              saem o FGTS e o desconto da 2ª parcela.
            </li>
            <li>Informe as férias que já tirou e as que vem, e se vende 10 dias.</li>
          </Passos>
          <Nota>Para quem não é CLT, esse bloco não aparece — não faz sentido prometer 13º.</Nota>
        </>
      ),
    },
    {
      id: 'backup',
      titulo: 'Backup e troca de computador',
      corpo: (
        <>
          <Passos>
            <li>
              Em {ir('settings', 'Contas')}, no quadro <b>Backup</b>, clique em <b>Baixar backup</b>. É um
              arquivo só, com tudo.
            </li>
            <li>
              No outro computador, instale o Gastos e use <b>Restaurar de um arquivo</b>. O app reinicia
              com os seus dados.
            </li>
          </Passos>
          <Nota>
            Os dados ficam em <code className="mono">%APPDATA%\Gastos</code>. Desinstalar o app não apaga essa
            pasta: reinstalar devolve tudo.
          </Nota>
        </>
      ),
    },
    {
      id: 'atalhos',
      titulo: 'Atalhos de teclado',
      corpo: (
        <p>
          Aperte <Tecla>?</Tecla> em qualquer tela para ver todos. Os mais usados: <Tecla>1</Tecla>…<Tecla>8</Tecla>{' '}
          trocam de tela, <Tecla>←</Tecla> <Tecla>→</Tecla> trocam de mês, <Tecla>/</Tecla> busca em Lançamentos e{' '}
          <Tecla>d</Tecla> alterna o tema.
        </p>
      ),
    },
  ];

  return (
    <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
      <nav aria-label="Guias" className="lg:sticky lg:top-[120px] lg:self-start">
        <h1 className="eyebrow mb-2">Ajuda</h1>
        <ul className="space-y-0.5 text-sm">
          {guias.map((g) => (
            <li key={g.id}>
              <a href={`#${g.id}`} className="block rounded-[var(--radius-control)] px-2 py-1 text-ink-2 hover:bg-surface-2 hover:text-ink">
                {g.titulo}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className="space-y-4">
        {guias.map((g) => (
          <section key={g.id} id={g.id} className="scroll-mt-[120px] border border-line bg-surface">
            <header className="border-b border-line px-5 py-3">
              <h2 className="text-[15px] font-semibold text-ink">{g.titulo}</h2>
            </header>
            <div className="space-y-3 px-5 py-4 text-sm leading-relaxed text-ink-2">{g.corpo}</div>
          </section>
        ))}
      </div>
    </div>
  );
}

function Passos({ children }: { children: ReactNode }) {
  return <ol className="ml-5 list-decimal space-y-1.5">{children}</ol>;
}

function Nota({ children }: { children: ReactNode }) {
  return <p className="border-l-2 border-line-strong pl-3 text-ink-3">{children}</p>;
}

function Alerta({ children }: { children: ReactNode }) {
  return <p className="border-l-2 border-warn bg-warn-soft px-3 py-2 text-warn">{children}</p>;
}

function Tecla({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded-[var(--radius-control)] border border-line-strong bg-surface-2 px-1.5 py-0.5 font-mono text-xs text-ink">
      {children}
    </kbd>
  );
}

/** Link para fora: no app instalado abre no seu navegador, não dentro do app. */
function Externo({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="font-medium text-ink underline underline-offset-2 hover:text-accent">
      {children}
    </a>
  );
}
