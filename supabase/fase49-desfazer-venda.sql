-- Fase 49: ajustar e desfazer a venda de produto pela aba Caixa (pedido do Tiago, 03/12).
-- Ajustar (valor e forma de pagamento) é um PATCH simples em produto_movimentos, feito pelo servidor (lib/produtos.js).
-- Desfazer precisa de duas mudanças juntas: apagar a venda e devolver as unidades ao estoque. Esta função faz as duas
-- na mesma transação. Produto de preço variável (a prótese) não usa estoque: só a venda sai.
-- Só acrescenta uma função; não muda tabela nem dado existente.
-- p: { barbearia_id, movimento_id } -> { produto, unidades, estoque } ou { erro: 'venda' }

create or replace function public.produto_desfazer_venda(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_barb uuid := (p->>'barbearia_id')::uuid;
  v_mov uuid := (p->>'movimento_id')::uuid;
  m record;
  r record;
  v_estoque int;
begin
  select id, produto_id, quantidade into m
    from produto_movimentos
   where id = v_mov and barbearia_id = v_barb and tipo = 'venda'
   for update;
  if not found then
    return jsonb_build_object('erro', 'venda');
  end if;

  select id, nome, estoque, preco_variavel into r
    from produtos
   where id = m.produto_id and barbearia_id = v_barb
   for update;
  if not found then
    return jsonb_build_object('erro', 'venda');
  end if;

  delete from produto_movimentos where id = m.id;

  if r.preco_variavel then
    v_estoque := null;
  else
    update produtos set estoque = estoque + abs(m.quantidade) where id = r.id returning estoque into v_estoque;
  end if;

  return jsonb_build_object('produto', r.nome, 'unidades', abs(m.quantidade), 'estoque', v_estoque);
end;
$$;

revoke all on function public.produto_desfazer_venda(jsonb) from public, anon, authenticated;
grant execute on function public.produto_desfazer_venda(jsonb) to service_role;
