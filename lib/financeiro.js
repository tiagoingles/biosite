// Financeiro da barbearia: faturamento (dia, semana, mês, trimestre), mensalidades do clube, comissões,
// gastos fixos, insumos, preços dos serviços e simulação de 30 dias. As contas ficam em financeiro-calculo.js.
// Acesso: o dono e o dono-barbeiro. A conta da plataforma também, escolhendo a barbearia (?barbearia=id).
// GET  -> tudo o que as telas precisam, em uma resposta.
// GET ?comissoes=1&de=AAAA-MM-DD&ate=AAAA-MM-DD -> a comissão de cada barbeiro no período, menos o que já foi pago a ele
//      pela gaveta, com o dia a dia (pedido do Tiago, 03/12). Até 1 ano; "até" depois de hoje vira hoje.
// POST { acao, ... } -> grava. Ver as ações em ACOES abaixo.
const { rest } = require("./supabase");
const { calcularFinanceiro, inicioDaLeitura, resultadosPorDia, taxasDe, comissoesDoPeriodo, diasEntre, FILTRO_PROTESE } = require("./financeiro-calculo");
const { dataValida } = require("./horarios");
const { usuarioDaRequisicao, perfilDe, ehAdmin, ehAdminDaPlataforma } = require("./conta");
const { codigoNovo, texto } = require("./agenda");
const { simularTrintaDias, zerarSimulacao } = require("./simulacao");
const { falha } = require("./seguranca");
const { pctDaComissao } = require("./comissao");
const { regraDoServico } = require("./precos");

const UUID = /^[0-9a-f-]{36}$/i;
const DIA = /^\d{4}-\d{2}-\d{2}$/;
const CATEGORIAS = ["aluguel", "contas", "software", "servicos", "impostos", "outros"];
const PAGINA = 1000; // limite de linhas por consulta no Supabase

// Hoje em Brasília
function hojeBr() {
  return new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);
}

const soma = (lista) => lista.reduce((t, n) => t + n, 0);
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Lê todas as linhas de uma consulta, em páginas (o Supabase devolve no máximo 1000 por vez)
async function todas(caminho) {
  let saida = [];
  for (let inicio = 0; ; inicio += PAGINA) {
    const lote = await rest(`${caminho}&limit=${PAGINA}&offset=${inicio}`);
    saida = saida.concat(lote);
    if (lote.length < PAGINA) return saida;
  }
}

