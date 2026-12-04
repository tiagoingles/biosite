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
  const doBarbeiro = Number(barbeiro.comissao_pct);
  const propria = (s) => (s && s.comissao_pct !== null && s.comissao_pct !== undefined && s.comissao_pct !== "" ? Number(s.comissao_pct) : null);
  // Combo (fase 54): o valor se divide entre as partes na proporção do preço de cada uma vendida separada, e cada parte paga a
  // sua % (a do serviço, se tiver; senão, a do barbeiro). Grava a média ponderada com 6 casas: a comissão acompanha o valor
  // (Ajustar) e o arredondamento erra no máximo 1 centavo. No combo, a % própria da linha não vale.
  if (servico && Array.isArray(servico.partes) && servico.partes.length >= 2) {
    const total = servico.partes.reduce((t, p) => t + (Number(p.preco) || 0), 0);
    if (total > 0) {
      const ponderada = servico.partes.reduce((t, p) => { const pct = propria(p); return t + (Number(p.preco) || 0) * (pct === null ? doBarbeiro : pct); }, 0) / total;
      return Math.round(ponderada * 1e6) / 1e6;
    }
  }
  const doServico = propria(servico);
  return doServico === null ? doBarbeiro : doServico;
}

// Comissão sobre um valor fixo (fase 55, pedido da Dom Manolo, 04/12): no "Corte infantil com certificado de 1• corte" (R$ 40),
// a % do barbeiro vale sempre sobre R$ 35 (o resto é o certificado). servico.comissao_base = esse valor; pct = a % que vai
// ser gravada (pctDaComissao). Devolve a comissão em reais, para gravar em comissao_valor: ela fica igual mesmo se o valor do
// atendimento mudar depois (Ajustar). null = a % vale sobre o valor cobrado (serviço sem base, combo ou sem barbeiro).
function comissaoFixaDe(servico, pct) {
  if (!servico || pct === null || pct === undefined || pct === "") return null;
  if (Array.isArray(servico.partes) && servico.partes.length >= 2) return null;
  const base = servico.comissao_base === null || servico.comissao_base === undefined || servico.comissao_base === "" ? 0 : Number(servico.comissao_base);
  if (!(base > 0)) return null;
  return Math.round(base * Number(pct)) / 100;
}

// Comissão de quem vendeu um produto (fase 53): a % gravada na venda (a dos produtos da barbearia no dia da venda) vezes o valor
// vendido. Venda sem quem vendeu, ou de antes da fase 53 (sem %), não tem comissão. A quantidade da venda vem negativa.
function comissaoDaVenda(v) {
  if (!v || !v.profissional_id || v.comissao_pct == null || v.comissao_pct === "") return 0;
  return (Math.abs(Number(v.quantidade) || 0) * (Number(v.preco_unit) || 0) * (Number(v.comissao_pct) || 0)) / 100;
}

module.exports = { comissaoDe, pctDaComissao, comissaoFixaDe, comissaoDaVenda };
