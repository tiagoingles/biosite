// Caixa do dia (fase 32; aba própria no painel do dono na fase 35): o dono abre o dia com o troco da gaveta,
// registra retirada e reforço e fecha contando o dinheiro. Entradas = atendimentos realizados + vendas de produto
// do dia, por forma de pagamento (fase 31). Dinheiro esperado na gaveta = troco + dinheiro que entrou + reforços − retiradas.
// Cada retirada diz para onde foi o dinheiro (despesa, vale de barbeiro, retirada do dono, guardar), e o Financeiro
// usa isso: despesa sai do lucro, vale aparece na comissão do barbeiro, a sobra ou a falta do fechamento entra no lucro.
// Ao fechar, o dono diz quanto fica na gaveta de troco; o próximo caixa já abre com esse valor sugerido.
// Rota: /api/equipe?area=caixa (limite de funções da Vercel no plano gratuito). Só o dono.
// GET ?dia=AAAA-MM-DD (padrão hoje) -> o caixa do dia, as entradas por forma, o esperado, as retiradas por categoria,
//   os atendimentos do dia ainda sem encerrar (semRealizado: hora, barbeiro, cliente, serviço, para resolver ali mesmo),
//   os já realizados com a forma de pagamento (realizados: dá para corrigir com o caixa aberto), os marcados como Não realizado
//   (naoRealizados: "Voltar para Realizado" desfaz o que foi marcado sem querer), as vendas de produto do dia
//   (vendas: o dono ajusta ou desfaz pela área de produtos, também só com o caixa aberto), um caixa de outro dia
//   que ficou aberto, o troco sugerido,
//   os barbeiros (para o vale) e os últimos fechamentos, e a comissão de cada barbeiro no dia, menos o que já foi pago a ele
//   pela gaveta (comissoes).
//   Também o resultado do dia (de onde veio cada receita, cada custo e o lucro, com a conta do Financeiro) e o dia a dia
//   do mês (faturamento, custo e lucro de cada dia): ?mes=AAAA-MM escolhe o mês do dia a dia (padrão: o mês do dia).
// POST { acao, ... }
//   "abrir"            { troco, dia? }                                    abre o caixa de hoje ou de um dia que passou sem caixa (até 60 dias)
//   "movimento"        { dia?, tipo: retirada|reforco, valor, motivo, categoria?, profissionalId? }  no caixa aberto
//   "apagar-movimento" { id }                                             registro errado, com o caixa ainda aberto
//   "fechar"           { dia?, contado, ficaTroco?, observacao }          grava o esperado, o contado e a foto das entradas; antes,
//                                                                         o marcado que já aconteceu vira Realizado (pedido do Tiago, 15/12)
//   "realizar-marcados" { dia? }                                          conta já o marcado que aconteceu como Realizado, para ver a
//                                                                         conta antes de fechar (só com o caixa do dia aberto)
//   "reabrir"          { dia? }                                           desfaz o fechamento para ajustar o dia (hoje ou até 60 dias atrás)
//   "taxas"           { debito, credito, parcelado }                     % da maquininha (opcional; vazio = sem taxa)
const { rest } = require("./supabase");
const { usuarioDaRequisicao, perfilDoContexto, ehAdmin } = require("./conta");
const { texto } = require("./agenda");
const { hojeBr, dataValida, somaDias, agoraMinBr } = require("./horarios");
const { falha, corpoDe } = require("./seguranca");
const { realizarMarcados, jaAconteceu } = require("./realizado-padrao");
const { porForma, gorjetaDe, retiradasPorCategoria, CATEGORIAS_RETIRADA, FORMAS_COM_TAXA, taxasDe, comissoesDoPeriodo } = require("./financeiro-calculo");
const { dinheiro } = require("./produtos");
const { lerResultados } = require("./financeiro");

const UUID = /^[0-9a-f-]{36}$/i;
const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const soma = (l) => l.reduce((t, n) => t + n, 0);
const numOuNulo = (v) => (v == null ? null : Number(v));
// Abrir ou reabrir o caixa de um dia que já passou (pedidos do Tiago, 04/12): até 60 dias atrás, o mesmo limite da venda com
// data antiga (lib/produtos.js)
const DIAS_PARA_REABRIR = 60;
// Dia (AAAA-MM-DD, horário de Brasília) de um instante: o caixa de um dia que já passou pode ter sido aberto depois
const diaBrDe = (iso) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
// O último fechamento antes de um dia, com o troco que ficou (para um dia mais antigo que a lista dos últimos fechamentos)
const fechamentoAntes = (b, dia) =>
  rest(`caixas?barbearia_id=eq.${b}&dia=lt.${dia}&fechado_em=not.is.null&fica_troco=not.is.null&select=dia,fica_troco&order=dia.desc&limit=1`)
    .then((l) => l[0] || null)
    .catch(() => null);
