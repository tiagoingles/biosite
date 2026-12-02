-- Fase 43: produto de preço variável (a peça da prótese capilar da Dom Manolo).
-- Pedido do Tiago, 02/12: a peça tem custo e preço que mudam a cada compra e a cada venda. Na hora de vender, o dono
-- diz "pegou por X e vendeu por Y" e o Financeiro calcula o lucro de cada venda.
-- Aditivo: uma coluna nova (falsa em todos os produtos de hoje) e a função de venda, com a mesma assinatura.
-- Produto de preço variável não usa estoque: a venda não baixa nada e não gera aviso de estoque baixo.
-- Quem não manda preco_unit/custo_unit (todos os produtos de hoje) continua funcionando como na fase 31.

alter table public.produtos add column if not exists preco_variavel boolean not null default false;

-- Igual à da fase 31, mais o produto de preço variável: a venda grava o custo (p.custo_unit) e o preço (p.preco_unit)
-- informados na hora, sem mexer no estoque. Para ele, só existe venda (entrada e ajuste de estoque não fazem sentido).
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

  -- Preço variável: o custo e o preço vêm da venda; o estoque não muda e não há aviso de estoque baixo
  if r.preco_variavel then
    if v_tipo <> 'venda' then
      return jsonb_build_object('erro', 'sem_estoque');
    end if;
    if v_custo is null or v_preco is null or v_custo < 0 or v_preco < 0 or v_custo > 100000 or v_preco > 100000 then
      raise exception 'valores da venda invalidos' using errcode = '22023';
    end if;
    insert into produto_movimentos (barbearia_id, produto_id, tipo, quantidade, preco_unit, custo_unit, profissional_id, forma_pagamento)
    values (v_barb, v_prod, 'venda', -abs(v_qtd), v_preco, v_custo, v_prof, v_forma);
    return jsonb_build_object('estoque', r.estoque, 'minimo', r.estoque_minimo, 'cruzou', false);
  end if;

  v_delta := case v_tipo when 'entrada' then abs(v_qtd) when 'venda' then -abs(v_qtd) else v_qtd end;
  v_novo := r.estoque + v_delta;
  if v_tipo = 'entrada' and v_custo is not null then
    update produtos set custo = v_custo where id = v_prod;
  end if;
  insert into produto_movimentos (barbearia_id, produto_id, tipo, quantidade, preco_unit, custo_unit, profissional_id, forma_pagamento)
  values (v_barb, v_prod, v_tipo, v_delta,
          case when v_tipo = 'venda' then r.preco end,
          case when v_tipo = 'entrada' then coalesce(v_custo, r.custo) when v_tipo = 'venda' then r.custo end,
          v_prof,
          case when v_tipo = 'venda' then v_forma end);
  update produtos set estoque = v_novo where id = v_prod;
  return jsonb_build_object('estoque', v_novo, 'minimo', r.estoque_minimo,
                            'cruzou', r.estoque > r.estoque_minimo and v_novo <= r.estoque_minimo);
end;
$$;
revoke all on function public.produto_movimentar(jsonb) from public, anon, authenticated;
grant execute on function public.produto_movimentar(jsonb) to service_role;
