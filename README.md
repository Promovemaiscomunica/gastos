# Gastos

[![CI](https://github.com/MatheusBVieira/gastos/actions/workflows/ci.yml/badge.svg)](https://github.com/MatheusBVieira/gastos/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/MatheusBVieira/gastos?label=vers%C3%A3o)](https://github.com/MatheusBVieira/gastos/releases/latest)
[![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-green)](LICENSE)

Controle de gastos pessoal que roda no seu computador. Lê os extratos do banco —
pelo [Pluggy](https://pluggy.ai) (Open Finance) ou por arquivo OFX/CSV —, separa
tudo por categoria e responde três perguntas: **quanto sobrou, para onde foi, e
quanto dá para guardar**.

Sem nuvem, sem conta, sem assinatura. Seus dados ficam num arquivo no seu PC.

![Painel](docs/prints/painel.png)

<sub>Todos os prints usam dados fictícios, gerados por `npm run demo`.</sub>

## O que ele faz

- **Painel** — entrou, saiu, sobrou e taxa de poupança do mês; patrimônio,
  reserva de emergência e parcelas em aberto; o que ainda vai entrar até o fim
  do mês; e alertas do que ainda dá para mudar.
- **Lançamentos** — busca, filtros e correção de categoria na própria linha.
  Corrigir uma vez vira regra, e a regra passa a fazer sozinha.
- **Orçamento** — quanto você planeja por categoria, com uma sugestão tirada do
  seu histórico e a divisão essencial × livre × poupança.
- **Projeção** — os próximos meses, já com as parcelas contratadas, e um placar
  que confere o que a projeção disse com o que aconteceu.
- **Metas** — a reserva de emergência medida em meses de gasto essencial, e
  metas com o aporte mensal que falta para chegar.
- **Carteira** — posições, proventos, renda fixa e o que foi vendido, a partir do
  que o Pluggy traz da corretora.
- **13º, férias e FGTS** — para quem é CLT, quando e quanto cai. Para quem não é,
  o assunto some do app.
- **Boas-vindas e Ajuda** — o primeiro uso pergunta como você recebe e de onde
  vêm os dados; a Ajuda tem um guia para cada tela.

| | |
|---|---|
| ![Lançamentos](docs/prints/lancamentos.png) | ![Orçamento](docs/prints/orcamento.png) |
| ![Projeção](docs/prints/projecao.png) | ![Metas](docs/prints/metas.png) |
| ![Carteira](docs/prints/carteira.png) | ![Boas-vindas](docs/prints/boas-vindas.png) |

<details>
<summary>Tema claro</summary>

![Painel no tema claro](docs/prints/painel-claro.png)

</details>

## Instalar no Windows

1. Baixe o `Gastos-Setup-x.y.z.exe` em
   [Releases](https://github.com/MatheusBVieira/gastos/releases/latest).
2. O instalador ainda não é assinado, então o Windows avisa na primeira vez:
   clique em **Mais informações → Executar assim mesmo**.
3. Na primeira abertura, as boas-vindas fazem umas poucas perguntas. Quem já usa
   o Gastos em outro computador pode restaurar um backup ali mesmo.

**O app se atualiza sozinho.** Quando sai versão nova, ele baixa em segundo plano
e mostra **Atualizar** no topo — ou instala quando você fechar. Antes de abrir uma
versão nova, guarda uma cópia do banco em `%APPDATA%\Gastos\backups`.

**Bandeja e início com o Windows.** Em **Contas → Aplicativo** dá para abrir o
Gastos junto com o Windows (já minimizado, se quiser) e escolher o que o X da
janela faz: perguntar, minimizar na bandeja, perto do relógio, ou fechar o app.

Os dados ficam em `%APPDATA%\Gastos`. Desinstalar não apaga essa pasta.

## Seus dados

- Tudo fica no seu computador: um arquivo SQLite. Não há servidor do projeto nem
  telemetria.
- A única conexão externa é com a API do Pluggy, se você configurar, e só para
  **ler**. O código não tem nenhuma chamada de iniciação de pagamento: o app
  enxerga o dinheiro, nunca o move.
- O app sugere **quanto** guardar, nunca **onde** investir.
- A credencial do Pluggy é sua, fica cifrada no PC e nunca volta para a tela.
- No app instalado, o servidor local só atende quem traz o token da sessão.

Detalhes, e como reportar uma falha, em [SECURITY.md](SECURITY.md).

## Colocando os dados dentro

### Importar o extrato — sem cadastro em lugar nenhum

Em **Contas → Importar extrato**, escolha o arquivo:

- **Nubank:** extrato da conta em OFX ou CSV, e a fatura do cartão em CSV (marque
  *"É fatura de cartão"*).
- **Itaú:** extrato em OFX pelo internet banking.
- **Outros bancos:** procure "exportar extrato" em OFX — é o formato mais completo.

Importar o mesmo arquivo duas vezes não duplica nada.

### Pluggy — automático

1. Em [meu.pluggy.ai](https://meu.pluggy.ai), crie a sua conta e conecte seus
   bancos.
2. Em [dashboard.pluggy.ai](https://dashboard.pluggy.ai), crie uma aplicação e
   copie o **Client ID** e o **Client Secret**.
3. No Gastos, em **Contas**, cole os dois e clique em **Testar e salvar**.
4. Clique em **Conectar banco** e escolha o conector **Meu Pluggy** — ele traz de
   uma vez todos os bancos que você ligou lá.
5. **Sincronizar.**

> **Use só conectores que levam você para o app do banco.** Se alguma tela pedir
> a senha do banco, não conecte. No Open Finance você autoriza dentro do app do
> próprio banco, o consentimento é só de leitura, e dá para revogar a qualquer
> momento por lá.

## Rodando pelo código

Precisa de Node 22 ou mais novo.

```bash
npm install
npm run dev      # front em http://localhost:5173, API em http://localhost:3001
npm run demo     # o mesmo, com os dados fictícios dos prints (data/demo.db)
npm test
```

A API só escuta em `127.0.0.1`. O banco fica em `data/gastos.db`. Para o Pluggy
no modo de desenvolvimento, copie `.env.example` para `.env` — ou informe a
credencial em **Contas**, como no app instalado.

O app desktop é o mesmo servidor e o mesmo front dentro de uma janela do Electron:

```bash
npm run desktop:testar      # monta em release/win-unpacked, sem instalar
npm run desktop:instalador  # gera release/Gastos-Setup-<versão>.exe
npm run prints              # refaz os prints do README a partir da demonstração
```

## Como funciona

As decisões que fazem os números baterem — e que os apps prontos costumam errar.

**Data da compra e competência.** Uma compra do dia 28 no cartão que fecha no dia
28 e vence no dia 10 pesa no bolso no mês seguinte ao outro. A barra de cima troca
a leitura de todos os números: *data da compra* responde "quanto eu gastei neste
mês"; *competência* responde "quanto vou pagar neste mês". O vencimento vem do
fechamento e do vencimento que você configura para cada cartão.

**Parcela é uma compra só.** O extrato serve uma compra parcelada fatiada em
várias linhas, em formatos que nenhum regex genérico cobre com segurança
(`Pg *Loja Exemplo 1/12`, `LOJA *Exemplo01/24`). O app remove exatamente o sufixo
de parcela que o banco informou e agrupa as irmãs: mudar a categoria ou o apelido
de uma muda o de todas, e a parcela que chega no mês seguinte herda a decisão.
Sem esse agrupamento, o total comprometido se multiplica pelo número de parcelas
já pagas.

**Transferência entre contas suas não é receita nem despesa.** Com vários bancos,
o mesmo dinheiro aparece duas vezes: sai de um e entra no outro. Três detectores
tiram isso dos totais (`server/internal.ts`): o nome do titular no Pix, a razão
social de banco no pagamento de fatura, e o pareamento de uma saída com uma
entrada de mesmo valor em outra conta, em poucos dias.

**Pagamento de fatura.** Pagar a fatura de um cartão pela conta de outro banco
contaria as compras duas vezes. O app casa a despesa com o valor exato de uma
fatura sua, perto do vencimento; o que não casa vai para uma fila de decisão, e
qualquer linha pode sair dos totais com um clique.

**O que você decidiu na mão nunca é sobrescrito.** Categoria e "não contar"
guardam de onde vieram (`category_source`, `ignored_source`). Regra e heurística
rodam a cada sincronização, mas só onde você ainda não decidiu.

**Regras são dados, não código.** Moram na tabela `rules`, são editáveis na tela
*Regras* e rodam por prioridade — `MERCADO PAGO` precisa ser testado antes de
`MERCADO`, senão todo Pix vira supermercado. A tela mostra o que cada regra pegou
e qual vence quando duas casam.

**Alertas olham para agora.** Orçamento estourado ou no ritmo de estourar,
assinatura nova, assinatura que ficou mais cara, fatura acima da média, pagamento
de fatura contando em dobro. Assinatura de verdade é uma cobrança por mês, meses
seguidos, com valor praticamente igual — sem essa régua, qualquer restaurante
frequente vira "assinatura que subiu de preço". Dispensar um alerta vale para
aquele número: se piorar, ele volta.

**Projeção sem contar duas vezes.** Para cada categoria em cada mês futuro, o
projetado é `max(planejado, contratado)`, nunca a soma: a média dos meses
passados já inclui as parcelas daqueles meses.

## Estrutura

```
server/            API (Fastify + SQLite)
  schema.sql       o banco
  ingest.ts        o único lugar que escreve em transactions: Pluggy, OFX e CSV passam por aqui
  categorize.ts    regras, parcelas e IOF
  internal.ts      transferência entre contas suas e pagamento de fatura
  queries.ts       os números do Painel
  plan.ts          reserva, metas e indicadores
  projection.ts    os próximos meses
  alerts.ts        os alertas
  labor.ts         13º, férias e FGTS
  investments.ts   a carteira
  pluggy.ts        cliente da API do Pluggy (só leitura)
  profile.ts       perfil, boas-vindas e primeiros passos
  index.ts         as rotas
web/src/           React + Tailwind
electron/          o app desktop: processo principal, montagem e ícone
scripts/           testes, banco de demonstração e prints
```

## Publicando uma versão

```bash
npm version patch        # 1.0.0 → 1.0.1: cria o commit e a tag v1.0.1
git push --follow-tags
```

A tag dispara o workflow *Release*, que roda os testes, gera o instalador no
Windows e cria um **rascunho** de release com o instalador e o `latest.yml`.
Instale o rascunho, confira, e publique — só então os apps instalados enxergam
a versão nova.

## Licença

[MIT](LICENSE).
