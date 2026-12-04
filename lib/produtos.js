// Produtos vendidos na barbearia (fase 19): preço de compra e de venda, estoque fácil e alerta de estoque baixo.
// Rota: /api/equipe?area=produtos (limite de funções da Vercel no plano gratuito).
// GET  -> produtos, os que estão acabando e as vendas de hoje. O barbeiro não vê o preço de compra nem o lucro.
//        Para o dono, "hoje" não inclui a prótese (produto de preço variável): ela vem separada em "hojeProtese" (fase 45).
// GET ?variaveis=1[&mes=AAAA-MM] -> só o dono: as vendas de preço variável (a prótese) do mês, cada uma com cliente, custo, preço
//        e lucro, e os totais do mês. É o que a aba Prótese do painel mostra (fase 45).
// POST { acao, ... }
//   "criar"   { nome, custo, preco, estoque, minimo, preco_variavel? }  só o dono; o estoque inicial entra como reposição
//   "editar"  { id, nome?, custo?, preco?, minimo?, ativo? } só o dono
//   "estoque" { id, quantidade, custo? }  +N repõe (com o preço de compra), -N tira sem venda (perda, uso). Só o dono
//   "vender"  { id, quantidade, profissionalId?, forma_pagamento?, custo?, preco?, clienteId?, dia? }  dono ou barbeiro (o barbeiro vende em nome dele)
//   "apagar"  { id }  só o dono e só produto que nunca foi vendido (venda fica no Financeiro: aí, desativar)
//   "ajustar-venda"  { id, forma_pagamento?, preco?, custo? }  só o dono (aba Caixa, fase 49): valor pago por unidade e forma
//   "desfazer-venda" { id }  só o dono (aba Caixa, fase 49): a venda sai e o estoque volta. As duas só com o caixa do dia aberto
// Cada venda grava o preço e o custo do momento (função produto_movimentar): o Financeiro mostra bruto, custo e lucro.
// Produto de preço variável (fase 43, a peça da prótese): o custo e o preço mudam a cada compra e venda, então não valem os
// do cadastro. Na venda, "custo" (pegou por) e "preco" (vendeu por) são obrigatórios e vão para o movimento; não usa estoque.
// Cliente da venda (fase 44): o dono pode dizer para quem vendeu (clienteId, da carteira da barbearia). A compra fica na ficha do
// cliente (lib/clientes.js), junto com os atendimentos, e o Financeiro mostra o nome. O barbeiro não tem a carteira: não escolhe cliente.
// Data da venda (fase 47): o dono pode registrar a venda com a data de um dia que já passou (hoje ou até 60 dias atrás), por exemplo
// uma prótese que ficou marcada como serviço: a venda entra no caixa e no Financeiro daquele dia. Sem "dia", vale hoje. O barbeiro não
// escolhe a data. Se o caixa daquele dia já foi fechado, recusa: o fechamento guarda a foto do dia e a sobra ou falta já entrou
// no Financeiro, então o dono reabre o caixa (aba Caixa), registra a venda e fecha de novo. A resposta traz "dia" (o dia gravado).
const { rest } = require("./supabase");
const { FORMAS_PAGAMENTO, vendasVariaveisDe, grupoDeVendas, FILTRO_PROTESE } = require("./financeiro-calculo");
const { valorDoTexto } = require("./precos");
const { usuarioDaRequisicao, perfilDoContexto, ehAdmin, papelDemo, profissionalDemo } = require("./conta");
const { texto } = require("./agenda");
const { hojeBr, somaDias, dataValida } = require("./horarios");
const { falha, corpoDe, UUID } = require("./seguranca");
const { avisarEstoqueBaixo } = require("./avisos");

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

async function contexto(req) {
  const u = await usuarioDaRequisicao(req);
  if (!u) return { erro: [401, "Entre na sua conta para continuar."] };
  const perfil = await perfilDoContexto(u, req);
  if (!perfil || !perfil.barbearia_id) return { erro: [403, "Sua conta ainda não está ligada a uma barbearia."] };
  const prof = perfil.visaoAdmin ? [] : papelDemo(u.id) === "barbeiro" ? [await profissionalDemo("id")].filter(Boolean) : papelDemo(u.id) ? [] : await rest(`profissionais?perfil_user_id=eq.${u.id}&barbearia_id=eq.${perfil.barbearia_id}&select=id`);
  if (ehAdmin(perfil)) return { barbeariaId: perfil.barbearia_id, dono: true, meu: prof[0] ? prof[0].id : null };
  if (!prof.length) return { erro: [403, "Seu perfil não vende produtos."] };
  return { barbeariaId: perfil.barbearia_id, dono: false, meu: prof[0].id };
}

