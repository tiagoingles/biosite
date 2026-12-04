// Contas do Financeiro, sem acesso ao banco: recebe as linhas já lidas e monta o que as telas mostram.
// Faturamento = atendimentos realizados (valor gravado no atendimento).
// Mensalidades do clube = pagamentos registrados no "Recebi", no dia do registro.
// Produtos = vendas registradas (preço e custo do momento): entram no faturamento e o custo sai do lucro.
// Caixa (fase 35): gasto pago com o dinheiro da gaveta sai do lucro; a sobra ou a falta do fechamento entra.
// Lucro = faturamento + mensalidades + produtos − comissões − gastos fixos (proporcionais) − compras de insumos
//         − custo dos produtos − taxa da maquininha (se o dono informou) − gastos pagos pelo caixa ± sobras e faltas do caixa.
const { comissaoDe, comissaoDaVenda } = require("./comissao");

// ---------- datas ----------
function somaDias(iso, n) {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
// Quantidade de dias entre duas datas, contando as duas pontas
function diasEntre(a, b) {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5) + 1;
}
function inicioMes(iso) {
  return iso.slice(0, 8) + "01";
}
function inicioTrimestre(iso) {
  const [y, m] = iso.split("-").map(Number);
  const mes = Math.floor((m - 1) / 3) * 3 + 1;
  return `${y}-${String(mes).padStart(2, "0")}-01`;
}

// Períodos do resumo. O gasto fixo (valor mensal) entra proporcional aos dias do período:
// valor ÷ 30 por dia. Assim, o dia, a semana e o mês parcial ficam comparáveis.
function periodosDe(hoje) {
  const mes = inicioMes(hoje);
  const tri = inicioTrimestre(hoje);
  return {
    dia: { rotulo: "Dia", de: hoje, ate: hoje, fator: 1 / 30 },
    semana: { rotulo: "Semana (7 dias)", de: somaDias(hoje, -6), ate: hoje, fator: 7 / 30 },
    ultimos30: { rotulo: "Últimos 30 dias", de: somaDias(hoje, -29), ate: hoje, fator: 1 },
    mes: { rotulo: "Mês até hoje", de: mes, ate: hoje, fator: diasEntre(mes, hoje) / 30 },
    trimestre: { rotulo: "Trimestre", de: tri, ate: hoje, fator: diasEntre(tri, hoje) / 30 },
  };
}

// Primeiro dia que o Financeiro precisa ler (o trimestre ou os últimos 30 dias, o que vier antes)
function inicioDaLeitura(hoje) {
  const p = periodosDe(hoje);
  return [p.trimestre.de, p.ultimos30.de].sort()[0];
}

// ---------- números ----------
const soma = (lista) => lista.reduce((t, n) => t + n, 0);
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Forma de pagamento (fase 31): escolhida ao marcar o atendimento como realizado e na venda de produto
// "parcelado" = crédito parcelado (fase 48: a maquininha cobra uma taxa diferente do crédito à vista)
const FORMAS_PAGAMENTO = ["dinheiro", "pix", "debito", "credito", "parcelado"];
// Cartão presente (fase 51, pedido da Dom Manolo, 04/12): só no atendimento; a venda de produto não aceita. O dono deu o
// serviço de presente: o atendimento guarda o preço do serviço como valor, e o barbeiro recebe a comissão normal (ela conta
// como custo). Mas não entra dinheiro: fica fora da gaveta, da taxa da maquininha, do faturamento, das receitas e do gasto do cliente.
const PRESENTE = "presente";
const FORMAS_ATENDIMENTO = [...FORMAS_PAGAMENTO, PRESENTE];
// O cliente pagou pelo atendimento (não foi cartão presente)
const pagou = (x) => x.forma_pagamento !== PRESENTE;
// Gorjeta para o barbeiro (fase 55, pedido da Dom Manolo, 04/12): o cliente paga junto com o atendimento, na mesma forma, e
// ela vai inteira para o barbeiro. Não é receita da barbearia (fica fora do faturamento, das receitas, do ticket e do gasto do
// cliente), mas o dinheiro passou por ela: entra na conta de cada forma (a gaveta tem a de dinheiro; a maquininha cobra a taxa
// sobre a de cartão, e a taxa é custo da barbearia) e soma no que falta pagar ao barbeiro. No cartão presente não há gorjeta.
const gorjetaDe = (x) => (pagou(x) ? Number(x.gorjeta) || 0 : 0);
// Quanto entrou em cada forma (atendimentos com a gorjeta e produtos); "sem" = registro sem forma (antigo ou do clube).
// "presente" é só informação: não entrou dinheiro, e nenhum total de entrada soma essa chave.
function porForma(feitos, vendas) {
  const t = { dinheiro: 0, pix: 0, debito: 0, credito: 0, parcelado: 0, presente: 0, sem: 0 };
  const chave = (f) => (FORMAS_ATENDIMENTO.includes(f) ? f : "sem");
  feitos.forEach((x) => (t[chave(x.forma_pagamento)] += (Number(x.valor) || 0) + gorjetaDe(x)));
  vendas.forEach((v) => (t[chave(v.forma_pagamento)] += -v.quantidade * (Number(v.preco_unit) || 0)));
  Object.keys(t).forEach((k) => (t[k] = r2(t[k])));
  return t;
}

