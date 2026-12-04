-- Fase 51: Cartão presente (pedido da Dom Manolo, 04/12).
-- O dono às vezes dá o corte de presente. Ao marcar Realizado, a forma "presente" (Cartão presente) guarda o preço do serviço
-- como valor, para o barbeiro receber a comissão normal, mas não entra dinheiro: fica fora da gaveta, da taxa da maquininha,
-- do faturamento e do gasto do cliente.
-- Só para atendimentos: o check de produto_movimentos não muda (a venda de produto continua sem essa forma).
-- Aditivo: a lista de formas aceitas só cresce (todo registro antigo continua válido).

alter table public.pedidos drop constraint if exists pedidos_forma_pagamento_check;
alter table public.pedidos add constraint pedidos_forma_pagamento_check
  check (forma_pagamento is null or forma_pagamento in ('dinheiro', 'pix', 'debito', 'credito', 'parcelado', 'presente'));