// "35", "35,5", "1.234,56" ou 35.5 -> número; vazio -> null; inválido -> NaN
function dinheiro(v) {
  if (v === "" || v == null) return null;
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 && v <= 1e6 ? r2(v) : NaN;
  let t = String(v).trim().replace(/[^\d,.]/g, "");
  if (!t) return NaN;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n <= 1e6 ? r2(n) : NaN;
}
function inteiro(v, min, max) {
  if (v === "" || v == null) return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : NaN;
}
// Valor da venda de preço variável ("pegou por" e "vendeu por"): de 0 a 100000, com vírgula ou ponto; vazio ou inválido -> null.
// Número vem como número (a regra do ponto de milhar do texto não vale) e o sinal de menos não é aceito (valorDoTexto o tiraria).
function valorDaVenda(v) {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 && v <= 100000 ? r2(v) : null;
  if (/^\s*-/.test(String(v == null ? "" : v))) return null;
  return valorDoTexto(v);
}
// Produto de preço variável não usa estoque: nunca está "acabando"
const baixo = (p) => p.ativo && !p.preco_variavel && p.estoque <= Math.max(0, p.estoque_minimo);

async function listar(ctx) {
  const [produtos, vendas] = await Promise.all([
    rest(`produtos?barbearia_id=eq.${ctx.barbeariaId}&select=id,nome,custo,preco,estoque,estoque_minimo,foto,ativo,preco_variavel&order=nome.asc`),
    rest(`produto_movimentos?barbearia_id=eq.${ctx.barbeariaId}&tipo=eq.venda&dia=eq.${hojeBr()}&select=produto_id,quantidade,preco_unit,custo_unit,profissional_id`),
  ]);
  const minhas = ctx.dono ? vendas : vendas.filter((v) => v.profissional_id === ctx.meu);
  // O dono vê a prótese (preço variável) separada dos demais produtos (fase 45); o barbeiro vê tudo o que ele vendeu, como antes
  const variaveis = new Set(produtos.filter((p) => p.preco_variavel).map((p) => p.id));
  const doBalcao = ctx.dono ? minhas.filter((v) => !variaveis.has(v.produto_id)) : minhas;
  const unidades = doBalcao.reduce((t, v) => t - v.quantidade, 0);
  const bruto = doBalcao.reduce((t, v) => t + -v.quantidade * Number(v.preco_unit || 0), 0);
  const custo = doBalcao.reduce((t, v) => t + -v.quantidade * Number(v.custo_unit || 0), 0);
  return {
    dono: ctx.dono,
    produtos: produtos.map((p) => {
      const item = { id: p.id, nome: p.nome, preco: Number(p.preco), estoque: p.estoque, minimo: p.estoque_minimo, foto: p.foto, ativo: p.ativo, baixo: baixo(p), variavel: p.preco_variavel === true };
      if (ctx.dono) {
        item.custo = p.custo == null ? null : Number(p.custo);
        item.lucro = p.custo == null ? null : r2(Number(p.preco) - Number(p.custo));
      }
      return item;
    }),
    baixos: produtos.filter(baixo).map((p) => ({ id: p.id, nome: p.nome, estoque: p.estoque })),
    hoje: ctx.dono ? { unidades, bruto: r2(bruto), custo: r2(custo), lucro: r2(bruto - custo) } : { unidades, bruto: r2(bruto) },
    ...(ctx.dono ? { hojeProtese: grupoDeVendas(minhas.filter((v) => variaveis.has(v.produto_id))) } : {}),
  };
}

// Último dia de um mês "AAAA-MM"
function ultimoDiaDoMes(mes) {
  const [a, m] = mes.split("-").map(Number);
  return `${mes}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, "0")}`;
}

