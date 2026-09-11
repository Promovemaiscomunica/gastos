# Segurança

O Gastos lê extrato bancário. Segurança aqui não é detalhe — é o motivo de ele
funcionar do jeito que funciona.

## O que o app faz com os seus dados

- **Tudo fica no seu computador.** Um arquivo SQLite em `%APPDATA%\Gastos` no
  app instalado, ou em `data/` rodando pelo código. Não há nuvem, conta,
  servidor do projeto nem telemetria.
- **Só leitura.** A única conexão externa é com a API do
  [Pluggy](https://pluggy.ai), e só se você configurar. O código não tem
  nenhuma chamada de iniciação de pagamento, e não vai ter: o app enxerga o
  dinheiro, nunca o move.
- **Sem recomendação de investimento.** O app sugere quanto guardar, nunca onde
  investir.
- **A credencial do Pluggy é sua.** Cada pessoa usa a própria. Ela é testada
  antes de salvar, fica cifrada com o cofre do Windows (DPAPI) e nunca volta
  para a tela. Nenhuma credencial vai dentro do instalador.
- **Servidor local fechado.** No app instalado, a interface conversa com um
  servidor em `127.0.0.1` que exige um token aleatório, gerado a cada abertura,
  em toda requisição. Outro programa no PC que descubra a porta recebe 401.
- **Atualizações.** Vêm dos Releases deste repositório, e o download é
  conferido por hash (SHA-512) antes de instalar. O instalador ainda não é
  assinado com certificado de código.

## Encontrou uma falha?

Não abra uma issue pública. Use **Report a vulnerability**, na aba *Security*
deste repositório, e descreva como reproduzir. A resposta vem por lá.