// Taxa da maquininha (fase 48, opcional; pedido do Tiago, 03/12): o dono informa a % que a maquininha cobra no débito, no
// crédito à vista e no crédito parcelado. A taxa vale sobre o que entrou em cada uma dessas formas (atendimentos e produtos) e
// sai do lucro. Forma sem taxa informada não paga nada; dinheiro e Pix não pagam taxa.
const FORMAS_COM_TAXA = ["debito", "credito", "parcelado"];
// Linha da barbearia (taxa_debito, taxa_credito, taxa_parcelado) -> { debito, credito, parcelado }, null onde não informou
function taxasDe(b) {
  const t = {};
  FORMAS_COM_TAXA.forEach((f) => {
    const v = b ? b["taxa_" + f] : null;
    t[f] = v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
  });
  return t;
}
function taxaDaMaquininha(pf, taxas) {
  if (!taxas) return 0;
  return r2(soma(FORMAS_COM_TAXA.map((f) => ((Number(pf[f]) || 0) * (Number(taxas[f]) || 0)) / 100)));
}

// Retirada do caixa (fase 35): para onde foi o dinheiro da gaveta.
//   despesa = pagou um gasto (sai do lucro) · vale = adiantou a um barbeiro (desconta da comissão dele)
//   dono = o dono tirou para ele · guardar = cofre ou banco. Retirada antiga, sem categoria, conta como guardar.
const CATEGORIAS_RETIRADA = ["despesa", "vale", "dono", "guardar"];
function categoriaDe(m) {
  return CATEGORIAS_RETIRADA.includes(m.categoria) ? m.categoria : "guardar";
}
// Soma das retiradas (só as linhas de retirada) por categoria
function retiradasPorCategoria(retiradas) {
  const t = { despesa: 0, vale: 0, dono: 0, guardar: 0 };
  retiradas.forEach((m) => (t[categoriaDe(m)] += Number(m.valor) || 0));
  Object.keys(t).forEach((k) => (t[k] = r2(t[k])));
  return t;
}

