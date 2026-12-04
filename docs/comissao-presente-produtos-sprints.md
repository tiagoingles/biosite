# Cartão presente e comissão por tipo (pedido da Dom Manolo, 04/12)

O que o cliente pediu (WhatsApp, repassado pelo Tiago em 04/12):
- **Cartão presente** como forma de pagamento. O Manolo às vezes dá o corte de presente; se o valor for zerado, o barbeiro
  perde a comissão. Mesmo no cartão presente o barbeiro recebe a comissão ("o barbeiro trabalhou, então merece receber").
- **Comissões diferentes:** cortes e os outros serviços = a % de cada barbeiro (hoje Manolo 50, Cleyton Santos 45, João Vitor 40);
  serviços com custo maior para a barbearia = 20% (luzes, platinagem, botox, limpeza de pele, hidratação, matização);
  qualquer produto = 10%.

Orçamento: medidor semanal em 80% em 04/12 (zera segunda 07/12, 18h de Brasília). Teto total de 10 pontos (metade do que
sobra), o resto fica de reserva. Cada sprint numa sessão nova, com `get_usage` no começo e no fim; ao chegar no teto, parar num
ponto seguro (testes verdes, commit feito, nada pela metade no ar) e contar onde parou.

## Sprint 1: Cartão presente (teto 3 pontos)

Decisões (contadas ao Tiago, ele pode mudar):
- Forma nova `presente`, com o nome "Cartão presente", só para atendimentos. A venda de produto não muda.
- O atendimento guarda o preço do serviço como Valor, então a comissão sai normal.
- Não entra dinheiro: fica fora da gaveta, sem taxa da maquininha e fora do faturamento e das receitas (Financeiro e Resultado
  do dia). A comissão conta como custo. Aparece como informação: "Cartão presente: R$ X (não entra dinheiro)".
- O gasto e o ticket do cliente não somam o presente (o cliente não pagou).

Onde mexer: os mesmos lugares em que `parcelado` entrou na fase 48 (`git show af4eaa5 --stat`): o check de
`pedidos.forma_pagamento` (migração aditiva `supabase/fase51-cartao-presente.sql`), as listas de formas no servidor e nas telas
(a pergunta da forma ao marcar Realizado, o Ajustar do caixa, os nomes das formas) e a soma das receitas em
`lib/financeiro-calculo.js` e `lib/caixa.js`. Cuidado: `FORMAS_PAGAMENTO` também valida a venda de produto, e o check de
`produto_movimentos` não aceita `presente`.

Pronto quando: há testes novos (presente fora da receita e da gaveta, comissão contando, venda de produto recusando presente);
`npm test` verde; lint com 0 erros; `sincronizar-criador --checar`; migração aplicada antes do push; deploy conferido; fumaça ok;
sem erro na Vercel.

**Feito em 04/12 (fase 51).** `FORMAS_ATENDIMENTO` (= as formas da venda + `presente`) e `pagou(p)` em
`lib/financeiro-calculo.js`; `FORMAS_PAGAMENTO` continua sendo a lista da venda de produto. O presente conta como atendimento
(a linha "Serviços" do resultado conta só os pagos), fica fora também da tela Hoje (faturamento e ticket) e do "faturou" das
campanhas. Na comissão de cada barbeiro, "serviços" é só o pago e o presente aparece à parte ("cartão presente R$ X").
Testes em `tests/cartao-presente.test.js`.

## Sprint 2: Comissão por serviço (teto 3 pontos)

- Coluna nova `servicos_precos.comissao_pct` (vazio = a % do barbeiro), editada no Financeiro, na lista de preços dos serviços.
- Ao marcar Realizado, a % gravada no atendimento passa a ser a do serviço, quando houver; senão, a do barbeiro (hoje
  `lib/pedidos-painel.js` grava `prof.comissao_pct`). O mesmo ao trocar o barbeiro ou o serviço.
- Dom Manolo, 20% (lista a confirmar com o Tiago): Luzes, Platinagem, Botox (sem o corte de cabelo), Limpeza de pele simples,
  Limpeza de pele completa com ozônio, Hidratação, Matizador. Em aberto: Botox + corte, prótese (Colocação, Manutenção),
  Tintura e os serviços com pigmentação.
- Os atendimentos já realizados não mudam sozinhos. Corrigir os de dezembro só com o OK do Tiago.

## Sprint 3: Comissão de produtos (teto 4 pontos)

- `barbearias.comissao_produtos`: uma % para todos os produtos (vazio = sem comissão). Na Dom Manolo, 10.
- `produto_movimentos.profissional_id` e `comissao_pct` (a % do dia da venda). Ao registrar a venda (aba Produtos e Caixa):
  campo "Quem vendeu", opcional.
- Comissão do barbeiro = serviços + a % das vendas dele: no Financeiro (linha "produtos"), no cartão do caixa e no custo
  "comissões" do resultado.
- Em aberto: a Prótese Capilar (produto de preço variável) também tem os 10%?