// ---------- leitura ----------
async function lerFinanceiro(barbeariaId) {
  const hoje = hojeBr();
  const inicioGeral = inicioDaLeitura(hoje);
  const [pedidos, despesas, insumos, movimentos, precos, profissionais, pagamentosClube, vendasProdutos, produtosVariaveis, retiradasCaixa, fechamentosCaixa, taxas] = await Promise.all([
    todas(
      `pedidos?barbearia_id=eq.${barbeariaId}&dia=gte.${inicioGeral}&dia=lte.${hoje}&status=in.(realizado,nao_realizado)&select=id,dia,status,valor,forma_pagamento,gorjeta,comissao_pct,comissao_valor,clube_assinante_id,profissional_id,profissional,servico,simulado,sinal_valor,sinal_status&order=id`
    ),
    todas(`despesas?barbearia_id=eq.${barbeariaId}&select=id,descricao,categoria,valor,ativo,simulado&order=criado_em.asc`),
    todas(`insumos?barbearia_id=eq.${barbeariaId}&select=id,nome,unidade,estoque_minimo,simulado&order=nome.asc`),
    todas(`insumo_movimentos?barbearia_id=eq.${barbeariaId}&select=id,insumo_id,tipo,quantidade,valor_total,data,simulado&order=id`),
    todas(`servicos_precos?barbearia_id=eq.${barbeariaId}&select=id,nome,preco,comissao_pct,combo,comissao_base,simulado&order=nome.asc`),
    todas(`profissionais?barbearia_id=eq.${barbeariaId}&ativo=eq.true&select=id,nome,comissao_pct&order=criado_em.asc`),
    // Mensalidades do clube registradas no "Recebi" (entram no dia do registro)
    todas(`clube_pagamentos?barbearia_id=eq.${barbeariaId}&data=gte.${inicioGeral}&data=lte.${hoje}&select=id,valor,data&order=id`),
    // Vendas de produtos (fase 19): cada uma com o preço e o custo do momento
    todas(`produto_movimentos?barbearia_id=eq.${barbeariaId}&tipo=eq.venda&dia=gte.${inicioGeral}&dia=lte.${hoje}&select=id,produto_id,quantidade,preco_unit,custo_unit,forma_pagamento,dia,criado_em,simulado,cliente_id,profissional_id,comissao_pct&order=id`).catch(() => []),
    // Produtos de preço variável (fase 43, a peça da prótese): o nome de cada um, para mostrar "pegou por", "vendeu por" e o lucro
    todas(`produtos?barbearia_id=eq.${barbeariaId}&${FILTRO_PROTESE}&select=id,nome&order=nome.asc`).catch(() => []),
    // Aba Caixa (fase 35): retiradas da gaveta (para onde foi o dinheiro) e os fechamentos (sobra ou falta)
    todas(`caixa_movimentos?barbearia_id=eq.${barbeariaId}&tipo=eq.retirada&dia=gte.${inicioGeral}&dia=lte.${hoje}&select=id,valor,categoria,profissional_id,dia&order=id`).catch(() => []),
    todas(`caixas?barbearia_id=eq.${barbeariaId}&dia=gte.${inicioGeral}&dia=lte.${hoje}&fechado_em=not.is.null&select=id,dia,contado,esperado&order=id`).catch(() => []),
    lerTaxas(barbeariaId),
  ]);
  const f = calcularFinanceiro(hoje, { pedidos, despesas, insumos, movimentos, precos, profissionais, pagamentosClube, vendasProdutos, produtosVariaveis, retiradasCaixa, fechamentosCaixa, taxas });
  // Comissão de quem vende produto (fase 53): o campo do Financeiro mostra a % salva (null = sem comissão)
  f.comissaoProdutos = await lerComissaoProdutos(barbeariaId);
  // Para quem foi cada venda de preço variável que a lista mostra (fase 44): só o nome dos clientes dessas vendas.
  // Se a leitura da carteira falhar, a lista só fica sem o nome (as vendas e os valores não mudam).
  const ids = [...new Set(f.variaveis.vendas.map((v) => v.clienteId).filter(Boolean))];
  if (ids.length) {
    const nomes = new Map((await todas(`clientes?barbearia_id=eq.${barbeariaId}&id=in.(${ids.join(",")})&select=id,nome&order=id`).catch(() => [])).map((c) => [c.id, c.nome]));
    f.variaveis.vendas.forEach((v) => { v.cliente = nomes.get(v.clienteId) || ""; });
  }
  return f;
}

// Taxa da maquininha que o dono informou (fase 48, opcional): { debito, credito, parcelado }, null onde não informou.
// Se a leitura falhar, as contas seguem sem taxa.
async function lerTaxas(barbeariaId) {
  const linhas = await rest(`barbearias?id=eq.${barbeariaId}&select=taxa_debito,taxa_credito,taxa_parcelado`).catch(() => []);
  return taxasDe(Array.isArray(linhas) ? linhas[0] : null);
}