// As vendas de preço variável (a prótese) de um mês, para a aba Prótese (fase 45). Só o dono: tem custo e lucro.
// mes: "AAAA-MM"; vazio, inválido ou de um mês que ainda não chegou vale o mês de hoje. Sem produto de preço variável: temVariaveis false.
async function vendasVariaveis(ctx, pedido) {
  const hoje = hojeBr();
  const atual = hoje.slice(0, 7);
  const mes = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(pedido || "")) && String(pedido) <= atual ? String(pedido) : atual;
  const de = mes + "-01";
  const ate = mes === atual ? hoje : ultimoDiaDoMes(mes);
  const produtos = await rest(`produtos?barbearia_id=eq.${ctx.barbeariaId}&${FILTRO_PROTESE}&select=id,nome,ativo&order=nome.asc`);
  if (!produtos.length) return { temVariaveis: false, mes, atual, de, ate, produtos: [], totais: grupoDeVendas([]), vendas: [] };
  const ids = produtos.map((p) => p.id).join(",");
  const movimentos = await rest(`produto_movimentos?barbearia_id=eq.${ctx.barbeariaId}&tipo=eq.venda&produto_id=in.(${ids})&dia=gte.${de}&dia=lte.${ate}&select=id,produto_id,quantidade,preco_unit,custo_unit,forma_pagamento,dia,criado_em,cliente_id&order=dia.desc,criado_em.desc&limit=500`);
  const vendas = vendasVariaveisDe(movimentos, produtos);
  // O nome de quem comprou: se a leitura da carteira falhar, a lista só fica sem o nome
  const idsClientes = [...new Set(vendas.map((v) => v.clienteId).filter(Boolean))];
  const nomes = new Map();
  if (idsClientes.length) (await rest(`clientes?barbearia_id=eq.${ctx.barbeariaId}&id=in.(${idsClientes.join(",")})&select=id,nome&limit=500`).catch(() => [])).forEach((c) => nomes.set(c.id, c.nome));
  return {
    temVariaveis: true,
    mes,
    atual,
    de,
    ate,
    produtos: produtos.map((p) => ({ id: p.id, nome: p.nome, ativo: p.ativo })),
    totais: grupoDeVendas(movimentos),
    vendas: vendas.map((v) => ({ ...v, cliente: nomes.get(v.clienteId) || "" })),
  };
}

async function movimentar(ctx, corpo) {
  const r = await rest("rpc/produto_movimentar", { metodo: "POST", corpo: { p: { barbearia_id: ctx.barbeariaId, ...corpo } } });
  return r || {};
}

async function produtoDaBarbearia(ctx, id) {
  if (!UUID.test(String(id || ""))) return null;
  return (await rest(`produtos?id=eq.${id}&barbearia_id=eq.${ctx.barbeariaId}&select=id,nome,ativo,estoque,estoque_minimo,preco_variavel`))[0] || null;
}

async function criar(res, ctx, b) {
  const nome = texto(b.nome, 80);
  // Preço variável (a peça da prótese): custo e preço do cadastro são opcionais e não há estoque
  const variavel = b.preco_variavel === true;
  const custo = dinheiro(b.custo);
  const preco = dinheiro(b.preco);
  const estoque = variavel ? 0 : inteiro(b.estoque == null || b.estoque === "" ? 0 : b.estoque, 0, 100000);
  const minimo = variavel ? 0 : inteiro(b.minimo == null || b.minimo === "" ? 0 : b.minimo, 0, 100000);
  if (nome.length < 2) return res.status(400).json({ message: "Dê um nome ao produto." });
  if (Number.isNaN(preco) || (preco == null && !variavel)) return res.status(400).json({ message: variavel ? "Preço de venda inválido." : "Informe o preço de venda." });
  if (Number.isNaN(custo)) return res.status(400).json({ message: "Preço de compra inválido." });
  if (Number.isNaN(estoque) || Number.isNaN(minimo)) return res.status(400).json({ message: "Quantidade inválida: use números inteiros." });
  const existe = await rest(`produtos?barbearia_id=eq.${ctx.barbeariaId}&nome=eq.${encodeURIComponent(nome)}&select=id`);
  if (existe.length) return res.status(409).json({ message: "Já existe um produto com este nome." });
  const novo = { barbearia_id: ctx.barbeariaId, nome, custo, preco: preco == null ? 0 : preco, estoque_minimo: minimo, ...(variavel ? { preco_variavel: true } : {}) };
  const [p] = await rest("produtos", { metodo: "POST", prefer: "return=representation", corpo: novo });
  if (estoque > 0) await movimentar(ctx, { produto_id: p.id, tipo: "entrada", quantidade: estoque, custo_unit: custo });
  return res.status(201).json({ produto: { id: p.id, nome, estoque, variavel } });
}