// Produto de preço variável (fase 43, a peça da prótese): cada venda grava o custo ("pegou por") e o preço ("vendeu por")
// do dia. O lucro de cada venda sai daí e pode ser negativo (prejuízo). Esse lucro já entra no lucro dos produtos do
// período (custo e preço são os do movimento); aqui só se monta o detalhe, venda por venda e o total por produto.
// vendas: linhas de produto_movimentos (quantidade negativa); variaveis: os produtos de preço variável, [{ id, nome }]
function vendasVariaveisDe(vendas, variaveis) {
  const nomes = new Map((variaveis || []).map((p) => [p.id, p.nome]));
  return vendas
    .filter((v) => nomes.has(v.produto_id))
    .sort((a, b) => String(b.dia).localeCompare(String(a.dia)) || String(b.criado_em || "").localeCompare(String(a.criado_em || "")))
    .map((v) => {
      const unidades = -Number(v.quantidade) || 0;
      const pegouPor = r2(v.custo_unit);
      const vendeuPor = r2(v.preco_unit);
      // clienteId: para quem foi a venda (fase 44, opcional); o nome entra em lib/financeiro.js, que lê a carteira
      return { id: v.id, dia: v.dia, produtoId: v.produto_id, produto: nomes.get(v.produto_id), unidades, pegouPor, vendeuPor, lucro: r2((vendeuPor - pegouPor) * unidades), forma: FORMAS_PAGAMENTO.includes(v.forma_pagamento) ? v.forma_pagamento : null, clienteId: v.cliente_id || null };
    });
}
function totaisVariaveis(linhas) {
  const por = new Map();
  linhas.forEach((v) => {
    const t = por.get(v.produtoId) || { produtoId: v.produtoId, produto: v.produto, vendas: 0, unidades: 0, vendido: 0, custo: 0, lucro: 0 };
    t.vendas += 1;
    t.unidades += v.unidades;
    t.vendido += v.vendeuPor * v.unidades;
    t.custo += v.pegouPor * v.unidades;
    t.lucro += v.lucro;
    por.set(v.produtoId, t);
  });
  return [...por.values()].map((t) => ({ ...t, vendido: r2(t.vendido), custo: r2(t.custo), lucro: r2(t.lucro) }));
}

// A prótese (produto de preço variável) aparece separada dos demais produtos (fase 45), para a peça de milhares de reais não
// confundir os números do balcão. Os totais (produtos, custoProdutos, lucroProdutos, entradas e lucro) continuam somando tudo:
// "comuns" + "protese" dão o mesmo valor. idsVariaveis: ids dos produtos de preço variável (Set).
// Produtos que contam como prótese (aba Prótese e grupo "Prótese" do Financeiro): o de preço variável (fase 43) e, desde 04/12,
// os de estoque cujo nome começa com "Prótese". A Dom Manolo cadastra cada modelo como produto, com custo, preço e estoque
// ("Prótese híbrida recife"), e a venda não aparecia na aba Prótese. Filtro do PostgREST para a tabela produtos.
const FILTRO_PROTESE = "or=(preco_variavel.eq.true,nome.ilike.Prótese*,nome.ilike.Protese*)";

function grupoDeVendas(lista) {
  const vendido = soma(lista.map((v) => -v.quantidade * (Number(v.preco_unit) || 0)));
  const custo = soma(lista.map((v) => -v.quantidade * (Number(v.custo_unit) || 0)));
  return { vendas: lista.length, unidades: soma(lista.map((v) => -v.quantidade)), vendido: r2(vendido), custo: r2(custo), lucro: r2(vendido - custo) };
}

