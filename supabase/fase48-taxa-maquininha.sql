-- Fase 48: taxa da maquininha, opcional (pedido do Tiago, 03/12).
-- O dono pode informar quanto a maquininha cobra (em %) no débito, no crédito à vista e no crédito parcelado. Com a taxa
-- informada, o resultado do dia (aba Caixa) e o Financeiro descontam essa taxa como custo. Sem taxa, nada muda.
-- A forma de pagamento ganha "parcelado" (crédito parcelado), para a taxa do parcelado valer na hora de marcar Realizado ou vender.
-- Aditivo: três colunas novas, vazias, e a lista de formas aceitas só cresce (todo registro antigo continua válido).

alter table public.barbearias add column if not exists taxa_debito numeric(5,2)
  check (taxa_debito is null or (taxa_debito >= 0 and taxa_debito <= 30));
alter table public.barbearias add column if not exists taxa_credito numeric(5,2)
  check (taxa_credito is null or (taxa_credito >= 0 and taxa_credito <= 30));
alter table public.barbearias add column if not exists taxa_parcelado numeric(5,2)
  check (taxa_parcelado is null or (taxa_parcelado >= 0 and taxa_parcelado <= 30));

alter table public.pedidos drop constraint if exists pedidos_forma_pagamento_check;
alter table public.pedidos add constraint pedidos_forma_pagamento_check
  check (forma_pagamento is null or forma_pagamento in ('dinheiro', 'pix', 'debito', 'credito', 'parcelado'));

alter table public.produto_movimentos drop constraint if exists produto_movimentos_forma_pagamento_check;
alter table public.produto_movimentos add constraint produto_movimentos_forma_pagamento_check
  check (forma_pagamento is null or forma_pagamento in ('dinheiro', 'pix', 'debito', 'credito', 'parcelado'));