// Resultado de cada dia de um intervalo (aba Caixa: o do dia e o dia a dia do mês). Lê só o intervalo, com as mesmas
// consultas do Financeiro acima, e faz a mesma conta (resultadosPorDia, em financeiro-calculo.js). Devolve { dias, taxas }.
async function lerResultados(barbeariaId, de, ate) {
  const b = barbeariaId;
  const [pedidos, despesas, movimentos, pagamentosClube, vendasProdutos, produtosVariaveis, retiradasCaixa, fechamentosCaixa, taxas] = await Promise.all([
    todas(`pedidos?barbearia_id=eq.${b}&dia=gte.${de}&dia=lte.${ate}&status=in.(realizado,nao_realizado)&select=id,dia,status,valor,forma_pagamento,gorjeta,comissao_pct,comissao_valor,clube_assinante_id,profissional_id,profissional,servico,simulado,sinal_valor,sinal_status&order=id`),
    todas(`despesas?barbearia_id=eq.${b}&select=id,descricao,categoria,valor,ativo,simulado&order=criado_em.asc`),
    // Só as compras de insumo do intervalo (o Financeiro lê todas para calcular o estoque)
    todas(`insumo_movimentos?barbearia_id=eq.${b}&tipo=eq.entrada&data=gte.${de}&data=lte.${ate}&select=id,insumo_id,tipo,quantidade,valor_total,data,simulado&order=id`),
    todas(`clube_pagamentos?barbearia_id=eq.${b}&data=gte.${de}&data=lte.${ate}&select=id,valor,data&order=id`),
    todas(`produto_movimentos?barbearia_id=eq.${b}&tipo=eq.venda&dia=gte.${de}&dia=lte.${ate}&select=id,produto_id,quantidade,preco_unit,custo_unit,forma_pagamento,dia,criado_em,simulado,cliente_id,profissional_id,comissao_pct&order=id`).catch(() => []),
    todas(`produtos?barbearia_id=eq.${b}&${FILTRO_PROTESE}&select=id,nome&order=nome.asc`).catch(() => []),
    todas(`caixa_movimentos?barbearia_id=eq.${b}&tipo=eq.retirada&dia=gte.${de}&dia=lte.${ate}&select=id,valor,categoria,profissional_id,dia&order=id`).catch(() => []),
    todas(`caixas?barbearia_id=eq.${b}&dia=gte.${de}&dia=lte.${ate}&fechado_em=not.is.null&select=id,dia,contado,esperado&order=id`).catch(() => []),
    lerTaxas(b),
  ]);
  const dias = resultadosPorDia(de, ate, { pedidos, despesas, movimentos, pagamentosClube, vendasProdutos, produtosVariaveis, retiradasCaixa, fechamentosCaixa, taxas });
  return { dias, taxas };
}

// Comissão de cada barbeiro de tal dia a tal dia (pedido do Tiago, 03/12): os atendimentos realizados no período e o que foi
// pago a cada barbeiro pela gaveta (retirada "Pagar barbeiro") no período. A conta fica em comissoesDoPeriodo.
const MAX_DIAS_COMISSAO = 366;
async function lerComissoes(barbeariaId, de, ate) {
  const hoje = hojeBr();
  if (!dataValida(de) || !dataValida(ate)) return { status: 400, corpo: { message: "Escolha as duas datas: de e até." } };
  if (de > ate) return { status: 400, corpo: { message: "A primeira data vem depois da segunda. Troque as datas." } };
  if (de > hoje) return { status: 400, corpo: { message: "Esse período ainda não começou." } };
  // Depois de hoje ainda não há atendimento realizado
  if (ate > hoje) ate = hoje;
  if (diasEntre(de, ate) > MAX_DIAS_COMISSAO) return { status: 400, corpo: { message: "Escolha um período de até 1 ano." } };
  const b = barbeariaId;
  const [pedidos, retiradas, profissionais, pagamentosFora, vendas] = await Promise.all([
    todas(`pedidos?barbearia_id=eq.${b}&dia=gte.${de}&dia=lte.${ate}&status=eq.realizado&select=id,dia,status,valor,forma_pagamento,gorjeta,comissao_pct,comissao_valor,profissional_id&order=id`),
    todas(`caixa_movimentos?barbearia_id=eq.${b}&tipo=eq.retirada&categoria=eq.vale&dia=gte.${de}&dia=lte.${ate}&select=id,valor,categoria,profissional_id,dia,motivo&order=id`),
    todas(`profissionais?barbearia_id=eq.${b}&select=id,nome,comissao_pct,ativo&order=criado_em.asc`),
    todas(`comissao_pagamentos?barbearia_id=eq.${b}&dia=gte.${de}&dia=lte.${ate}&select=id,valor,profissional_id,dia,forma,motivo&order=id`),
    // Vendas de produto com quem vendeu (fase 53): a comissão delas soma na do barbeiro
    todas(`produto_movimentos?barbearia_id=eq.${b}&tipo=eq.venda&dia=gte.${de}&dia=lte.${ate}&profissional_id=not.is.null&select=id,dia,quantidade,preco_unit,profissional_id,comissao_pct&order=id`),
  ]);
  return { status: 200, corpo: comissoesDoPeriodo(de, ate, { pedidos, retiradas, profissionais, pagamentosFora, vendas }) };
}