async function editar(res, ctx, b) {
  const p = await produtoDaBarbearia(ctx, b.id);
  if (!p) return res.status(404).json({ message: "Produto não encontrado." });
  const corpo = {};
  if (b.nome !== undefined) {
    const nome = texto(b.nome, 80);
    if (nome.length < 2) return res.status(400).json({ message: "Dê um nome ao produto." });
    corpo.nome = nome;
  }
  if (b.custo !== undefined) {
    const c = dinheiro(b.custo);
    if (Number.isNaN(c)) return res.status(400).json({ message: "Preço de compra inválido." });
    corpo.custo = c;
  }
  if (b.preco !== undefined) {
    const v = dinheiro(b.preco);
    if (v == null || Number.isNaN(v)) return res.status(400).json({ message: "Preço de venda inválido." });
    corpo.preco = v;
  }
  if (b.minimo !== undefined) {
    const m = inteiro(b.minimo, 0, 100000);
    if (m == null || Number.isNaN(m)) return res.status(400).json({ message: "Mínimo inválido." });
    corpo.estoque_minimo = m;
  }
  if (b.ativo !== undefined) corpo.ativo = b.ativo === true;
  if (!Object.keys(corpo).length) return res.status(400).json({ message: "Nada para salvar." });
  try {
    await rest(`produtos?id=eq.${p.id}&barbearia_id=eq.${ctx.barbeariaId}`, { metodo: "PATCH", prefer: "return=minimal", corpo });
  } catch (e) {
    if (/duplicate|unique/i.test(e.message)) return res.status(409).json({ message: "Já existe um produto com este nome." });
    throw e;
  }
  return res.status(200).json({ ok: true });
}

async function estoque(res, ctx, b) {
  const p = await produtoDaBarbearia(ctx, b.id);
  if (!p) return res.status(404).json({ message: "Produto não encontrado." });
  if (p.preco_variavel) return res.status(409).json({ message: p.nome + " não usa estoque: o custo e o preço são informados a cada venda." });
  const qtd = inteiro(b.quantidade, -100000, 100000);
  if (!qtd) return res.status(400).json({ message: "Informe a quantidade (ex.: 1, 6 ou -1)." });
  const custo = dinheiro(b.custo);
  if (Number.isNaN(custo)) return res.status(400).json({ message: "Preço de compra inválido." });
  const r = await movimentar(ctx, qtd > 0 ? { produto_id: p.id, tipo: "entrada", quantidade: qtd, custo_unit: custo } : { produto_id: p.id, tipo: "ajuste", quantidade: qtd });
  if (r.erro) return res.status(404).json({ message: "Produto não encontrado." });
  return res.status(200).json({ estoque: r.estoque, baixo: r.estoque <= Math.max(0, r.minimo) });
}

// Data da venda (fase 47): vazia = hoje (o banco usa o dia de Brasília). Só o dono escolhe outro dia: hoje ou até 60 dias atrás
// (o Financeiro olha o trimestre, então venda mais antiga sumiria das contas). Devolve { dia } (null = hoje) ou { erro: [status, mensagem] }.
const DIAS_PARA_TRAS = 60;
async function diaDaVenda(ctx, pedido) {
  if (pedido == null || pedido === "") return { dia: null };
  if (!ctx.dono) return { erro: [403, "Só o dono registra a venda de outro dia."] };
  const dia = String(pedido);
  const hoje = hojeBr();
  if (!dataValida(dia)) return { erro: [400, "Data da venda inválida."] };
  if (dia > hoje) return { erro: [400, "A data da venda não pode ser depois de hoje."] };
  if (dia < somaDias(hoje, -DIAS_PARA_TRAS)) return { erro: [400, `A venda pode ser de hoje ou de até ${DIAS_PARA_TRAS} dias atrás.`] };
  if (dia === hoje) return { dia: null };
  // Caixa daquele dia já fechado: o fechamento guarda a foto do dia (e a sobra ou falta já entrou no lucro), então reabre antes
  const caixa = (await rest(`caixas?barbearia_id=eq.${ctx.barbeariaId}&dia=eq.${dia}&select=fechado_em`))[0];
  if (caixa && caixa.fechado_em) return { erro: [409, `O caixa de ${dia.slice(8)}/${dia.slice(5, 7)} já foi fechado. Reabra o caixa desse dia (aba Caixa), registre a venda e feche de novo.`] };
  return { dia };
}