function resumoDoPeriodo(p, pedidos, despesasAtivas, movimentos, pagamentosClube, vendasProdutos, caixa, idsVariaveis, taxas) {
  const no = pedidos.filter((x) => x.dia >= p.de && x.dia <= p.ate);
  const feitos = no.filter((x) => x.status === "realizado");
  // Cartão presente (fase 51): o atendimento conta e paga a comissão, mas o valor não entra no faturamento
  const presentes = feitos.filter((x) => !pagou(x));
  const faturamento = soma(feitos.filter(pagou).map((x) => Number(x.valor) || 0));
  const comissoesServicos = soma(feitos.map(comissaoDe));
  const fixos = soma(despesasAtivas.map((d) => Number(d.valor) * p.fator));
  const insumos = soma(
    movimentos.filter((m) => m.tipo === "entrada" && m.data >= p.de && m.data <= p.ate).map((m) => Number(m.valor_total) || 0)
  );
  const pagos = pagamentosClube.filter((m) => m.data >= p.de && m.data <= p.ate);
  const clube = soma(pagos.map((m) => Number(m.valor) || 0));
  // Venda de produto: quantidade negativa (saiu do estoque)
  const vendas = (vendasProdutos || []).filter((v) => v.dia >= p.de && v.dia <= p.ate);
  const produtos = soma(vendas.map((v) => -v.quantidade * (Number(v.preco_unit) || 0)));
  // Comissão de quem vendeu o produto (fase 53): entra no custo "comissões", junto com a dos atendimentos
  const comissoesProdutos = soma(vendas.map(comissaoDaVenda));
  const comissoes = comissoesServicos + comissoesProdutos;
  // Sinal no Pix de quem não veio: a barbearia fica com ele (fase 22)
  const sinaisFaltas = soma(no.filter((x) => x.status === "nao_realizado" && x.sinal_status === "pago").map((x) => Number(x.sinal_valor) || 0));
  const custoProdutos = soma(vendas.map((v) => -v.quantidade * (Number(v.custo_unit) || 0)));
  const ids = idsVariaveis || new Set();
  // Caixa (fase 35): retiradas do período por categoria e a diferença dos fechamentos (contado − esperado)
  const cx = caixa || {};
  const saidas = retiradasPorCategoria((cx.retiradas || []).filter((m) => m.dia >= p.de && m.dia <= p.ate));
  const fechados = (cx.fechamentos || []).filter((f) => f.dia >= p.de && f.dia <= p.ate);
  const diferencaCaixa = soma(fechados.map((f) => (Number(f.contado) || 0) - (Number(f.esperado) || 0)));
  // Taxa da maquininha (fase 48): só se o dono informou a % de alguma forma
  const pf = porForma(feitos, vendas);
  const taxasCartao = taxaDaMaquininha(pf, taxas);
  return {
    rotulo: p.rotulo,
    de: p.de,
    ate: p.ate,
    faturamento: r2(faturamento),
    clube: r2(clube),
    entradas: r2(faturamento + clube + produtos + sinaisFaltas),
    sinaisFaltas: r2(sinaisFaltas),
    produtos: r2(produtos),
    custoProdutos: r2(custoProdutos),
    lucroProdutos: r2(produtos - custoProdutos),
    produtosVendidos: soma(vendas.map((v) => -v.quantidade)),
    comuns: grupoDeVendas(vendas.filter((v) => !ids.has(v.produto_id))),
    protese: grupoDeVendas(vendas.filter((v) => ids.has(v.produto_id))),
    porForma: pf,
    taxasCartao,
    // Cartão presente: o valor dos serviços dados de presente e quantos foram (só informação; não entrou dinheiro)
    presente: r2(soma(presentes.map((x) => Number(x.valor) || 0))),
    atendimentosPresente: presentes.length,
    // Gorjetas (fase 55): do barbeiro, não da barbearia (só informação; o que falta pagar está nas comissões)
    gorjetas: r2(soma(feitos.map(gorjetaDe))),
    atendimentos: feitos.length,
    atendimentosClube: feitos.filter((x) => x.clube_assinante_id).length,
    pagamentosClube: pagos.length,
    naoRealizados: no.filter((x) => x.status === "nao_realizado").length,
    semPreco: feitos.filter((x) => x.valor == null).length,
    comissoes: r2(comissoes),
    comissoesProdutos: r2(comissoesProdutos),
    gastosFixos: r2(fixos),
    insumosComprados: r2(insumos),
    gastosCaixa: saidas.despesa,
    valesCaixa: saidas.vale,
    retiradasDono: saidas.dono,
    guardadoCaixa: saidas.guardar,
    diferencaCaixa: r2(diferencaCaixa),
    caixasFechados: fechados.length,
    lucro: r2(faturamento + clube + produtos + sinaisFaltas - comissoes - fixos - insumos - custoProdutos - taxasCartao - saidas.despesa + diferencaCaixa),
  };
}