// Pagar o barbeiro fora da gaveta (fase 50, pedido do Tiago, 03/12): Pix ou dinheiro que não saiu do caixa. Desconta da comissão
// como a retirada "Pagar barbeiro" do caixa. O pagamento pela gaveta a tela do Financeiro faz pela aba Caixa (retirada).
function valorEmReais(v) {
  let t = String(v == null ? "" : v).replace(/[^\d,.]/g, "");
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  const n = Number(t);
  return t && Number.isFinite(n) && n > 0 && n <= 1e6 ? Math.round(n * 100) / 100 : null;
}
async function pagarBarbeiro(barbeariaId, b) {
  const profissionalId = String(b.profissionalId || "");
  if (!UUID.test(profissionalId)) return { status: 400, corpo: { message: "Escolha o barbeiro." } };
  const valor = valorEmReais(b.valor);
  if (valor === null) return { status: 400, corpo: { message: "Informe o valor. Ex.: 100,00" } };
  const hoje = hojeBr();
  const dia = String(b.dia || hoje);
  if (!dataValida(dia) || dia > hoje || diasEntre(dia, hoje) > MAX_DIAS_COMISSAO) return { status: 400, corpo: { message: "Escolha o dia do pagamento: hoje ou um dia que já passou." } };
  const p = await rest(`profissionais?id=eq.${profissionalId}&barbearia_id=eq.${barbeariaId}&select=id`);
  if (!p.length) return { status: 404, corpo: { message: "Barbeiro não encontrado." } };
  await rest("comissao_pagamentos", {
    metodo: "POST",
    prefer: "return=minimal",
    corpo: { barbearia_id: barbeariaId, profissional_id: profissionalId, dia, valor, forma: b.forma === "dinheiro" ? "dinheiro" : "pix", motivo: texto(b.motivo, 80) },
  });
  return { status: 201, corpo: { ok: true } };
}
async function apagarPagamento(barbeariaId, b) {
  if (!UUID.test(String(b.id || ""))) return { status: 400, corpo: { message: "Pagamento inválido." } };
  const apagados = await rest(`comissao_pagamentos?id=eq.${b.id}&barbearia_id=eq.${barbeariaId}`, { metodo: "DELETE", prefer: "return=representation" });
  if (!apagados || !apagados.length) return { status: 404, corpo: { message: "Pagamento não encontrado." } };
  return { status: 200, corpo: { ok: true } };
}

