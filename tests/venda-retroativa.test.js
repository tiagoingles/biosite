// Fase 47 (pedido do Tiago, 03/12): a venda de produto pode ter a data de um dia que já passou. Caso real: uma peça de prótese foi
// marcada como serviço e a venda de produto precisa entrar no dia em que aconteceu, para o caixa daquele dia fechar.
// Só o dono escolhe a data (hoje ou até 60 dias atrás); caixa daquele dia já fechado pede para reabrir antes.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const A = require("./ajuda");
const equipe = require("../api/equipe");
const { hojeBr, somaDias } = require("../lib/horarios");

const { UUIDS } = A;
const POMADA = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const PROTESE = "d4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4";
const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

// caixas: os caixas que existem, por dia ({ "2026-12-01": { fechado_em } }); nos outros dias não há caixa aberto
function rotas(caixas = {}) {
  const catalogo = {
    [POMADA]: { id: POMADA, nome: "Pomada", ativo: true, estoque: 4, estoque_minimo: 1, preco_variavel: false },
    [PROTESE]: { id: PROTESE, nome: "Prótese capilar", ativo: true, estoque: 0, estoque_minimo: 0, preco_variavel: true },
  };
  return [
    { metodo: "GET", padrao: /\/rest\/v1\/produtos\?id=eq\./, resposta: (url) => { const id = Object.keys(catalogo).find((i) => url.includes(i)); return { corpo: id && url.includes(UUIDS.barbearia) ? [catalogo[id]] : [] }; } },
    { metodo: "GET", padrao: /\/rest\/v1\/caixas\?/, resposta: (url) => { const dia = Object.keys(caixas).find((d) => url.includes(`dia=eq.${d}`)); return { corpo: dia ? [caixas[dia]] : [] }; } },
    // Como a função do banco: devolve o dia que gravou (o pedido, ou hoje)
    { padrao: /\/rest\/v1\/rpc\/produto_movimentar/, resposta: (u, op, corpo) => ({ corpo: { estoque: 3, minimo: 1, cruzou: false, dia: corpo.p.dia || hojeBr() } }) },
    ...A.rotasDeConta(),
  ];
}
const post = (corpo, token = "token-dono") => A.chamar(equipe, { metodo: "POST", query: { area: "produtos" }, token, corpo });
const gravados = (chamadas) => chamadas.filter((c) => c.url.includes("produto_movimentar")).map((c) => c.corpo.p);
const consultasDeCaixa = (chamadas) => chamadas.filter((c) => /\/rest\/v1\/caixas\?/.test(c.url));
const base = { acao: "vender", id: POMADA, quantidade: 1, forma_pagamento: "pix" };

test("venda de outro dia: o dono escolhe a data e o banco recebe o dia (produto normal e peça de preço variável)", async () => {
  const antes = somaDias(hojeBr(), -3);
  const chamadas = A.instalarFetch(rotas());
  let r = await post({ ...base, quantidade: 2, dia: antes });
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  assert.equal(r.body.dia, antes, "a resposta diz o dia que foi gravado");
  let mov = gravados(chamadas).at(-1);
  assert.deepEqual([mov.tipo, mov.quantidade, mov.dia], ["venda", 2, antes]);
  // A peça da prótese: custo e preço da venda, mais o dia
  r = await post({ acao: "vender", id: PROTESE, custo: "1450", preco: "3200", forma_pagamento: "pix", dia: antes });
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  mov = gravados(chamadas).at(-1);
  assert.deepEqual([mov.custo_unit, mov.preco_unit, mov.dia], [1450, 3200, antes]);
  assert.deepEqual([r.body.dia, r.body.lucro], [antes, 1750]);
});

test("venda sem data (ou com a data de hoje) continua igual: o banco não recebe dia e o caixa nem é consultado", async () => {
  const chamadas = A.instalarFetch(rotas());
  for (const extra of [{}, { dia: "" }, { dia: null }, { dia: hojeBr() }]) {
    const r = await post({ ...base, ...extra });
    assert.equal(r.statusCode, 201, JSON.stringify(extra) + " -> " + JSON.stringify(r.body));
    assert.equal(r.body.dia, hojeBr(), "a resposta diz que foi hoje");
  }
  assert.ok(gravados(chamadas).length === 4 && gravados(chamadas).every((m) => !("dia" in m)), "nada de dia no que é gravado");
  assert.equal(consultasDeCaixa(chamadas).length, 0, "vender hoje não consulta o caixa");
});

test("data recusada: depois de hoje, que não existe, ou mais antiga que 60 dias; 60 dias atrás ainda vale", async () => {
  const hoje = hojeBr();
  const chamadas = A.instalarFetch(rotas());
  for (const [dia, texto] of [[somaDias(hoje, 1), /depois de hoje/], ["2026-02-30", /inválida/], ["ontem", /inválida/], ["2026-1-5", /inválida/], [somaDias(hoje, -61), /60 dias/]]) {
    const r = await post({ ...base, dia });
    assert.equal(r.statusCode, 400, dia + " -> " + JSON.stringify(r.body));
    assert.match(r.body.message, texto, dia);
  }
  assert.equal(gravados(chamadas).length, 0, "nenhuma venda gravada");
  const limite = await post({ ...base, dia: somaDias(hoje, -60) });
  assert.equal(limite.statusCode, 201, JSON.stringify(limite.body));
  assert.equal(gravados(chamadas).at(-1).dia, somaDias(hoje, -60));
});