// Caixa reaberto: aberto de novo e com a contagem desfeita guardada em resumo.anterior (null se nunca foi reaberto)
const reabertoDe = (c) => (c && !c.fechado_em && c.resumo && c.resumo.anterior) || null;

// ---------- resultado do dia e dia a dia do mês (pedido do Tiago, 03/12) ----------
// Mês do dia a dia (AAAA-MM): o que a tela pediu ou o mês do dia aberto; nunca depois do mês de hoje
function mesDoDiaADia(mes, dia, hoje) {
  const m = MES.test(String(mes || "")) ? String(mes) : String(dia).slice(0, 7);
  return m > hoje.slice(0, 7) ? hoje.slice(0, 7) : m;
}
// Do dia 1 até o último dia do mês (no mês corrente, até hoje)
function intervaloDoMes(mes, hoje) {
  const [y, m] = mes.split("-").map(Number);
  const fim = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { de: mes + "-01", ate: fim < hoje ? fim : hoje };
}
// O dia a dia como a tela mostra: o dia mais recente em cima e o total do mês
function diaADiaDe(mes, iv, dias) {
  const total = (k) => r2(soma(dias.map((x) => x[k])));
  return {
    mes,
    de: iv.de,
    ate: iv.ate,
    total: { faturamento: total("faturamento"), custo: total("custo"), lucro: total("lucro") },
    dias: dias.map((x) => ({ dia: x.dia, faturamento: x.faturamento, custo: x.custo, lucro: x.lucro, atendimentos: x.atendimentos, caixaFechado: x.caixaFechado })).reverse(),
  };
}

async function contexto(req) {
  const u = await usuarioDaRequisicao(req);
  if (!u) return { erro: [401, "Entre na sua conta para continuar."] };
  const perfil = await perfilDoContexto(u, req);
  if (!perfil || !perfil.barbearia_id) return { erro: [403, "Sua conta ainda não está ligada a uma barbearia."] };
  if (!ehAdmin(perfil)) return { erro: [403, "O caixa é só do dono."] };
  return { barbeariaId: perfil.barbearia_id, usuarioId: u.id };
}

// Atendimento do dia como a tela do caixa precisa para resolver ali mesmo (marcar Realizado, mudar a forma de pagamento)
const hh = (t) => String(t || "").slice(0, 5);
function linhaDoAtendimento(p) {
  return {
    id: p.id,
    status: p.status,
    dia: p.dia,
    horario: hh(p.horario),
    horario_fim: hh(p.horario_fim),
    duracao_min: p.duracao_min == null ? null : Number(p.duracao_min),
    cliente: p.cliente || "",
    servico: p.servico || "",
    profissional: p.profissional || "",
    profissional_id: p.profissional_id || null,
    valor: p.valor == null ? null : Number(p.valor),
    forma_pagamento: p.forma_pagamento || null,
    gorjeta: p.gorjeta == null ? null : Number(p.gorjeta),
    clube_assinante_id: p.clube_assinante_id || null,
  };
}
const porHorario = (a, b) => a.horario.localeCompare(b.horario) || a.profissional.localeCompare(b.profissional);

// Contas do caixa, sem banco
function calcularCaixa(caixa, movimentos, pedidos, vendas) {
  const entradas = porForma(pedidos.filter((p) => p.status === "realizado"), vendas);
  // O total e a gaveta somam só o dinheiro que entrou: o cartão presente (fase 51) fica em entradas.presente, só como informação.
  // A gorjeta (fase 55) entra na forma em que foi paga (a de dinheiro está na gaveta) e vem também em "gorjetas": é do barbeiro.
  const gorjetas = soma(pedidos.filter((p) => p.status === "realizado").map(gorjetaDe));
  const saidas = movimentos.filter((m) => m.tipo === "retirada");
  const retiradas = soma(saidas.map((m) => Number(m.valor) || 0));
  const reforcos = soma(movimentos.filter((m) => m.tipo === "reforco").map((m) => Number(m.valor) || 0));
  const troco = caixa ? Number(caixa.troco) || 0 : 0;
  return {
    entradas,
    total: r2(entradas.dinheiro + entradas.pix + entradas.debito + entradas.credito + entradas.parcelado + entradas.sem),
    gorjetas: r2(gorjetas),
    troco: r2(troco),
    retiradas: r2(retiradas),
    retiradasPor: retiradasPorCategoria(saidas),
    reforcos: r2(reforcos),
    esperado: r2(troco + entradas.dinheiro + reforcos - retiradas),
  };
}

