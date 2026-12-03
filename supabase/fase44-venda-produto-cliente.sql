-- Fase 44: a venda de produto pode ficar ligada a um cliente da carteira (pedido do Tiago, 02/12).
-- Pensado na peça da prótese capilar: o dono escolhe para quem vendeu e a compra entra na ficha do cliente, junto com os
-- atendimentos (serviços). Vale para qualquer produto; a escolha do cliente é opcional.
-- Aditivo: uma coluna nova (vazia em todas as vendas de hoje), um índice e a função de venda, com a mesma assinatura.
-- Se o cliente pedir para apagar os dados (LGPD), a venda continua no Financeiro, só sem o vínculo (on delete set null).
-- Quem não manda cliente_id (todas as vendas de hoje) continua funcionando como na fase 43.

alter table public.produto_movimentos add column if not exists cliente_id uuid references public.clientes(id) on delete set null;
create index if not exists produto_movimentos_cliente on public.produto_movimentos (cliente_id, dia desc) where cliente_id is not null;

-- Igual à da fase 43, mais o cliente da venda (p.cliente_id): tem de ser da mesma barbearia, e só a venda leva cliente.
create or replace function public.produto_movimentar(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_barb uuid := (p->>'barbearia_id')::uuid;
  v_prod uuid := (p->>'produto_id')::uuid;
  v_tipo text := p->>'tipo';
  v_qtd int := (p->>'quantidade')::int;
  v_custo numeric := nullif(p->>'custo_unit', '')::numeric;
  v_preco numeric := nullif(p->>'preco_unit', '')::numeric;
  v_prof uuid := nullif(p->>'profissional_id', '')::uuid;
  v_forma text := nullif(p->>'forma_pagamento', '');
  v_cli uuid := nullif(p->>'cliente_id', '')::uuid;
  r record;
  v_delta int;
  v_novo int;
begin
  if v_tipo not in ('entrada', 'venda', 'ajuste') or v_qtd is null or v_qtd = 0 or abs(v_qtd) > 100000 then
    raise exception 'movimento invalido' using errcode = '22023';
  end if;
  select id, estoque, estoque_minimo, preco, custo, preco_variavel into r from produtos where id = v_prod and barbearia_id = v_barb for update;
  if not found then
    return jsonb_build_object('erro', 'produto');
  end if;

  -- Cliente da venda: o servidor já conferiu; aqui só garante que não é de outra barbearia e que não vai em reposição
  if v_cli is not null and (v_tipo <> 'venda' or not exists (select 1 from clientes where id = v_cli and barbearia_id = v_barb)) then
    raise exception 'cliente invalido' using errcode = '22023';
  end if;

  -- Preço variável: o custo e o preço vêm da venda; o estoque não muda e não há aviso de estoque baixo
  if r.preco_variavel then
    if v_tipo <> 'venda' then
      return jsonb_build_object('erro', 'sem_estoque');
    end if;
    if v_custo is null or v_preco is null or v_custo < 0 or v_preco < 0 or v_custo > 100000 or v_preco > 100000 then
      raise exception 'valores da venda invalidos' using errcode = '22023';
    end if;
    insert into produto_movimentos (barbearia_id, produto_id, tipo, quantidade, preco_unit, custo_unit, profissional_id, forma_pagamento, cliente_id)
    values (v_barb, v_prod, 'venda', -abs(v_qtd), v_preco, v_custo, v_prof, v_forma, v_cli);
    return jsonb_build_object('estoque', r.estoque, 'minimo', r.estoque_minimo, 'cruzou', false);
  end if;

  v_delta := case v_tipo when 'entrada' then abs(v_qtd) when 'venda' then -abs(v_qtd) else v_qtd end;
  v_novo := r.estoque + v_delta;
  if v_tipo = 'entrada' and v_custo is not null then
    update produtos set custo = v_custo where id = v_prod;
  end if;
  insert into produto_movimentos (barbearia_id, produto_id, tipo, quantidade, preco_unit, custo_unit, profissional_id, forma_pagamento, cliente_id)
  values (v_barb, v_prod, v_tipo, v_delta,
          case when v_tipo = 'venda' then r.preco end,
          case when v_tipo = 'entrada' then coalesce(v_custo, r.custo) when v_tipo = 'venda' then r.custo end,
          v_prof,
          case when v_tipo = 'venda' then v_forma end,
          case when v_tipo = 'venda' then v_cli end);
  update produtos set estoque = v_novo where id = v_prod;
  return jsonb_build_object('estoque', v_novo, 'minimo', r.estoque_minimo,
                            'cruzou', r.estoque > r.estoque_minimo and v_novo <= r.estoque_minimo);
end;
$$;
revoke all on function public.produto_movimentar(jsonb) from public, anon, authenticated;
grant execute on function public.produto_movimentar(jsonb) to service_role;
