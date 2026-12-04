// Comissão do barbeiro num atendimento: valor fixo (atendimento de assinante do clube, que não paga no
// balcão) ou porcentagem do valor do serviço.
function comissaoDe(p) {
  if (p && p.comissao_valor != null) return Number(p.comissao_valor) || 0;
  return ((Number(p && p.valor) || 0) * (Number(p && p.comissao_pct) || 0)) / 100;
}

// Qual % gravar no atendimento (fase 52, pedido da Dom Manolo): a do serviço, quando o dono definiu uma na lista de preços do
// Financeiro (ex.: Luzes 20%); senão, a do barbeiro. servico = a linha de servicos_precos (ou null, se o nome não está na
// lista); barbeiro = { comissao_pct }. Sem barbeiro não há comissão (null).
function pctDaComissao(servico, barbeiro) {
  if (!barbeiro) return null;
  const doServico = servico ? servico.comissao_pct : null;
  if (doServico !== null && doServico !== undefined && doServico !== "") return Number(doServico);
  return Number(barbeiro.comissao_pct);
}

// Comissão de quem vendeu um produto (fase 53): a % gravada na venda (a dos produtos da barbearia no dia da venda) vezes o valor
// vendido. Venda sem quem vendeu, ou de antes da fase 53 (sem %), não tem comissão. A quantidade da venda vem negativa.
function comissaoDaVenda(v) {
  if (!v || !v.profissional_id || v.comissao_pct == null || v.comissao_pct === "") return 0;
  return (Math.abs(Number(v.quantidade) || 0) * (Number(v.preco_unit) || 0) * (Number(v.comissao_pct) || 0)) / 100;
}

module.exports = { comissaoDe, pctDaComissao, comissaoDaVenda };