// d: { pedidos, despesas, insumos, movimentos, precos, profissionais, pagamentosClube, vendasProdutos,
//      produtosVariaveis (os produtos de preço variável: { id, nome }, para o detalhe de cada venda),
//      retiradasCaixa (retiradas com dia, categoria e barbeiro), fechamentosCaixa (caixas fechados com contado e esperado) }
function calcularFinanceiro(hoje, d) {
  const periodos = periodosDe(hoje);
  const pedidos = d.pedidos || [];
  const despesas = d.despesas || [];
  const insumos = d.insumos || [];
  const movimentos = d.movimentos || [];
  const precos = d.precos || [];
  const profissionais = d.profissionais || [];
  const pagamentosClube = d.pagamentosClube || [];
  const vendasProdutos = d.vendasProdutos || [];
  const caixa = { retiradas: d.retiradasCaixa || [], fechamentos: d.fechamentosCaixa || [] };

  const despesasAtivas = despesas.filter((x) => x.ativo);
  const idsVariaveis = new Set((d.produtosVariaveis || []).map((p) => p.id));
  const resumo = {};
  Object.keys(periodos).forEach((k) => (resumo[k] = resumoDoPeriodo(periodos[k], pedidos, despesasAtivas, movimentos, pagamentosClube, vendasProdutos, caixa, idsVariaveis, d.taxas)));

  // Últimos 30 dias, dia a dia (para o gráfico): atendimentos e mensalidades do clube
  const serie = [];
  for (let i = 29; i >= 0; i--) {
    const dia = somaDias(hoje, -i);
    const doDia = pedidos.filter((x) => x.dia === dia && x.status === "realizado");
    const clube = soma(pagamentosClube.filter((m) => m.data === dia).map((m) => Number(m.valor) || 0));
    const produtosDia = soma(vendasProdutos.filter((v) => v.dia === dia).map((v) => -v.quantidade * (Number(v.preco_unit) || 0)));
    serie.push({ dia, faturamento: r2(soma(doDia.filter(pagou).map((x) => Number(x.valor) || 0))), clube: r2(clube), produtos: r2(produtosDia), atendimentos: doDia.length });
  }

  // Comissão de cada barbeiro no mês corrente; o que foi pago a ele pelo caixa no mês desconta do que falta pagar
  // (a mesma conta do filtro de período, em comissoesDoPeriodo)
  const mes = periodos.mes;
  const comissoes = comissoesDoPeriodo(mes.de, mes.ate, { pedidos, retiradas: caixa.retiradas, profissionais, vendas: vendasProdutos }).profissionais.map((p) => (
    { id: p.id, nome: p.nome, comissaoPct: p.comissaoPct, atendimentos: p.atendimentos, faturamento: p.faturamento, comissao: p.comissao, produtos: p.produtos, vales: p.pago, saldo: p.falta }
  ));

  // Estoque de cada insumo: entradas menos saídas
  const insumosComEstoque = insumos.map((i) => {
    const mov = movimentos.filter((m) => m.insumo_id === i.id);
    const estoque = soma(mov.map((m) => (m.tipo === "entrada" ? Number(m.quantidade) : -Number(m.quantidade))));
    return { id: i.id, nome: i.nome, unidade: i.unidade, estoqueMinimo: Number(i.estoque_minimo), estoque: r2(estoque), abaixoDoMinimo: estoque < Number(i.estoque_minimo), simulado: i.simulado };
  });

  // Serviços que já tiveram atendimento no período mas ainda não têm preço
  const nomesComPreco = new Set(precos.map((p) => p.nome));
  const servicosSemPreco = [...new Set(pedidos.filter((x) => x.status === "realizado").map((x) => x.servico))].filter((n) => !nomesComPreco.has(n));

  const temSimulacao = [...pedidos, ...despesas, ...insumos, ...precos].some((x) => x.simulado);
  // A barbearia usa o clube: tem mensalidade registrada ou atendimento de assinante no período lido
  const temClube = pagamentosClube.length > 0 || pedidos.some((x) => x.clube_assinante_id);
  const temProdutos = vendasProdutos.length > 0;
  // Vendeu algum produto que não é a prótese (para mostrar as linhas de "Produtos" separadas das de "Prótese")
  const temProdutosComuns = vendasProdutos.some((v) => !idsVariaveis.has(v.produto_id));
  // Produtos de preço variável: cada venda com "pegou por", "vendeu por" e lucro (as mais recentes) e o total do mês por produto
  const vendasVar = vendasVariaveisDe(vendasProdutos, d.produtosVariaveis);
  const variaveis = {
    vendas: vendasVar.slice(0, 40),
    mes: { de: periodos.mes.de, ate: periodos.mes.ate, produtos: totaisVariaveis(vendasVar.filter((v) => v.dia >= periodos.mes.de && v.dia <= periodos.mes.ate)) },
  };
  // A barbearia usa o caixa: tem retirada ou fechamento no período lido
  const temCaixa = caixa.retiradas.length > 0 || caixa.fechamentos.length > 0;

  return {
    hoje,
    resumo,
    serie,
    comissoes,
    despesas: despesas.map((x) => ({ id: x.id, descricao: x.descricao, categoria: x.categoria, valor: Number(x.valor), ativo: x.ativo, simulado: x.simulado })),
    insumos: insumosComEstoque,
    // comissao: a % própria do serviço (fase 52); null = vale a % de cada barbeiro
    precos: precos.map((p) => ({ id: p.id, nome: p.nome, preco: Number(p.preco), comissao: p.comissao_pct == null ? null : Number(p.comissao_pct), base: p.comissao_base == null ? null : Number(p.comissao_base), combo: Array.isArray(p.combo) && p.combo.length ? p.combo : null, simulado: p.simulado })),
    servicosSemPreco,
    temSimulacao,
    temClube,
    temProdutos,
    temProdutosComuns,
    temVariaveis: vendasVar.length > 0,
    variaveis,
    temCaixa,
  };
}