// A % de comissão dos produtos da barbearia (fase 53; null = sem comissão). Se a leitura falhar, a venda segue sem comissão:
// não trava o balcão.
async function comissaoDosProdutos(barbeariaId) {
  const [b] = await rest(`barbearias?id=eq.${barbeariaId}&select=comissao_produtos`).catch((e) => { console.error("comissão dos produtos:", e.message); return []; });
  return b && b.comissao_produtos != null ? Number(b.comissao_produtos) : null;
}

async function vender(res, ctx, b) {
  const p = await produtoDaBarbearia(ctx, b.id);
  if (!p) return res.status(404).json({ message: "Produto não encontrado." });
  if (!p.ativo) return res.status(409).json({ message: "Este produto está desativado." });
  const qtd = b.quantidade == null || b.quantidade === "" ? 1 : inteiro(b.quantidade, 1, 1000);
  if (!qtd) return res.status(400).json({ message: "Quantidade inválida." });
  const forma = b.forma_pagamento || null;
  if (forma && !FORMAS_PAGAMENTO.includes(forma)) return res.status(400).json({ message: "Forma de pagamento inválida." });
  // Preço variável: "pegou por" (custo) e "vendeu por" (preço) são obrigatórios. Vender abaixo do custo pode: o lucro fica negativo.
  const pegou = p.preco_variavel ? valorDaVenda(b.custo) : null;
  const vendeu = p.preco_variavel ? valorDaVenda(b.preco) : null;
  if (p.preco_variavel && (pegou === null || vendeu === null)) {
    const falta = pegou === null && vendeu === null ? "por quanto você pegou e por quanto vendeu" : pegou === null ? "por quanto você pegou (Pegou por)" : "por quanto você vendeu (Vendeu por)";
    return res.status(400).json({ message: `Informe ${falta}, um valor de 0 a 100.000.` });
  }
  // Cliente da venda (opcional): só o dono, e só alguém da carteira desta barbearia
  let cliente = null;
  if (b.clienteId != null && b.clienteId !== "") {
    if (!ctx.dono) return res.status(403).json({ message: "Só o dono liga a venda a um cliente da carteira." });
    if (!UUID.test(String(b.clienteId))) return res.status(400).json({ message: "Cliente inválido." });
    cliente = (await rest(`clientes?id=eq.${b.clienteId}&barbearia_id=eq.${ctx.barbeariaId}&select=id,nome`))[0];
    if (!cliente) return res.status(404).json({ message: "Cliente não encontrado." });
  }
  // Data da venda (opcional, só o dono): hoje ou um dia que já passou
  const quando = await diaDaVenda(ctx, b.dia);
  if (quando.erro) return res.status(quando.erro[0]).json({ message: quando.erro[1] });
  // O barbeiro vende em nome dele; o dono diz quem vendeu ("Quem vendeu", opcional: sem barbeiro, sem comissão)
  let prof = ctx.dono ? null : ctx.meu;
  if (ctx.dono && b.profissionalId) {
    if (!UUID.test(String(b.profissionalId))) return res.status(400).json({ message: "Barbeiro inválido." });
    const x = await rest(`profissionais?id=eq.${b.profissionalId}&barbearia_id=eq.${ctx.barbeariaId}&select=id`);
    if (!x.length) return res.status(404).json({ message: "Barbeiro não encontrado." });
    prof = x[0].id;
  }
  // Comissão de quem vendeu (fase 53): a % dos produtos da barbearia no dia da venda fica gravada na venda
  const comissaoPct = prof ? await comissaoDosProdutos(ctx.barbeariaId) : null;
  const r = await movimentar(ctx, { produto_id: p.id, tipo: "venda", quantidade: qtd, profissional_id: prof, ...(comissaoPct != null ? { comissao_pct: comissaoPct } : {}), ...(forma ? { forma_pagamento: forma } : {}), ...(p.preco_variavel ? { custo_unit: pegou, preco_unit: vendeu } : {}), ...(cliente ? { cliente_id: cliente.id } : {}), ...(quando.dia ? { dia: quando.dia } : {}) });
  if (r.erro) return res.status(404).json({ message: "Produto não encontrado." });
  // O dia que o banco gravou (a tela diz a data da venda a partir dele) e, se houve, o nome do cliente
  const daVenda = { dia: r.dia || hojeBr(), ...(cliente ? { cliente: cliente.nome } : {}) };
  // Sem estoque, não há "estoque baixo". O lucro da venda só vai para o dono (o barbeiro não vê custo nem lucro)
  if (p.preco_variavel) return res.status(201).json({ estoque: r.estoque, baixo: false, semEstoque: false, ...(ctx.dono ? { lucro: r2((vendeu - pegou) * qtd) } : {}), ...daVenda });
  if (r.cruzou) await avisarEstoqueBaixo({ barbearia_id: ctx.barbeariaId, nome: p.nome, estoque: r.estoque }).catch((e) => console.error("aviso de estoque:", e.message));
  return res.status(201).json({ estoque: r.estoque, baixo: r.estoque <= Math.max(0, r.minimo), semEstoque: r.estoque < 0, ...daVenda });
}

