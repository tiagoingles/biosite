// Reabrir o caixa (pedido do Tiago, 04/12): o dono desfaz o fechamento de hoje ou de um dia de até 60 dias atrás para ajustar
// atendimentos, vendas e retiradas, e fecha de novo com uma nova contagem. A contagem desfeita fica guardada (resumo.anterior):
// a tela mostra, o novo fechamento sugere o mesmo troco e a abertura do dia seguinte também. O barbeiro não reabre.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const A = require("./ajuda");
const equipe = require("../api/equipe");
const { somaDias } = require("../lib/horarios");

const CAIXA = "c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0";
const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const fechado = (dia, extra = {}) => ({
  id: CAIXA, dia, troco: "50.00", aberto_em: dia + "T11:00:00Z", fechado_em: dia + "T23:00:00Z",
  contado: "180.00", esperado: "170.00", fica_troco: "100.00", resumo: { total: 300 }, observacao: "", ...extra,
});

function rotas(o = {}) {
  return [
    { metodo: "GET", padrao: /rest[/]v1[/]caixas[?]barbearia_id=eq[.][^&]+&dia=eq[.]/, resposta: () => ({ corpo: o.caixa ? [o.caixa] : [] }) },
    { metodo: "GET", padrao: /rest[/]v1[/]caixas[?]barbearia_id=eq[.][^&]+&dia=lt[.][^&]+&fechado_em=not[.]is[.]null/, resposta: { corpo: o.fechamentoAntes || [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]caixas[?]barbearia_id=eq[.][^&]+&dia=lt[.]/, resposta: { corpo: o.esquecido || [] } },
    { metodo: "POST", padrao: /rest[/]v1[/]caixas$/, resposta: o.criar || { status: 201 } },
    { metodo: "GET", padrao: /rest[/]v1[/]caixas[?]barbearia_id=eq[.][^&]+&fechado_em=not[.]is[.]null/, resposta: { corpo: o.historico || [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]caixas[?]/, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]pedidos[?]/, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]produto_movimentos[?]/, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]caixa_movimentos[?]/, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]comissao_pagamentos[?]/, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]profissionais[?]barbearia_id=eq[.][^&]+&select=id,nome,ativo/, resposta: { corpo: [] } },
    { metodo: "PATCH", padrao: /rest[/]v1[/]caixas[?]/, resposta: (u, op, corpo) => ({ corpo: o.patchVazio ? [] : [{ id: CAIXA, ...corpo }] }) },
    ...A.rotasDeConta(),
  ];
}
const post = (corpo, token = "token-dono") => A.chamar(equipe, { metodo: "POST", query: { area: "caixa" }, token, corpo });
const get = (dia) => A.chamar(equipe, { metodo: "GET", query: { area: "caixa", dia }, token: "token-dono" });
const patches = (ch) => ch.filter((c) => c.metodo === "PATCH" && /caixas[?]/.test(c.url));

test("reabrir: o dono reabre o caixa de um dia que já passou; a contagem desfeita fica guardada", async () => {
  const dia = somaDias(A.hoje(), -10);
  const ch = A.instalarFetch(rotas({ caixa: fechado(dia) }));
  const r = await post({ acao: "reabrir", dia });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.equal(r.body.dia, dia);
  const [p] = patches(ch);
  assert.match(p.url, /caixas[?]id=eq[.]c0c0[^&]*&barbearia_id=eq[.][^&]+&fechado_em=not[.]is[.]null/, "só reabre o que ainda está fechado, da barbearia");
  assert.deepEqual([p.corpo.fechado_em, p.corpo.contado, p.corpo.esperado, p.corpo.fica_troco], [null, null, null, null]);
  const a = p.corpo.resumo.anterior;
  assert.deepEqual([a.fechado_em, a.contado, a.esperado, a.fica_troco], [dia + "T23:00:00Z", 180, 170, 100]);
  assert.ok(a.reaberto_em, "quando foi reaberto");
});