// ---------- comissão de cada barbeiro num período (pedido do Tiago, 03/12) ----------
// Quanto cada barbeiro tem a receber de tal dia a tal dia: a comissão dos atendimentos realizados no período menos o que já
// foi pago a ele pela gaveta no período (retirada "Pagar barbeiro", categoria "vale": comissão paga ou adiantamento).
// Falta negativa = pagou a mais (adiantamento, ou o pagamento de dias de antes do período). Vem com o dia a dia de cada
// barbeiro (só os dias com atendimento ou pagamento). Quem saiu da equipe aparece só se teve atendimento ou pagamento no período.
// d: { pedidos (dia, status, valor, comissao_pct, comissao_valor, profissional_id), retiradas (dia, valor, categoria,
//      profissional_id), profissionais (id, nome, comissao_pct, ativo), vendas (fase 53: vendas de produto com dia, quantidade,
//      preco_unit, profissional_id e comissao_pct; a comissão de cada uma soma na de quem vendeu) }
function comissoesDoPeriodo(de, ate, d) {
  const noPeriodo = (dia) => dia >= de && dia <= ate;
  const feitos = (d.pedidos || []).filter((x) => x.status === "realizado" && x.profissional_id && noPeriodo(x.dia));
  const vendidos = (d.vendas || []).filter((v) => v.profissional_id && noPeriodo(v.dia));
  // Pago ao barbeiro: pela gaveta (retirada "Pagar barbeiro" do caixa) ou fora dela (fase 50: Pix ou dinheiro que não saiu
  // do caixa, registrado no Financeiro). Os dois descontam igual.
  const pagos = (d.retiradas || []).filter((m) => categoriaDe(m) === "vale").map((m) => ({ ...m, forma: "gaveta" }))
    .concat((d.pagamentosFora || []).map((m) => ({ ...m, forma: m.forma === "dinheiro" ? "dinheiro" : "pix" })))
    .filter((m) => m.profissional_id && noPeriodo(m.dia));
  const lista = (d.profissionais || []).map((p) => {
    const meus = feitos.filter((x) => x.profissional_id === p.id);
    const meusPagos = pagos.filter((m) => m.profissional_id === p.id);
    const minhasVendas = vendidos.filter((v) => v.profissional_id === p.id);
    const porDia = {};
    const doDia = (dia) => (porDia[dia] = porDia[dia] || { dia, atendimentos: 0, faturamento: 0, comissao: 0, pago: 0 });
    // Cartão presente (fase 51): a comissão conta normal, mas o valor fica fora do faturamento (vai em "presente").
    // Gorjeta (fase 55): é do barbeiro inteira e soma no que falta pagar a ele, à parte da comissão.
    meus.forEach((x) => { const o = doDia(x.dia); o.atendimentos++; if (pagou(x)) o.faturamento += Number(x.valor) || 0; o.comissao += comissaoDe(x); if (gorjetaDe(x)) o.gorjeta = (o.gorjeta || 0) + gorjetaDe(x); });
    meusPagos.forEach((m) => { doDia(m.dia).pago += Number(m.valor) || 0; });
    minhasVendas.forEach((v) => { doDia(v.dia).comissao += comissaoDaVenda(v); });
    const dias = Object.values(porDia).sort((a, b) => a.dia.localeCompare(b.dia)).map((o) => ({ ...o, faturamento: r2(o.faturamento), comissao: r2(o.comissao), pago: r2(o.pago), ...(o.gorjeta ? { gorjeta: r2(o.gorjeta) } : {}) }));
    // Comissão = a dos atendimentos + a das vendas de produto dele (fase 53: "produtos" mostra a parte dos produtos)
    const produtos = r2(soma(minhasVendas.map(comissaoDaVenda)));
    const comissao = r2(soma(meus.map(comissaoDe)) + produtos);
    const pago = r2(soma(meusPagos.map((m) => Number(m.valor) || 0)));
    const gorjetas = r2(soma(meus.map(gorjetaDe)));
    return {
      id: p.id, nome: p.nome, comissaoPct: p.comissao_pct == null ? null : Number(p.comissao_pct), ativo: p.ativo !== false,
      atendimentos: meus.length, faturamento: r2(soma(meus.filter(pagou).map((x) => Number(x.valor) || 0))),
      presente: r2(soma(meus.filter((x) => !pagou(x)).map((x) => Number(x.valor) || 0))), comissao, produtos, vendas: minhasVendas.length, gorjetas, pago, falta: r2(comissao + gorjetas - pago), dias,
      // Cada pagamento do período, o mais novo primeiro: o de fora da gaveta pode ser apagado no Financeiro; o da gaveta, no caixa
      pagamentos: meusPagos.slice().sort((a, b) => String(b.dia).localeCompare(String(a.dia)))
        .map((m) => ({ id: m.id, dia: m.dia, valor: r2(m.valor), forma: m.forma, motivo: m.motivo || "" })),
    };
  }).filter((p) => p.ativo || p.atendimentos || p.vendas || p.pago);
  // Os totais saem das linhas já arredondadas: o que a tela mostra fecha a conta
  const total = (k) => r2(soma(lista.map((p) => p[k])));
  return { de, ate, profissionais: lista, total: { atendimentos: soma(lista.map((p) => p.atendimentos)), faturamento: total("faturamento"), comissao: total("comissao"), ...(total("gorjetas") ? { gorjetas: total("gorjetas") } : {}), pago: total("pago"), falta: total("falta") } };
}