async function doDia(ctx, dia) {
  const b = ctx.barbeariaId;
  const [caixas, pedidos, vendas] = await Promise.all([
    rest(`caixas?barbearia_id=eq.${b}&dia=eq.${dia}&select=id,dia,troco,aberto_em,fechado_em,contado,esperado,fica_troco,resumo,observacao`),
    rest(`pedidos?barbearia_id=eq.${b}&dia=eq.${dia}&status=in.(realizado,confirmado,avulso)&select=id,dia,status,horario,horario_fim,duracao_min,cliente,servico,profissional,profissional_id,valor,forma_pagamento,gorjeta,clube_assinante_id,comissao_pct,comissao_valor&limit=1000`),
    rest(`produto_movimentos?barbearia_id=eq.${b}&tipo=eq.venda&dia=eq.${dia}&select=id,produto_id,quantidade,preco_unit,custo_unit,forma_pagamento,cliente_id,profissional_id,comissao_pct,criado_em&order=criado_em.asc&limit=1000`),
  ]);
  const caixa = caixas[0] || null;
  const [movimentos, nomes] = await Promise.all([
    caixa ? rest(`caixa_movimentos?caixa_id=eq.${caixa.id}&select=id,tipo,valor,motivo,categoria,profissional_id,criado_em&order=criado_em.asc`) : [],
    nomesDasVendas(b, vendas),
  ]);
  return { caixa, movimentos, pedidos, vendasBrutas: vendas, vendas: vendas.map((v) => linhaDaVenda(v, nomes)), ...calcularCaixa(caixa, movimentos, pedidos, vendas) };
}

// Vendas de produto do dia como a tela do caixa mostra (pedido do Tiago, 03/12): o dono ajusta ou desfaz cada uma ali mesmo.
// O nome do produto e do cliente: se a leitura falhar, a venda aparece sem o nome (a conta do caixa não depende disso).
async function nomesDasVendas(b, vendas) {
  const ids = (k) => [...new Set(vendas.map((v) => v[k]).filter(Boolean))];
  const prods = ids("produto_id"), clis = ids("cliente_id");
  const [produtos, clientes] = await Promise.all([
    prods.length ? rest(`produtos?barbearia_id=eq.${b}&id=in.(${prods.join(",")})&select=id,nome,preco_variavel`).catch(() => []) : [],
    clis.length ? rest(`clientes?barbearia_id=eq.${b}&id=in.(${clis.join(",")})&select=id,nome&limit=500`).catch(() => []) : [],
  ]);
  return { produtos: new Map(produtos.map((p) => [p.id, p])), clientes: new Map(clientes.map((c) => [c.id, c.nome])) };
}
function linhaDaVenda(v, nomes) {
  const p = nomes.produtos.get(v.produto_id) || {};
  const unidades = Math.abs(Number(v.quantidade) || 0);
  const precoUnit = v.preco_unit == null ? 0 : Number(v.preco_unit);
  return {
    id: v.id,
    produto: p.nome || "Produto",
    variavel: p.preco_variavel === true,
    unidades,
    precoUnit,
    custoUnit: p.preco_variavel === true && v.custo_unit != null ? Number(v.custo_unit) : null,
    valor: r2(unidades * precoUnit),
    forma_pagamento: v.forma_pagamento || null,
    cliente: (v.cliente_id && nomes.clientes.get(v.cliente_id)) || "",
    profissional_id: v.profissional_id || null,
    criado_em: v.criado_em || null,
  };
}