// ---------- escrita ----------
function numeroValido(v, min = 0, max = 1e7) {
  const n = Number(String(v == null ? "" : v).replace(",", "."));
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

// Preço novo: grava e preenche o valor dos atendimentos realizados que ainda não tinham preço.
// Comissão do serviço (fase 52, opcional): vazio = vale a % de cada barbeiro; sem o campo, a que já estava fica.
async function salvarPreco(barbeariaId, b) {
  const nome = texto(b.nome, 80);
  const preco = numeroValido(b.preco);
  if (!nome) return { status: 400, corpo: { message: "Informe o nome do serviço." } };
  if (preco === null) return { status: 400, corpo: { message: "Preço inválido." } };
  const corpo = { barbearia_id: barbeariaId, nome, preco, simulado: false };
  if (b.comissao !== undefined) {
    const vazio = b.comissao === null || String(b.comissao).trim() === "";
    const pct = vazio ? null : numeroValido(b.comissao, 0, 100);
    if (!vazio && pct === null) return { status: 400, corpo: { message: "Informe a comissão do serviço entre 0 e 100%, ou deixe vazio para valer a de cada barbeiro." } };
    corpo.comissao_pct = pct;
  }
  // Comissão sobre valor fixo (fase 55, opcional): a % vale sempre sobre este valor (ex.: R$ 35 no corte infantil com
  // certificado, que custa R$ 40). Vazio = a % vale sobre o valor cobrado. Sem o campo, o que estava fica.
  if (b.base !== undefined) {
    const vazio = b.base === null || String(b.base).trim() === "";
    const base = vazio ? null : numeroValido(b.base, 0.01);
    if (!vazio && base === null) return { status: 400, corpo: { message: "Informe em reais o valor sobre o qual a comissão é calculada (ex.: 35), ou deixe vazio para valer o valor cobrado." } };
    corpo.comissao_base = base;
  }
  // Combo (fase 54): as partes, escolhidas na lista (2 a 4). Vazio = não é combo. Sem o campo, o que estava fica.
  if (b.combo !== undefined) {
    const nomes = [...new Set((Array.isArray(b.combo) ? b.combo : []).map((n) => texto(n, 80)).filter(Boolean))];
    if (nomes.length === 1 || nomes.length > 4) return { status: 400, corpo: { message: "Para o combo, escolha de 2 a 4 serviços da lista (ou nenhum)." } };
    if (nomes.includes(nome)) return { status: 400, corpo: { message: "O combo não pode ter ele mesmo como parte." } };
    const achados = await Promise.all(nomes.map((n) => rest(`servicos_precos?barbearia_id=eq.${barbeariaId}&nome=eq.${encodeURIComponent(n)}&select=nome`)));
    const falta = nomes.find((n, i) => !achados[i].length);
    if (falta) return { status: 400, corpo: { message: `O combo só usa serviços da lista de preços: "${falta}" não está nela.` } };
    corpo.combo = nomes.length ? nomes : null;
  }
  const gravado = await rest("servicos_precos?on_conflict=barbearia_id,nome", {
    metodo: "POST",
    prefer: "resolution=merge-duplicates,return=representation",
    corpo,
  });
  const linha = Array.isArray(gravado) && gravado[0] ? gravado[0] : null;
  // Combo: a % sai das partes (lib/precos.js)
  const servico = linha && Array.isArray(linha.combo) && linha.combo.length >= 2 ? await regraDoServico(barbeariaId, nome) : linha;
  // Atendimentos realizados sem valor passam a ter o preço (e a comissão: a do serviço, se tiver; senão, a de quem atendeu)
  const profissionais = await rest(`profissionais?barbearia_id=eq.${barbeariaId}&select=id,comissao_pct`);
  const nomeCodificado = encodeURIComponent(nome);
  for (const p of profissionais) {
    await rest(
      `pedidos?barbearia_id=eq.${barbeariaId}&servico=eq.${nomeCodificado}&status=eq.realizado&valor=is.null&profissional_id=eq.${p.id}`,
      { metodo: "PATCH", prefer: "return=minimal", corpo: { valor: preco, comissao_pct: pctDaComissao(servico, p) } }
    );
  }
  await rest(`pedidos?barbearia_id=eq.${barbeariaId}&servico=eq.${nomeCodificado}&status=eq.realizado&valor=is.null&profissional_id=is.null`, {
    metodo: "PATCH",
    prefer: "return=minimal",
    corpo: { valor: preco },
  });
  return { status: 200, corpo: { ok: true } };
}

async function criarDespesa(barbeariaId, b) {
  const descricao = texto(b.descricao, 80);
  const valor = numeroValido(b.valor);
  const categoria = CATEGORIAS.includes(b.categoria) ? b.categoria : "outros";
  if (!descricao) return { status: 400, corpo: { message: "Informe a descrição do gasto." } };
  if (valor === null) return { status: 400, corpo: { message: "Valor mensal inválido." } };
  await rest("despesas", { metodo: "POST", prefer: "return=minimal", corpo: { barbearia_id: barbeariaId, descricao, categoria, valor } });
  return { status: 201, corpo: { ok: true } };
}

async function alterarDespesa(barbeariaId, b) {
  if (!UUID.test(String(b.id || ""))) return { status: 400, corpo: { message: "Gasto inválido." } };
  const filtro = `despesas?id=eq.${b.id}&barbearia_id=eq.${barbeariaId}`;
  if (b.acao === "remover-despesa") {
    await rest(filtro, { metodo: "DELETE", prefer: "return=minimal" });
  } else {
    await rest(filtro, { metodo: "PATCH", prefer: "return=minimal", corpo: { ativo: !!b.ativo } });
  }
  return { status: 200, corpo: { ok: true } };
}

async function criarInsumo(barbeariaId, b) {
  const nome = texto(b.nome, 80);
  const unidade = texto(b.unidade, 12) || "un";
  const minimo = numeroValido(b.minimo) ?? 0;
  if (!nome) return { status: 400, corpo: { message: "Informe o nome do insumo." } };
  try {
    await rest("insumos", { metodo: "POST", prefer: "return=minimal", corpo: { barbearia_id: barbeariaId, nome, unidade, estoque_minimo: minimo } });
  } catch (e) {
    if (/duplicate|unique/i.test(e.message)) return { status: 409, corpo: { message: "Já existe um insumo com este nome." } };
    throw e;
  }
  return { status: 201, corpo: { ok: true } };
}

async function registrarMovimento(barbeariaId, b) {
  const insumoId = String(b.insumoId || "");
  if (!UUID.test(insumoId)) return { status: 400, corpo: { message: "Insumo inválido." } };
  const tipo = b.tipo === "entrada" || b.tipo === "saida" ? b.tipo : null;
  const quantidade = numeroValido(b.quantidade, 0.01);
  if (!tipo) return { status: 400, corpo: { message: "Escolha entrada ou saída." } };
  if (quantidade === null) return { status: 400, corpo: { message: "Quantidade inválida." } };
  const data = DIA.test(String(b.data || "")) ? String(b.data) : hojeBr();
  const valorTotal = tipo === "entrada" ? numeroValido(b.valorTotal) ?? 0 : null;
  const dono = await rest(`insumos?id=eq.${insumoId}&barbearia_id=eq.${barbeariaId}&select=id`);
  if (!dono.length) return { status: 404, corpo: { message: "Insumo não encontrado." } };

  if (tipo === "saida") {
    const mov = await rest(`insumo_movimentos?insumo_id=eq.${insumoId}&select=tipo,quantidade`);
    const estoque = soma(mov.map((m) => (m.tipo === "entrada" ? Number(m.quantidade) : -Number(m.quantidade))));
    if (quantidade > estoque) return { status: 409, corpo: { message: `Estoque insuficiente: há ${r2(estoque)} no momento.` } };
  }
  await rest("insumo_movimentos", {
    metodo: "POST",
    prefer: "return=minimal",
    corpo: { barbearia_id: barbeariaId, insumo_id: insumoId, tipo, quantidade, valor_total: valorTotal, data, motivo: texto(b.motivo, 80) },
  });
  return { status: 201, corpo: { ok: true } };
}

async function removerInsumo(barbeariaId, b) {
  if (!UUID.test(String(b.id || ""))) return { status: 400, corpo: { message: "Insumo inválido." } };
  await rest(`insumos?id=eq.${b.id}&barbearia_id=eq.${barbeariaId}`, { metodo: "DELETE", prefer: "return=minimal" });
  return { status: 200, corpo: { ok: true } };
}

async function definirComissao(barbeariaId, b) {
  if (!UUID.test(String(b.profissionalId || ""))) return { status: 400, corpo: { message: "Barbeiro inválido." } };
  const pct = numeroValido(b.pct, 0, 100);
  if (pct === null) return { status: 400, corpo: { message: "Informe a comissão entre 0 e 100%." } };
  await rest(`profissionais?id=eq.${b.profissionalId}&barbearia_id=eq.${barbeariaId}`, {
    metodo: "PATCH",
    prefer: "return=minimal",
    corpo: { comissao_pct: pct },
  });
  return { status: 200, corpo: { ok: true } };
}

// Comissão de quem vende produto (fase 53, pedido da Dom Manolo): uma % para todos os produtos, inclusive a prótese.
// Vazio = sem comissão. Cada venda com "Quem vendeu" grava a % do dia (lib/produtos.js), então mudar aqui não mexe no passado.
async function lerComissaoProdutos(barbeariaId) {
  const [b] = await rest(`barbearias?id=eq.${barbeariaId}&select=comissao_produtos`).catch(() => []);
  return b && b.comissao_produtos != null ? Number(b.comissao_produtos) : null;
}
async function definirComissaoProdutos(barbeariaId, b) {
  const vazio = b.pct === undefined || b.pct === null || String(b.pct).trim() === "";
  const pct = vazio ? null : numeroValido(b.pct, 0, 100);
  if (!vazio && pct === null) return { status: 400, corpo: { message: "Informe a comissão dos produtos entre 0 e 100%, ou deixe vazio para não pagar comissão." } };
  await rest(`barbearias?id=eq.${barbeariaId}`, { metodo: "PATCH", prefer: "return=minimal", corpo: { comissao_produtos: pct } });
  return { status: 200, corpo: { ok: true, pct } };
}

// Ações gravadas pelo dono (e pela conta da plataforma, na barbearia escolhida)
const ACOES = {
  "salvar-preco": salvarPreco,
  "criar-despesa": criarDespesa,
  "alterar-despesa": alterarDespesa,
  "remover-despesa": alterarDespesa,
  "criar-insumo": criarInsumo,
  "movimento": registrarMovimento,
  "remover-insumo": removerInsumo,
  "comissao": definirComissao,
  "comissao-produtos": definirComissaoProdutos,
  "pagar-barbeiro": pagarBarbeiro,
  "apagar-pagamento": apagarPagamento,
};

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const u = await usuarioDaRequisicao(req);
    if (!u) return res.status(401).json({ message: "Entre na sua conta para continuar." });
    const perfil = await perfilDe(u.id);
    const plataforma = await ehAdminDaPlataforma(u.id);

    // A conta da plataforma escolhe a barbearia; o dono usa a própria
    const pedido = req.method === "POST" ? req.body || {} : {};
    const escolhida = String((req.query && req.query.barbearia) || pedido.barbearia || "");
    let barbeariaId = perfil ? perfil.barbearia_id : null;
    if (plataforma && UUID.test(escolhida)) barbeariaId = escolhida;
    if (!barbeariaId) return res.status(403).json({ message: plataforma ? "Escolha uma barbearia." : "Sua conta ainda não está ligada a uma barbearia." });
    if (!plataforma && !ehAdmin(perfil)) return res.status(403).json({ message: "Só o dono acessa o financeiro." });

    if (req.method === "GET") {
      if (req.query && req.query.comissoes) {
        const r = await lerComissoes(barbeariaId, String(req.query.de || ""), String(req.query.ate || ""));
        return res.status(r.status).json(r.corpo);
      }
      const dados = await lerFinanceiro(barbeariaId);
      return res.status(200).json({ ...dados, plataforma });
    }

    if (req.method !== "POST") return res.status(405).json({ message: "Método não permitido." });

    // Simulação e zerar: só a conta da plataforma
    if (pedido.acao === "simular-30-dias") {
      if (!plataforma) return res.status(403).json({ message: "Só a conta da plataforma faz a simulação." });
      const r = await simularTrintaDias(barbeariaId);
      return res.status(r.status || 201).json(r);
    }
    if (pedido.acao === "zerar-simulacao") {
      if (!plataforma) return res.status(403).json({ message: "Só a conta da plataforma zera a simulação." });
      if (pedido.confirmar !== "ZERAR") return res.status(400).json({ message: "Confirme digitando ZERAR." });
      return res.status(200).json(await zerarSimulacao(barbeariaId));
    }

    const acao = ACOES[pedido.acao];
    if (!acao) return res.status(400).json({ message: "Ação desconhecida." });
    const r = await acao(barbeariaId, pedido);
    return res.status(r.status).json(r.corpo);
  } catch (e) {
    return falha(res, e, `${req.method} /api/equipe?area=financeiro`);
  }
};
// A aba Caixa (lib/caixa.js) usa a mesma leitura para o resultado do dia e o dia a dia do mês
module.exports.lerResultados = lerResultados;