test("reabrir: barbeiro recebe 403; mais de 60 dias atrás, dia futuro e caixa que não estava fechado são recusados", async () => {
  const hoje = A.hoje();
  let ch = A.instalarFetch(rotas({ caixa: fechado(hoje) }));
  let r = await post({ acao: "reabrir" }, "token-bruno");
  assert.equal(r.statusCode, 403, "o caixa é só do dono");
  r = await post({ acao: "reabrir", dia: somaDias(hoje, -61) });
  assert.equal(r.statusCode, 400, JSON.stringify(r.body));
  assert.equal(r.body.message, "Dá para reabrir o caixa de hoje ou de até 60 dias atrás.");
  assert.equal((await post({ acao: "reabrir", dia: somaDias(hoje, 1) })).statusCode, 400, "dia que ainda não chegou");
  assert.equal(patches(ch).length, 0, "nada reaberto até aqui");

  A.instalarFetch(rotas({ caixa: fechado(somaDias(hoje, -60)) }));
  assert.equal((await post({ acao: "reabrir", dia: somaDias(hoje, -60) })).statusCode, 200, "60 dias atrás ainda pode");

  ch = A.instalarFetch(rotas({ caixa: { ...fechado(hoje), fechado_em: null, contado: null, esperado: null, fica_troco: null, resumo: null } }));
  r = await post({ acao: "reabrir" });
  assert.equal(r.statusCode, 409);
  assert.equal(r.body.message, "Não há caixa fechado neste dia.");
  A.instalarFetch(rotas({}));
  assert.equal((await post({ acao: "reabrir" })).statusCode, 409, "dia sem caixa");
  assert.equal(patches(ch).length, 0);

  ch = A.instalarFetch(rotas({ caixa: fechado(hoje), patchVazio: true }));
  assert.equal((await post({ acao: "reabrir" })).statusCode, 409, "dois toques ao mesmo tempo: o segundo não reabre de novo");
});

test("fechar de novo: sem troco informado fica o do fechamento desfeito, e a contagem desfeita continua na foto do dia", async () => {
  const dia = somaDias(A.hoje(), -3);
  const anterior = { fechado_em: dia + "T23:00:00Z", contado: 180, esperado: 170, fica_troco: 100, reaberto_em: "2026-12-04T10:00:00Z" };
  const ch = A.instalarFetch(rotas({ caixa: { ...fechado(dia), fechado_em: null, contado: null, esperado: null, fica_troco: null, resumo: { anterior } } }));
  const r = await post({ acao: "fechar", dia, contado: "200,00", observacao: "" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.equal(r.body.ficaTroco, 100, "o dia seguinte pode já ter aberto com esse troco");
  const [p] = patches(ch);
  assert.match(p.url, /fechado_em=is[.]null/);
  assert.deepEqual(p.corpo.resumo.anterior, anterior);
  assert.equal(p.corpo.contado, 200);
});

test("tela do caixa: pode reabrir até 60 dias; o troco sugerido vem do caixa reaberto mais recente; o aviso diz que foi reaberto", async () => {
  const hoje = A.hoje(), ontem = somaDias(hoje, -1), anteontem = somaDias(hoje, -2);
  A.instalarFetch(rotas({ caixa: fechado(somaDias(hoje, -5)) }));
  let r = await get(somaDias(hoje, -5));
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.podeReabrir, r.body.diasParaReabrir], [true, 60]);
  A.instalarFetch(rotas({ caixa: fechado(somaDias(hoje, -61)) }));
  assert.equal((await get(somaDias(hoje, -61))).body.podeReabrir, false, "mais de 60 dias: a tela explica em vez do botão");

  // Ontem foi reaberto (no fechamento desfeito ficaram 100 de troco) e anteontem fechou deixando 80: hoje abre sugerindo 100
  const historico = [{ dia: anteontem, contado: "90", esperado: "90", fica_troco: "80", resumo: null }];
  A.instalarFetch(rotas({ esquecido: [{ dia: ontem, resumo: { anterior: { contado: 180, esperado: 170, fica_troco: 100 } } }], historico }));
  r = await get(hoje);
  assert.deepEqual([r.body.caixa, r.body.podeReabrir, r.body.abertoAntes, r.body.abertoAntesReaberto, r.body.trocoSugerido], [null, false, ontem, true, 100]);
  // Caixa esquecido aberto (nunca fechado): o aviso de sempre e o troco do último fechamento
  A.instalarFetch(rotas({ esquecido: [{ dia: ontem, resumo: null }], historico }));
  r = await get(hoje);
  assert.deepEqual([r.body.abertoAntes, r.body.abertoAntesReaberto, r.body.trocoSugerido], [ontem, false, 80]);
});