async function ler(ctx, dia, mesPedido) {
  const hoje = hojeBr();
  const b = ctx.barbeariaId;
  const mes = mesDoDiaADia(mesPedido, dia, hoje);
  const iv = intervaloDoMes(mes, hoje);
  const noMes = dia >= iv.de && dia <= iv.ate;
  // Resultado do dia e dia a dia: se a leitura falhar, o caixa abre sem eles (a conta da gaveta não depende disso)
  const [d, esquecido, historico, equipe, doMes, soDoDia, pagosFora, marcadosNao] = await Promise.all([
    doDia(ctx, dia),
    rest(`caixas?barbearia_id=eq.${b}&dia=lt.${hoje}&fechado_em=is.null&select=dia,resumo,aberto_em&order=dia.desc&limit=1`),
    rest(`caixas?barbearia_id=eq.${b}&fechado_em=not.is.null&select=dia,contado,esperado,fica_troco,resumo&order=dia.desc&limit=14`),
    rest(`profissionais?barbearia_id=eq.${b}&select=id,nome,ativo,comissao_pct&order=criado_em.asc`),
    lerResultados(b, iv.de, iv.ate).catch(() => null),
    noMes || dia > hoje ? null : lerResultados(b, dia, dia).catch(() => null),
    // Pago ao barbeiro fora da gaveta neste dia (fase 50, Pix pelo Financeiro): entra no "já pago" das comissões do dia.
    // Se a leitura falhar, o caixa abre igual (a gaveta não depende disso).
    rest(`comissao_pagamentos?barbearia_id=eq.${b}&dia=eq.${dia}&select=id,valor,profissional_id,dia,forma,motivo`).catch(() => []),
    // Os marcados como Não realizado neste dia: a tela lista para desfazer o que foi marcado sem querer (pedido do Tiago, 15/12).
    // Se a leitura falhar, o caixa abre igual.
    rest(`pedidos?barbearia_id=eq.${b}&dia=eq.${dia}&status=eq.nao_realizado&select=id,dia,status,horario,horario_fim,duracao_min,cliente,servico,profissional,profissional_id,valor,forma_pagamento,gorjeta,clube_assinante_id,motivo&limit=300`).catch(() => []),
  ]);
  const diasDoMes = doMes ? doMes.dias : null;
  const resultado = noMes ? (diasDoMes || []).find((x) => x.dia === dia) || null : (soDoDia && soDoDia.dias[0]) || null;
  const nomes = {};
  equipe.forEach((p) => (nomes[p.id] = p.nome));
  // O troco que ficou na gaveta no último fechamento antes deste dia: sugestão para abrir. Se um caixa mais recente que esse
  // foi reaberto (fechamento desfeito para ajustar), vale o troco que tinha ficado nele: esse dinheiro já está na gaveta.
  // Dia que já passou sem caixa, mais antigo que a lista: busca o fechamento anterior a ele
  const fechadoAntes = historico.find((h) => h.dia < dia && h.fica_troco != null) || (dia < hoje && !d.caixa ? await fechamentoAntes(b, dia) : null);
  const reaberto = reabertoDe(esquecido[0]);
  const anterior = reaberto && reaberto.fica_troco != null && esquecido[0].dia < dia && (!fechadoAntes || esquecido[0].dia > fechadoAntes.dia) ? reaberto : fechadoAntes;
  // conta: o atendimento marcado já aconteceu, então conta como Realizado quando o caixa fechar (pedido do Tiago, 15/12); o de
  // hoje que ainda não chegou na hora fica de fora
  const agoraMin = agoraMinBr();
  const semRealizado = d.pedidos.filter((p) => p.status !== "realizado").map((p) => ({ ...linhaDoAtendimento(p), conta: jaAconteceu(p, hoje, agoraMin) })).sort(porHorario);
  return {
    dia,
    hoje,
    caixa: d.caixa,
    movimentos: d.movimentos.map((m) => ({ ...m, profissional: m.profissional_id ? nomes[m.profissional_id] || "Barbeiro" : null })),
    entradas: d.entradas,
    total: d.total,
    gorjetas: d.gorjetas,
    troco: d.troco,
    retiradas: d.retiradas,
    retiradasPor: d.retiradasPor,
    reforcos: d.reforcos,
    esperado: d.esperado,
    // Atendimentos do dia ainda sem "Realizado" ou "Não realizado": o dinheiro deles ainda não entrou na conta.
    // A tela lista cada um (hora, barbeiro, cliente, serviço) para a barbearia resolver ali mesmo (pedido da Dom Manolo, 02/12).
    pendentes: semRealizado.length,
    // Destes, os que já aconteceram: viram Realizado ao fechar o caixa (ou no botão "Contar todos como Realizado")
    aContar: semRealizado.filter((p) => p.conta).length,
    semRealizado,
    // Os já realizados, com a forma de pagamento: enquanto o caixa está aberto dá para corrigir (marcou Pix e foi dinheiro)
    realizados: d.pedidos.filter((p) => p.status === "realizado").map(linhaDoAtendimento).sort(porHorario),
    // Os que ficaram de fora da conta por serem Não realizado (com o motivo): "Voltar para Realizado" desfaz, com o caixa aberto
    naoRealizados: (marcadosNao || []).filter((p) => p.status === "nao_realizado").map((p) => ({ ...linhaDoAtendimento(p), motivo: p.motivo || null })).sort(porHorario),
    // As vendas de produto do dia (a mais antiga em cima): com o caixa aberto, o dono ajusta o valor e a forma ou desfaz a venda
    vendas: d.vendas.map(({ profissional_id, ...v }) => ({ ...v, profissional: profissional_id ? nomes[profissional_id] || "" : "" })),
    abertoAntes: esquecido[0] ? esquecido[0].dia : null,
    // O caixa que ficou aberto foi reaberto pelo dono (não esquecido): a faixa da tela fala de outro jeito
    abertoAntesReaberto: !!reaberto,
    // Caixa de um dia que já passou aberto depois (pedido do Tiago, 04/12): a faixa também fala de outro jeito
    abertoAntesDepois: !reaberto && !!esquecido[0] && !!esquecido[0].aberto_em && diaBrDe(esquecido[0].aberto_em) > esquecido[0].dia,
    trocoSugerido: anterior ? Number(anterior.fica_troco) : null,
    // Reabrir (pedido do Tiago, 04/12): só caixa fechado, de hoje ou de até 60 dias atrás
    podeReabrir: !!(d.caixa && d.caixa.fechado_em) && dia >= somaDias(hoje, -DIAS_PARA_REABRIR),
    // Abrir o caixa de um dia sem caixa (pedido do Tiago, 04/12): hoje ou um dia que já passou, até 60 dias atrás
    podeAbrir: !d.caixa && dia <= hoje && dia >= somaDias(hoje, -DIAS_PARA_REABRIR),
    diasParaReabrir: DIAS_PARA_REABRIR,
    profissionais: equipe.filter((p) => p.ativo).map((p) => ({ id: p.id, nome: p.nome })),
    historico: historico.map((h) => ({
      dia: h.dia,
      contado: Number(h.contado),
      esperado: Number(h.esperado),
      diferenca: r2(Number(h.contado) - Number(h.esperado)),
      ficaTroco: h.fica_troco == null ? null : Number(h.fica_troco),
      total: h.resumo && h.resumo.total != null ? Number(h.resumo.total) : null,
    })),
    // De onde veio cada receita, cada custo e o lucro do dia (pedido do Tiago, 03/12); null se a leitura falhou
    resultado,
    // Faturamento, custo e lucro de cada dia do mês, o mais recente em cima, e o total
    diaADia: diasDoMes ? diaADiaDe(mes, iv, diasDoMes) : null,
    // Taxa da maquininha informada (fase 48, opcional): a janela "Taxas da maquininha" mostra o que já está salvo
    taxas: (doMes && doMes.taxas) || (soDoDia && soDoDia.taxas) || null,
    // Comissão de cada barbeiro no dia (pedido do Tiago, 03/12): a dos atendimentos realizados menos o que foi pago a ele pela
    // gaveta neste dia (retirada "Pagar barbeiro"). A mesma conta do filtro de período do Financeiro.
    comissoes: comissoesDoPeriodo(dia, dia, { pedidos: d.pedidos, retiradas: d.movimentos.filter((m) => m.tipo === "retirada").map((m) => ({ ...m, dia })), profissionais: equipe, pagamentosFora: pagosFora || [], vendas: (d.vendasBrutas || []).map((v) => ({ ...v, dia })) }),
  };
}

