-- Fase 55 (04/12, pedidos da Dom Manolo). Só acrescenta colunas (nada que já existe muda).

-- 1) Comissão sobre um valor fixo: no "Corte infantil com certificado de 1• corte" (R$ 40), a % do barbeiro vale sempre
--    sobre R$ 35 (o resto é o certificado). Vazio = a % vale sobre o valor cobrado. Ao marcar Realizado, a comissão em
--    reais fica gravada em pedidos.comissao_valor (lib/comissao.js, comissaoFixaDe).
alter table public.servicos_precos add column if not exists comissao_base numeric(10,2)
  check (comissao_base is null or comissao_base > 0);

-- 2) Gorjeta para o barbeiro: paga junto com o atendimento, na mesma forma, e vai inteira para ele. Não é receita da
--    barbearia: entra na gaveta (dinheiro), na conta de cada forma e na taxa da maquininha, e soma no que falta pagar ao barbeiro.
alter table public.pedidos add column if not exists gorjeta numeric(10,2)
  check (gorjeta is null or gorjeta >= 0);
