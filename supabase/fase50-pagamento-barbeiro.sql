-- Fase 50 (pedido do Tiago, 03/12): pagar o barbeiro pelo Financeiro, também fora da gaveta.
-- O pagamento pela gaveta continua sendo a retirada "Pagar barbeiro" do caixa (caixa_movimentos, categoria 'vale').
-- Aqui fica o que foi pago por Pix ou com dinheiro que não saiu do caixa. Os dois descontam da comissão do barbeiro
-- (lib/financeiro-calculo.js, comissoesDoPeriodo). Não entra no lucro: a comissão já é custo; pagar só acerta a conta.
create table if not exists public.comissao_pagamentos (
  id uuid primary key default gen_random_uuid(),
  barbearia_id uuid not null references public.barbearias(id) on delete cascade,
  profissional_id uuid not null references public.profissionais(id) on delete cascade,
  dia date not null,
  valor numeric(10,2) not null check (valor > 0),
  forma text not null default 'pix' check (forma in ('pix', 'dinheiro')),
  motivo text not null default '' check (char_length(motivo) <= 80),
  criado_em timestamptz not null default now()
);
create index if not exists comissao_pagamentos_dia on public.comissao_pagamentos (barbearia_id, dia);

alter table public.comissao_pagamentos enable row level security;