// Taxa da maquininha (fase 48, opcional): % do débito, do crédito à vista e do crédito parcelado. Campo vazio = sem taxa.
async function salvarTaxas(res, ctx, b) {
  const corpo = {};
  for (const f of FORMAS_COM_TAXA) {
    const v = b[f] == null ? "" : String(b[f]).replace("%", "").trim();
    if (!v) { corpo["taxa_" + f] = null; continue; }
    const n = Number(v.replace(",", "."));
    if (!/^\d+([.,]\d+)?$/.test(v) || !Number.isFinite(n) || n > 30) return res.status(400).json({ message: "Taxa inválida: use um número de 0 a 30. Ex.: 4,99" });
    corpo["taxa_" + f] = Math.round(n * 100) / 100;
  }
  await rest(`barbearias?id=eq.${ctx.barbeariaId}`, { metodo: "PATCH", prefer: "return=minimal", corpo });
  return res.status(200).json({ ok: true, taxas: taxasDe(corpo) });
}

// Dia do pedido: hoje ou um dia que já passou (caixa que ficou aberto)
function diaDo(b) {
  const dia = b.dia ? String(b.dia) : hojeBr();
  return dataValida(dia) && dia <= hojeBr() ? dia : null;
}

// Abre o caixa de hoje ou o de um dia que já passou e não teve caixa (pedido do Tiago, 04/12), até 60 dias atrás. Só o dono
// (contexto). Depois funciona como qualquer caixa: atendimentos, vendas, retiradas e fechar com a contagem. O dia seguinte não
// muda (o troco dele foi gravado quando abriu) e o Financeiro só conta a sobra ou a falta quando esse caixa fechar.
async function abrir(res, ctx, b) {
  const dia = diaDo(b);
  if (!dia) return res.status(400).json({ message: "Data inválida." });
  const hoje = hojeBr();
  if (dia < somaDias(hoje, -DIAS_PARA_REABRIR)) return res.status(400).json({ message: `Dá para abrir o caixa de hoje ou de até ${DIAS_PARA_REABRIR} dias atrás.` });
  const troco = b.troco == null || b.troco === "" ? 0 : dinheiro(b.troco);
  if (troco == null || Number.isNaN(troco)) return res.status(400).json({ message: "Troco inválido. Ex.: 50,00" });
  try {
    await rest("caixas", { metodo: "POST", prefer: "return=minimal", corpo: { barbearia_id: ctx.barbeariaId, dia, troco, aberto_por: ctx.usuarioId } });
  } catch (e) {
    if (/duplicate|unique/i.test(e.message)) return res.status(409).json({ message: dia === hoje ? "O caixa de hoje já foi aberto." : `O caixa de ${dia.slice(8)}/${dia.slice(5, 7)} já foi aberto.` });
    throw e;
  }
  return res.status(201).json({ ok: true, dia });
}