test("o barbeiro não escolhe a data: recusa e nada é gravado; sem data ele continua vendendo", async () => {
  const chamadas = A.instalarFetch(rotas());
  const barbeiro = await post({ ...base, dia: somaDias(hojeBr(), -1) }, "token-bruno");
  assert.equal(barbeiro.statusCode, 403);
  assert.match(barbeiro.body.message, /dono/);
  assert.equal(gravados(chamadas).length, 0);
  assert.equal((await post(base, "token-bruno")).statusCode, 201, "o barbeiro continua vendendo, no dia de hoje");
  assert.ok(!("dia" in gravados(chamadas).at(-1)));
});

test("caixa do dia já fechado: a venda é recusada e pede para reabrir; caixa aberto ou sem caixa deixa vender", async () => {
  const hoje = hojeBr();
  const fechado = somaDias(hoje, -2), aberto = somaDias(hoje, -4), semCaixa = somaDias(hoje, -5);
  const chamadas = A.instalarFetch(rotas({ [fechado]: { fechado_em: "2026-12-01T22:00:00Z" }, [aberto]: { fechado_em: null } }));
  let r = await post({ ...base, dia: fechado });
  assert.equal(r.statusCode, 409, JSON.stringify(r.body));
  assert.match(r.body.message, new RegExp(`caixa de ${fechado.slice(8)}/${fechado.slice(5, 7)} já foi fechado`));
  assert.match(r.body.message, /Reabra o caixa/);
  assert.equal(gravados(chamadas).length, 0, "nada gravado com o caixa fechado");
  const consulta = consultasDeCaixa(chamadas)[0].url;
  assert.ok(consulta.includes(`barbearia_id=eq.${UUIDS.barbearia}`) && consulta.includes(`dia=eq.${fechado}`), "o caixa tem de ser desta barbearia e daquele dia: " + consulta);
  for (const dia of [aberto, semCaixa]) {
    r = await post({ ...base, dia });
    assert.equal(r.statusCode, 201, dia + " -> " + JSON.stringify(r.body));
    assert.equal(gravados(chamadas).at(-1).dia, dia);
  }
});

test("banco: a fase 47 deixa a venda ter a data de um dia que passou, sem mudar o que já existe", () => {
  const sql = ler("supabase/fase47-venda-com-data.sql");
  assert.match(sql, /create or replace function public\.produto_movimentar\(p jsonb\)/);
  assert.match(sql, /nullif\(p->>'dia', ''\)::date/, "lê o dia do pedido");
  assert.match(sql, /v_tipo <> 'venda' or v_dia > v_hoje/, "só a venda tem data, e nunca de amanhã em diante");
  assert.match(sql, /coalesce\(v_dia, v_hoje\)/, "sem dia vale hoje");
  assert.equal((sql.match(/cliente_id, dia\)/g) || []).length, 2, "as duas gravações levam o dia");
  assert.match(sql, /'dia', v_dia/, "a resposta traz o dia gravado");
  assert.match(sql, /grant execute on function public\.produto_movimentar\(jsonb\) to service_role/);
  assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /\b(drop|alter table|delete from|truncate)\b/i, "só a função: nada que apague ou mude tabela");
});

test("telas: o dono tem a Data da venda em Vender produto, na prótese e no Financeiro, e Reabrir o caixa vale para um dia que passou", () => {
  const hoje = ler("painel-agenda.js");
  // Começa em hoje; a aba Caixa (fase 49) abre já com o dia do caixa aberto, dentro dos mesmos 60 dias
  assert.match(hoje, /var diaInicial = opcoes\.dia && opcoes\.dia >= maisAntiga && opcoes\.dia <= P\.hoje\(\) \? opcoes\.dia : P\.hoje\(\);/);
  assert.match(hoje, /type: "date", value: diaInicial, min: maisAntiga, max: P\.hoje\(\)/);
  assert.match(hoje, /P\.somaDias\(P\.hoje\(\), -60\)/, "a mesma regra de 60 dias do servidor");
  assert.match(hoje, /ctx\.dono \? h\("label", \{ class: "campo" \}, \["Data da venda", dataVenda\]\) : null/, "só o dono vê o campo");
  assert.match(hoje, /if \(ctx\.dono && dataVenda\.value && dataVenda\.value !== P\.hoje\(\)\) corpo\.dia = dataVenda\.value;/, "hoje não manda dia");
  assert.match(hoje, / Data da venda: " \+ P\.dataBr\(x\.dia\)/, "a mensagem diz a data que o servidor gravou");
  const protese = ler("painel-protese.js");
  assert.match(protese, /aoVender: depoisDeVender/);
  assert.match(protese, /mesVendas = x\.dia\.slice\(0, 7\)/, "depois de vender, mostra o mês da venda");
  const fin = ler("financeiro.html");
  assert.match(fin, /function campoData\(\)/);
  assert.match(fin, /var DIAS_PARA_TRAS = 60;/);
  assert.equal((fin.match(/if \(data(?:\s*&&\s*data)?\.valor\(\)\) corpo\.dia = data\.valor\(\);/g) || []).length, 2, "o produto normal e o de preço variável mandam o dia");
  assert.match(fin, /\[cli\.label, cli\.sugestoes, cli\.novoBox, data\.label\]/, "produto normal");
  assert.match(fin, /cli\.novoBox, data\.label, forma, vender\]/, "produto de preço variável");
  assert.match(fin, /function notaDoDia\(r\)/);
  assert.match(ler("lib/produtos.js"), /const DIAS_PARA_TRAS = 60;/);
  const caixa = ler("painel-caixa.js");
  assert.doesNotMatch(caixa, /if \(ehHoje\) \{\s*var re = /, "Reabrir não é só de hoje");
  assert.match(caixa, /"Reabrir o caixa de " \+ P\.dataBr\(j\.dia\)/);
  assert.match(ler("scripts/previa-equipe.js"), /let diaVenda = hoje;/, "a prévia aceita a data");
});