test("tela: Reabrir o caixa em todo caixa fechado do dono, com a confirmação curta; mais de 60 dias explica; o barbeiro não tem a aba", () => {
  const aba = ler("painel-caixa.js");
  // O caixa fechado é sempre desenhado pelo mesmo cartão (hoje, Dia a dia, últimos fechamentos ou aviso), e o botão está nele
  assert.match(aba, /else if \(c\.fechado_em\) desenharFechado\(j, c, ehHoje\);/);
  assert.match(aba, /h\("button", \{ type: "button", class: "botao" \}, "Reabrir o caixa"\)/);
  assert.match(aba, /ehHoje \? "Reabrir o caixa\?" : "Reabrir o caixa de " \+ P\.dataBr\(j\.dia\) \+ "\?"/);
  assert.ok(aba.includes('"O fechamento é desfeito e o caixa volta a ficar aberto. Dá para ajustar os atendimentos, as vendas e as retiradas"'));
  assert.ok(aba.includes('". Depois, feche de novo com uma nova contagem."'));
  assert.ok(aba.includes('"Caixa reaberto. Ajuste o que precisar e feche de novo."'));
  assert.match(aba, /if \(j\.podeReabrir === false\)/, "mais de 60 dias: sem botão");
  assert.ok(aba.includes('" dias atrás: não dá mais para reabrir."'));
  // Reaberto: o cartão do caixa aberto avisa, o aviso do alto fala de reaberto e o fechamento mostra a contagem anterior
  assert.ok(aba.includes('antes ? "Reaberto" : abertoDepois ? "Aberto em " + P.dataBr(abertoDepois) : "Desde "'));
  assert.ok(aba.includes('"Caixa reaberto: ajuste o que precisar e feche de novo com uma nova contagem. "'));
  assert.ok(aba.includes('" foi reaberto. Ajuste o que precisar e feche de novo."'));
  assert.ok(aba.includes('"Este caixa foi reaberto e fechado de novo. "'));
  assert.ok(aba.includes('"Na contagem anterior foram contados "'));
  assert.match(aba, /valorBr\(ficaPadrao\)/, "fechar de novo sugere o troco do fechamento desfeito");
  // Só o dono: a aba Caixa existe só no painel do dono (e o servidor recusa o barbeiro)
  assert.ok(ler("painel-dono.html").includes('<script src="/painel-caixa.js"></script>'));
  for (const f of ["painel-barbeiro.html", "painel.html"]) assert.ok(!ler(f).includes("painel-caixa.js"), f + " não tem a aba Caixa");
});