// ---------- resultado de cada dia (aba Caixa) ----------
// Pedido do Tiago (03/12): no caixa, de onde veio cada receita e quais foram os custos do dia, e o dia a dia do mês com
// faturamento, custo e lucro. A conta é a do Financeiro (resumoDoPeriodo com um período de um dia: o gasto fixo entra como
// valor mensal ÷ 30), para o número do caixa bater com o "Dia" do Financeiro. Pix e cartão entram no faturamento: a gaveta é
// outra conta, só do dinheiro. Lucro = faturamento − custo ± sobra ou falta do fechamento do caixa.
function resultadoDe(r) {
  const receitas = [
    // Os atendimentos pagos (o cartão presente vem à parte, em "presente")
    { chave: "servicos", rotulo: "Serviços", valor: r.faturamento, qtd: r.atendimentos - (r.atendimentosPresente || 0) },
    { chave: "clube", rotulo: "Mensalidades do clube", valor: r.clube, qtd: r.pagamentosClube },
    { chave: "produtos", rotulo: "Produtos", valor: r.comuns.vendido, qtd: r.comuns.unidades },
    { chave: "protese", rotulo: "Prótese", valor: r.protese.vendido, qtd: r.protese.unidades },
    { chave: "sinais", rotulo: "Sinal de quem faltou", valor: r.sinaisFaltas, qtd: null },
  ];
  const custos = [
    { chave: "comissoes", rotulo: "Comissões dos barbeiros", valor: r.comissoes },
    { chave: "custoProdutos", rotulo: "Custo dos produtos", valor: r.comuns.custo },
    { chave: "custoProtese", rotulo: "Custo da prótese", valor: r.protese.custo },
    { chave: "taxasCartao", rotulo: "Taxa da maquininha", valor: r.taxasCartao || 0 },
    { chave: "despesasCaixa", rotulo: "Despesas pagas pelo caixa", valor: r.gastosCaixa },
    { chave: "insumos", rotulo: "Insumos comprados", valor: r.insumosComprados },
    { chave: "fixos", rotulo: "Gastos fixos (parte do dia)", valor: r.gastosFixos },
  ];
  // Os totais saem das linhas já arredondadas: o que a tela mostra fecha a conta centavo por centavo
  const faturamento = r2(soma(receitas.map((x) => x.valor)));
  const custo = r2(soma(custos.map((x) => x.valor)));
  // Cartão presente (fase 51): não é receita (não entrou dinheiro); a tela mostra só como informação. A comissão já está nos custos.
  const presente = { valor: r.presente || 0, qtd: r.atendimentosPresente || 0 };
  // Gorjetas (fase 55): do barbeiro; não são receita nem custo (só informação)
  return { faturamento, custo, diferencaCaixa: r.diferencaCaixa, lucro: r2(faturamento - custo + r.diferencaCaixa), receitas, custos, presente, gorjetas: r.gorjetas || 0 };
}