async function movimento(res, ctx, b) {
  const dia = diaDo(b);
  if (!dia) return res.status(400).json({ message: "Data inválida." });
  const tipo = b.tipo === "retirada" || b.tipo === "reforco" ? b.tipo : null;
  if (!tipo) return res.status(400).json({ message: "Escolha retirada ou reforço." });
  const valor = dinheiro(b.valor);
  if (valor == null || Number.isNaN(valor) || valor <= 0) return res.status(400).json({ message: "Informe o valor. Ex.: 100,00" });
  // Retirada: para onde foi o dinheiro (o Financeiro depende disso). Vale: de qual barbeiro.
  let categoria = null;
  let profissionalId = null;
  if (tipo === "retirada") {
    categoria = CATEGORIAS_RETIRADA.includes(b.categoria) ? b.categoria : null;
    if (!categoria) return res.status(400).json({ message: "Escolha para que é a retirada." });
    if (categoria === "vale") {
      profissionalId = String(b.profissionalId || "");
      if (!UUID.test(profissionalId)) return res.status(400).json({ message: "Escolha o barbeiro." });
      const p = await rest(`profissionais?id=eq.${profissionalId}&barbearia_id=eq.${ctx.barbeariaId}&select=id`);
      if (!p.length) return res.status(400).json({ message: "Barbeiro não encontrado." });
    }
  }
  const c = (await rest(`caixas?barbearia_id=eq.${ctx.barbeariaId}&dia=eq.${dia}&select=id,fechado_em`))[0];
  if (!c) return res.status(409).json({ message: "Abra o caixa antes." });
  if (c.fechado_em) return res.status(409).json({ message: "Este caixa já foi fechado. Reabra para mexer." });
  await rest("caixa_movimentos", {
    metodo: "POST",
    prefer: "return=minimal",
    corpo: { caixa_id: c.id, barbearia_id: ctx.barbeariaId, dia, tipo, valor, motivo: texto(b.motivo, 80), categoria, profissional_id: profissionalId },
  });
  return res.status(201).json({ ok: true });
}