// Abrir o caixa de um dia que já passou e não teve caixa (pedido do Tiago, 04/12): "preciso que pro dia em que não houve caixa
// seja possível abrir caixa". Só o dono, até 60 dias atrás; depois funciona como qualquer caixa.
test("abrir o caixa de um dia que passou sem caixa: só o dono, até 60 dias atrás; dia com caixa, futuro ou antigo demais é recusado", async () => {
  const hoje = A.hoje(), dia = somaDias(hoje, -7);
  const criados = (ch) => ch.filter((c) => c.metodo === "POST" && /caixas$/.test(c.url));
  let ch = A.instalarFetch(rotas());
  let r = await post({ acao: "abrir", dia, troco: "80,00" });
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  assert.equal(r.body.dia, dia);
  assert.deepEqual([criados(ch)[0].corpo.dia, criados(ch)[0].corpo.troco], [dia, 80]);
  ch = A.instalarFetch(rotas());
  assert.equal((await post({ acao: "abrir", dia, troco: "80" }, "token-bruno")).statusCode, 403, "barbeiro não abre");
  r = await post({ acao: "abrir", dia: somaDias(hoje, -61), troco: "80" });
  assert.equal(r.statusCode, 400);
  assert.equal(r.body.message, "Dá para abrir o caixa de hoje ou de até 60 dias atrás.");
  assert.equal((await post({ acao: "abrir", dia: somaDias(hoje, 1), troco: "80" })).statusCode, 400, "dia que ainda não chegou");
  assert.equal(criados(ch).length, 0, "nada aberto");
  A.instalarFetch(rotas({ criar: { status: 409, corpo: { message: "duplicate key value violates unique constraint" } } }));
  r = await post({ acao: "abrir", dia, troco: "80" });
  assert.equal(r.statusCode, 409);
  assert.equal(r.body.message, `O caixa de ${dia.slice(8)}/${dia.slice(5, 7)} já foi aberto.`);
});

test("tela do caixa: dia que passou sem caixa pode abrir (até 60 dias) com o troco do fechamento anterior a ele; aberto depois avisa diferente", async () => {
  const hoje = A.hoje(), dia = somaDias(hoje, -40);
  A.instalarFetch(rotas({ fechamentoAntes: [{ dia: somaDias(hoje, -41), fica_troco: "70.00" }] }));
  let r = await get(dia);
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.caixa, r.body.podeAbrir, r.body.trocoSugerido], [null, true, 70], "o fechamento de antes vem mesmo fora da lista");
  A.instalarFetch(rotas());
  assert.equal((await get(somaDias(hoje, -61))).body.podeAbrir, false, "mais de 60 dias");
  A.instalarFetch(rotas({ caixa: fechado(somaDias(hoje, -5)) }));
  assert.equal((await get(somaDias(hoje, -5))).body.podeAbrir, false, "dia que já tem caixa");
  // O caixa de 3 dias atrás foi aberto hoje: o aviso do alto fala de outro jeito
  A.instalarFetch(rotas({ esquecido: [{ dia: somaDias(hoje, -3), resumo: null, aberto_em: new Date().toISOString() }] }));
  r = await get(hoje);
  assert.deepEqual([r.body.abertoAntes, r.body.abertoAntesDepois, r.body.abertoAntesReaberto, r.body.podeAbrir], [somaDias(hoje, -3), true, false, true]);
});

test("tela: dia que passou sem caixa tem Abrir o caixa deste dia; mais antigo explica; aberto depois mostra o dia em que abriu", () => {
  const aba = ler("painel-caixa.js");
  assert.match(aba, /var passado = !ehHoje && j\.podeAbrir === true;/);
  assert.ok(aba.includes('passado ? "Abrir o caixa deste dia" : "Abrir o caixa"'));
  assert.ok(aba.includes('"Não houve caixa neste dia. Abra para registrar como os clientes pagaram, as vendas e as retiradas desse dia. Depois, feche com a contagem."'));
  assert.ok(aba.includes('" Só dá para abrir o caixa de um dia de até "'));
  assert.ok(aba.includes('"No fechamento anterior a esse dia ficaram "'));
  assert.ok(aba.includes('" aberto. Registre o que faltou e feche com a contagem."'));
  assert.ok(aba.includes('" está aberto. Registre o que faltou e feche com a contagem."'));
});