// Resultado de cada dia de um intervalo (o caixa pede o mês). d: as mesmas linhas que calcularFinanceiro recebe (pedidos,
// despesas, movimentos de insumo, pagamentosClube, vendasProdutos, produtosVariaveis, retiradasCaixa, fechamentosCaixa).
function resultadosPorDia(de, ate, d) {
  const despesasAtivas = (d.despesas || []).filter((x) => x.ativo);
  const ids = new Set((d.produtosVariaveis || []).map((p) => p.id));
  const caixa = { retiradas: d.retiradasCaixa || [], fechamentos: d.fechamentosCaixa || [] };
  const dias = [];
  for (let dia = de, n = 0; dia <= ate && n < 92; dia = somaDias(dia, 1), n++) {
    const r = resumoDoPeriodo({ rotulo: "Dia", de: dia, ate: dia, fator: 1 / 30 }, d.pedidos || [], despesasAtivas, d.movimentos || [], d.pagamentosClube || [], d.vendasProdutos || [], caixa, ids, d.taxas);
    dias.push({ dia, atendimentos: r.atendimentos, caixaFechado: r.caixasFechados > 0, ...resultadoDe(r) });
  }
  return dias;
}

module.exports = { calcularFinanceiro, periodosDe, inicioDaLeitura, somaDias, diasEntre, porForma, FORMAS_PAGAMENTO, FORMAS_ATENDIMENTO, PRESENTE, pagou, gorjetaDe, CATEGORIAS_RETIRADA, retiradasPorCategoria, vendasVariaveisDe, totaisVariaveis, grupoDeVendas, resultadoDe, resultadosPorDia, comissoesDoPeriodo, FORMAS_COM_TAXA, taxasDe, taxaDaMaquininha, FILTRO_PROTESE };
