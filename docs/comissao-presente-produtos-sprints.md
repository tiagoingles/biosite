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

Decisões do Tiago (04/12):
- Cada serviço ganha o campo "Comissão (%)" na lista de preços do Financeiro. Vazio = vale a % de cada barbeiro.
- Coluna nova `servicos_precos.comissao_pct` (migração aditiva `supabase/fase52-comissao-por-servico.sql`).
- Ao marcar Realizado, o atendimento grava a % do serviço, quando houver; senão, a do barbeiro. O mesmo ao trocar o barbeiro de
  um realizado e ao preencher o valor dos realizados que estavam sem preço (salvar o preço no Financeiro).
- O atendimento de assinante do clube continua com a comissão fixa do plano (`comissao_valor` vale no lugar da %).
- Nome com dois serviços juntos ("Corte + Luzes", do Trocar serviço ou da migração do Booksy) não está na lista: vale a % do
  barbeiro.
- Dom Manolo, 20% (autorizado): Luzes, Platinagem, Botox (sem o corte de cabelo), Limpeza de pele simples, Limpeza de pele
  completa com ozônio, Hidratação, Matizador, Colocação de Prótese Capilar e Manutenção de Prótese Capilar. "Botox + corte"
  fica em branco até a resposta do cliente; os outros serviços também ficam em branco.
- Depois do deploy: recalcular a % gravada nos realizados da Dom Manolo desde 01/12 cujo serviço tem % própria (os outros já
  estão certos: Manolo 50, Cleyton 45, João Vitor 40). Conferir com SELECT antes. Nomes combinados ficam como estão.

**Feito em 04/12 (fase 52).** `pctDaComissao(servico, barbeiro)` em `lib/comissao.js`; `servicoDaLista` em
`lib/pedidos-painel.js` (Realizado e trocar barbeiro); `salvarPreco` em `lib/financeiro.js` aceita `comissao` (sem o campo, a
% que já estava fica). Testes em `tests/comissao-servico.test.js`.

## Sprint 3: Comissão de produtos (teto 4 pontos)

Decisões do Tiago (04/12):
- `barbearias.comissao_produtos`: uma % para todos os produtos (vazio = sem comissão), editável no Financeiro. Na Dom Manolo,
  10 (autorizado). Vale também para a Prótese Capilar (produto de preço variável).
- `produto_movimentos.profissional_id` (pode ser nulo, `on delete set null`) e `comissao_pct` (a % do dia da venda).
- Na venda (aba Produtos e Caixa, `P.venderProduto`): campo "Quem vendeu", opcional. Sem barbeiro, não há comissão.
- Comissão do barbeiro = serviços + a % das vendas dele: no Financeiro (linha de produtos), no cartão de comissões do caixa e
  no custo "comissões" do resultado do dia e do Financeiro.
- As vendas antigas não têm quem vendeu e ficam sem comissão.

**Feito em 04/12 (fase 53).** `produto_movimentos.profissional_id` já existia desde a fase 19; a migração
`supabase/fase53-comissao-produtos.sql` acrescenta `barbearias.comissao_produtos` e `produto_movimentos.comissao_pct` e refaz
`produto_movimentar` igual à da fase 47 (conferido pelo md5 do banco), gravando também a % recebida. `comissaoDaVenda` em
`lib/comissao.js`; `comissoesDoPeriodo` soma as vendas (`produtos` = a parte dos produtos); `resumoDoPeriodo` põe a comissão
dos produtos no custo "comissões" (`comissoesProdutos`). O dono que não escolhe "Quem vendeu" deixa a venda sem barbeiro
(antes ela ia para o barbeiro ligado à conta do dono). Testes em `tests/comissao-produtos.test.js`.

Dados da Dom Manolo depois do deploy do Sprint 2: 20% nos 9 serviços autorizados; 4 atendimentos de prótese do Manolo (01 e
02/12) passaram de 50% para 20% (comissão de R$ 1.376,00 para R$ 550,40). Ficou como estava: "Corte de cabelo degradê +
Colocação de Prótese Capilar" (02/12, R$ 50, 50%), nome combinado.

## Extra do Sprint 2: comissão do combo (fase 54, pedido do Tiago em 04/12)

- O valor do atendimento combo se divide entre as partes na proporção do preço de cada serviço vendido separado; cada parte
  paga a sua % (a do serviço, quando houver; senão, a do barbeiro). No combo, a % própria da linha não vale.
- "Combo de" em cada serviço da lista de preços do Financeiro (coluna `servicos_precos.combo`, 2 a 4 nomes da lista). Um nome
  "A + B" fora da lista, com as partes na lista com o nome exato, conta como combo sozinho (preço = soma das partes).
- A % gravada é a média ponderada (`pctDaComissao` com `regraDoServico` de `lib/precos.js`), com 6 casas: `pedidos.comissao_pct`
  passou de numeric(5,2) para numeric(9,6) (só amplia; com 2 casas o arredondamento passaria de 1 centavo acima de R$ 200).
- Dom Manolo: "Botox + corte" = Botox (sem o corte de cabelo) + Corte social. Testes em `tests/comissao-combo.test.js`.