// Registro errado: apaga, mas só com o caixa ainda aberto (o fechado guarda a foto do dia)
async function apagarMovimento(res, ctx, b) {
  const id = String(b.id || "");
  if (!UUID.test(id)) return res.status(400).json({ message: "Registro inválido." });
  const m = (await rest(`caixa_movimentos?id=eq.${id}&barbearia_id=eq.${ctx.barbeariaId}&select=id,caixa_id`))[0];
  if (!m) return res.status(404).json({ message: "Registro não encontrado." });
  const c = (await rest(`caixas?id=eq.${m.caixa_id}&barbearia_id=eq.${ctx.barbeariaId}&select=fechado_em`))[0];
  if (!c || c.fechado_em) return res.status(409).json({ message: "Este caixa já foi fechado. Reabra para apagar." });
  await rest(`caixa_movimentos?id=eq.${id}&barbearia_id=eq.${ctx.barbeariaId}`, { metodo: "DELETE", prefer: "return=minimal" });
  return res.status(200).json({ ok: true });
}

async function fechar(res, ctx, b) {
  const dia = diaDo(b);
  if (!dia) return res.status(400).json({ message: "Data inválida." });
  const contado = dinheiro(b.contado);
  if (contado == null || Number.isNaN(contado)) return res.status(400).json({ message: "Informe o dinheiro contado na gaveta. Ex.: 230,00" });
  let d = await doDia(ctx, dia);
  if (!d.caixa) return res.status(409).json({ message: "O caixa deste dia não foi aberto." });
  if (d.caixa.fechado_em) return res.status(409).json({ message: "Este caixa já foi fechado." });
  // Quanto fica na gaveta de troco para o próximo dia. Sem resposta: o mesmo troco da abertura (ou tudo, se tiver menos).
  // Caixa reaberto: o troco que tinha ficado no fechamento desfeito (o dia seguinte pode já ter aberto com ele).
  const antes = reabertoDe(d.caixa);
  const padrao = antes && antes.fica_troco != null ? Number(antes.fica_troco) : d.troco;
  const fica = b.ficaTroco == null || b.ficaTroco === "" ? Math.min(contado, padrao) : dinheiro(b.ficaTroco);
  if (fica == null || Number.isNaN(fica)) return res.status(400).json({ message: "Troco para o próximo dia inválido. Ex.: 100,00" });
  if (fica > contado) return res.status(400).json({ message: "O troco que fica na gaveta não pode ser maior que o dinheiro contado." });
  // O marcado que já aconteceu conta como Realizado (pedido do Tiago, 15/12): quem fecha só marcou as exceções. Sem a forma de
  // pagamento (cai em "Sem forma informada"), então a gaveta esperada não muda. Se algum não deu para contar, não fecha com ele
  // de fora sem ninguém saber: pede para tentar de novo.
  const contados = await realizarMarcados(ctx.barbeariaId, dia);
  if (contados.falharam) return res.status(503).json({ message: "Não deu para contar todos os atendimentos marcados como Realizados agora. Nada foi fechado: tente fechar de novo em instantes." });
  if (contados.realizados) d = await doDia(ctx, dia);
  const recolhido = r2(contado - fica);
  const resumo = { entradas: d.entradas, total: d.total, gorjetas: d.gorjetas, troco: d.troco, retiradas: d.retiradas, retiradasPor: d.retiradasPor, reforcos: d.reforcos, recolhido };
  // Reaberto e fechado de novo: a contagem desfeita continua guardada na foto do dia, para conferir depois
  if (antes) resumo.anterior = antes;
  const corpo = { fechado_em: new Date().toISOString(), contado, esperado: d.esperado, fica_troco: fica, resumo, observacao: String(b.observacao || "").trim().slice(0, 300) };
  // Só fecha o que ainda está aberto (dois toques ao mesmo tempo não fecham duas vezes)
  const [f] = await rest(`caixas?id=eq.${d.caixa.id}&fechado_em=is.null`, { metodo: "PATCH", prefer: "return=representation", corpo });
  if (!f) return res.status(409).json({ message: "Este caixa já foi fechado." });
  return res.status(200).json({ esperado: d.esperado, contado, diferenca: r2(contado - d.esperado), ficaTroco: fica, recolhido, realizados: contados.realizados });
}