// Ajustar ou desfazer uma venda já registrada (fase 49, pedido do Tiago, 03/12): o dono faz pela aba Caixa, ao conferir o dia.
// Só com o caixa daquele dia aberto (ou sem caixa): o fechamento guarda a foto do dia, então reabre antes (a regra da fase 47).
async function vendaDaBarbearia(ctx, id) {
  if (!UUID.test(String(id || ""))) return null;
  return (await rest(`produto_movimentos?id=eq.${id}&barbearia_id=eq.${ctx.barbeariaId}&tipo=eq.venda&select=id,produto_id,quantidade,preco_unit,custo_unit,forma_pagamento,dia`))[0] || null;
}
async function caixaFechadoNoDia(ctx, dia, oque) {
  const caixa = (await rest(`caixas?barbearia_id=eq.${ctx.barbeariaId}&dia=eq.${dia}&select=fechado_em`))[0];
  return caixa && caixa.fechado_em ? `O caixa de ${dia.slice(8)}/${dia.slice(5, 7)} já foi fechado. Reabra o caixa desse dia (aba Caixa) para ${oque}.` : null;
}

// "ajustar-venda" { id, forma_pagamento?, preco?, custo? }: o valor que o cliente pagou por unidade ("preco") e a forma.
// "custo" (pegou por) só na venda de preço variável (a prótese). Produto ou quantidade errada: desfazer e registrar de novo.
async function ajustarVenda(res, ctx, b) {
  const v = await vendaDaBarbearia(ctx, b.id);
  if (!v) return res.status(404).json({ message: "Venda não encontrada." });
  const p = (await rest(`produtos?id=eq.${v.produto_id}&barbearia_id=eq.${ctx.barbeariaId}&select=id,nome,preco_variavel`))[0];
  if (!p) return res.status(404).json({ message: "Produto não encontrado." });
  const corpo = {};
  if (b.forma_pagamento !== undefined) {
    if (!FORMAS_PAGAMENTO.includes(b.forma_pagamento)) return res.status(400).json({ message: "Escolha a forma de pagamento." });
    corpo.forma_pagamento = b.forma_pagamento;
  }
  if (b.preco !== undefined) {
    const preco = valorDaVenda(b.preco);
    if (preco === null) return res.status(400).json({ message: "Valor inválido: use um número de 0 a 100.000. Ex.: 35,00" });
    corpo.preco_unit = preco;
  }
  if (b.custo !== undefined) {
    if (!p.preco_variavel) return res.status(400).json({ message: "O custo da venda só muda no produto de preço variável (a prótese)." });
    const custo = valorDaVenda(b.custo);
    if (custo === null) return res.status(400).json({ message: "Pegou por inválido: use um número de 0 a 100.000. Ex.: 1500,00" });
    corpo.custo_unit = custo;
  }
  if (!Object.keys(corpo).length) return res.status(400).json({ message: "Nada para ajustar." });
  const fechado = await caixaFechadoNoDia(ctx, v.dia, "ajustar a venda");
  if (fechado) return res.status(409).json({ message: fechado });
  await rest(`produto_movimentos?id=eq.${v.id}&barbearia_id=eq.${ctx.barbeariaId}&tipo=eq.venda`, { metodo: "PATCH", prefer: "return=minimal", corpo });
  const unidades = Math.abs(Number(v.quantidade) || 0);
  const precoUnit = corpo.preco_unit != null ? corpo.preco_unit : Number(v.preco_unit) || 0;
  return res.status(200).json({ ok: true, produto: p.nome, unidades, valor: r2(unidades * precoUnit), forma_pagamento: corpo.forma_pagamento || v.forma_pagamento || null });
}

