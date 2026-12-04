-- Fase 54: comissão do combo (pedido do Tiago, 04/12).
-- No combo (ex.: "Botox + corte" = Botox (sem o corte de cabelo) + Corte social), o valor do atendimento se divide entre as
-- partes na proporção do preço de cada uma vendida separada, e cada parte paga a sua %: a do serviço, quando houver (20% no
-- botox); senão, a do barbeiro. O dono marca as partes em "Combo de", na lista de preços do Financeiro (coluna nova combo).
-- Um atendimento "A + B" que não está na lista, mas cujas partes estão, conta como combo dessas partes sem configurar nada.
-- A % gravada no atendimento é a média ponderada das partes (lib/comissao.js). Com 2 casas ela erraria mais de 1 centavo em
-- combos acima de R$ 200; por isso pedidos.comissao_pct passa a ter 6 casas. Só amplia: todo valor gravado continua igual
-- (50.00 vira 50.000000) e nenhuma tela depende do número de casas (todas usam Number()).

alter table public.servicos_precos add column if not exists combo text[]
  check (combo is null or cardinality(combo) between 2 and 4);

alter table public.pedidos alter column comissao_pct type numeric(9,6);