// "Contar todos como Realizado" (pedido do Tiago, 15/12): o marcado que já aconteceu vira Realizado agora, para a equipe ver a
// conta e marcar a forma de pagamento e as exceções antes de fechar. Só com o caixa do dia aberto (o fechado guarda a foto do dia).
async function realizarMarcadosDoDia(res, ctx, b) {
  const dia = diaDo(b);
  if (!dia) return res.status(400).json({ message: "Data inválida." });
  const c = (await rest(`caixas?barbearia_id=eq.${ctx.barbeariaId}&dia=eq.${dia}&select=id,fechado_em`))[0];
  if (!c) return res.status(409).json({ message: "Abra o caixa antes." });
  if (c.fechado_em) return res.status(409).json({ message: "Este caixa já foi fechado. Reabra para mexer." });
  const r = await realizarMarcados(ctx.barbeariaId, dia);
  if (r.falharam) return res.status(503).json({ message: "Não deu para contar todos os atendimentos como Realizados agora. Tente de novo em instantes.", realizados: r.realizados });
  return res.status(200).json({ ok: true, realizados: r.realizados, semPreco: r.semPreco });
}

// Reabrir (pedido do Tiago, 04/12): desfaz o fechamento de hoje ou de um dia de até 60 dias atrás, para ajustar atendimentos,
// vendas e retiradas, e depois fechar de novo com uma nova contagem. Só o dono (contexto). A contagem desfeita fica guardada em
// resumo.anterior: a tela mostra e o novo fechamento sugere o mesmo troco. O dia seguinte não muda (o troco dele foi gravado
// quando abriu). Financeiro e resultado do dia são ao vivo: a sobra ou falta do dia sai do lucro até o caixa fechar de novo.
async function reabrir(res, ctx, b) {
  const dia = diaDo(b);
  if (!dia) return res.status(400).json({ message: "Data inválida." });
  if (dia < somaDias(hojeBr(), -DIAS_PARA_REABRIR)) return res.status(400).json({ message: `Dá para reabrir o caixa de hoje ou de até ${DIAS_PARA_REABRIR} dias atrás.` });
  const c = (await rest(`caixas?barbearia_id=eq.${ctx.barbeariaId}&dia=eq.${dia}&select=id,fechado_em,contado,esperado,fica_troco`))[0];
  if (!c || !c.fechado_em) return res.status(409).json({ message: "Não há caixa fechado neste dia." });
  const anterior = { fechado_em: c.fechado_em, contado: numOuNulo(c.contado), esperado: numOuNulo(c.esperado), fica_troco: numOuNulo(c.fica_troco), reaberto_em: new Date().toISOString() };
  const corpo = { fechado_em: null, contado: null, esperado: null, fica_troco: null, resumo: { anterior } };
  // Só reabre o que ainda está fechado (dois toques ao mesmo tempo não reabrem duas vezes)
  const [f] = await rest(`caixas?id=eq.${c.id}&barbearia_id=eq.${ctx.barbeariaId}&fechado_em=not.is.null`, { metodo: "PATCH", prefer: "return=representation", corpo });
  if (!f) return res.status(409).json({ message: "Não há caixa fechado neste dia." });
  return res.status(200).json({ ok: true, dia });
}

async function area(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const ctx = await contexto(req);
    if (ctx.erro) return res.status(ctx.erro[0]).json({ message: ctx.erro[1] });
    if (req.method === "GET") {
      const dia = String((req.query && req.query.dia) || hojeBr());
      if (!dataValida(dia)) return res.status(400).json({ message: "Data inválida." });
      return res.status(200).json(await ler(ctx, dia, req.query && req.query.mes));
    }
    if (req.method !== "POST") return res.status(405).json({ message: "Método não permitido." });
    const b = corpoDe(req);
    if (b.acao === "abrir") return await abrir(res, ctx, b);
    if (b.acao === "movimento") return await movimento(res, ctx, b);
    if (b.acao === "apagar-movimento") return await apagarMovimento(res, ctx, b);
    if (b.acao === "fechar") return await fechar(res, ctx, b);
    if (b.acao === "realizar-marcados") return await realizarMarcadosDoDia(res, ctx, b);
    if (b.acao === "reabrir") return await reabrir(res, ctx, b);
    if (b.acao === "taxas") return await salvarTaxas(res, ctx, b);
    return res.status(400).json({ message: "Ação desconhecida." });
  } catch (e) {
    return falha(res, e, `${req.method} /api/equipe?area=caixa`);
  }
}

module.exports = { area, calcularCaixa, mesDoDiaADia, intervaloDoMes, diaADiaDe };