// "desfazer-venda" { id }: a venda sai do caixa, do Financeiro e da ficha do cliente, e o estoque volta (função produto_desfazer_venda,
// tudo de uma vez no banco). Produto de preço variável não tem estoque: só a venda sai.
async function desfazerVenda(res, ctx, b) {
  const v = await vendaDaBarbearia(ctx, b.id);
  if (!v) return res.status(404).json({ message: "Venda não encontrada." });
  const fechado = await caixaFechadoNoDia(ctx, v.dia, "desfazer a venda");
  if (fechado) return res.status(409).json({ message: fechado });
  const r = (await rest("rpc/produto_desfazer_venda", { metodo: "POST", corpo: { p: { barbearia_id: ctx.barbeariaId, movimento_id: v.id } } })) || {};
  if (r.erro) return res.status(404).json({ message: "Venda não encontrada." });
  return res.status(200).json({ ok: true, produto: r.produto || "", unidades: r.unidades, estoque: r.estoque == null ? null : r.estoque });
}

// Apagar: só produto que nunca foi vendido. Venda fica no histórico do Financeiro (bruto, custo, lucro):
// produto vendido só desativa. As reposições e ajustes do produto apagado saem junto (cascade no banco).
async function apagar(res, ctx, b) {
  const p = await produtoDaBarbearia(ctx, b.id);
  if (!p) return res.status(404).json({ message: "Produto não encontrado." });
  const vendas = await rest(`produto_movimentos?produto_id=eq.${p.id}&tipo=eq.venda&select=id&limit=1`);
  if (vendas.length) return res.status(409).json({ message: p.nome + " já foi vendido e fica no histórico do Financeiro. Use Desativar para tirar da venda." });
  await rest(`produtos?id=eq.${p.id}&barbearia_id=eq.${ctx.barbeariaId}`, { metodo: "DELETE", prefer: "return=minimal" });
  return res.status(200).json({ ok: true });
}

async function area(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const ctx = await contexto(req);
    if (ctx.erro) return res.status(ctx.erro[0]).json({ message: ctx.erro[1] });
    if (req.method === "GET") {
      // Vendas de preço variável de um mês (aba Prótese): só o dono, porque mostra custo e lucro
      if (req.query && req.query.variaveis) {
        if (!ctx.dono) return res.status(403).json({ message: "Só o dono vê as vendas e o lucro da prótese." });
        return res.status(200).json(await vendasVariaveis(ctx, req.query.mes));
      }
      return res.status(200).json(await listar(ctx));
    }
    if (req.method !== "POST") return res.status(405).json({ message: "Método não permitido." });
    const b = corpoDe(req);
    if (b.acao === "vender") return await vender(res, ctx, b);
    if (!ctx.dono) return res.status(403).json({ message: "Só o dono cadastra produtos e mexe no estoque." });
    if (b.acao === "criar") return await criar(res, ctx, b);
    if (b.acao === "editar") return await editar(res, ctx, b);
    if (b.acao === "estoque") return await estoque(res, ctx, b);
    if (b.acao === "apagar") return await apagar(res, ctx, b);
    if (b.acao === "ajustar-venda") return await ajustarVenda(res, ctx, b);
    if (b.acao === "desfazer-venda") return await desfazerVenda(res, ctx, b);
    return res.status(400).json({ message: "Ação desconhecida." });
  } catch (e) {
    return falha(res, e, `${req.method} /api/equipe?area=produtos`);
  }
}

module.exports = { area, listar, dinheiro, valorDaVenda, vendasVariaveis };
