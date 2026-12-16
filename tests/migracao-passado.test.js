// Coleta de novo do Booksy (pedido do Tiago, 15/12): a atualização da agenda atrasou e os dias que já passaram precisam entrar
// já como confirmados e Realizados. A rotina antiga só lia de hoje em diante (o passado ia só para o histórico, fora da agenda).
// Aqui: o servidor (importar, importarHistorico, criar) e o coletor (as semanas que ele pede ao Booksy), cada um com seu banco falso.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const A = require("./ajuda");
const migracao = require("../lib/migracao");
const { somaDias } = require("../lib/horarios");

const { UUIDS } = A;
const BARB = UUIDS.barbearia;
const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const dias = (n) => somaDias(A.hoje(), n);

const SERVICOS = [
  { nome: "Corte", preco: "40.00", comissao_pct: null, combo: null, comissao_base: null },
  { nome: "Manutenção de Prótese Capilar", preco: "130.00", comissao_pct: "20.00", combo: null, comissao_base: null },
];

// Filtros do endereço, o bastante para o banco falso devolver só o que o servidor pediu
function filtrar(pedidos, url) {
  const q = new URL(url).searchParams;
  return pedidos.filter((p) => {
    for (const f of q.getAll("dia")) {
      const i = f.indexOf(".");
      const op = f.slice(0, i), v = f.slice(i + 1);
      if (op === "eq" && p.dia !== v) return false;
      if (op === "gte" && p.dia < v) return false;
      if (op === "lt" && !(p.dia < v)) return false;
      if (op === "lte" && !(p.dia <= v)) return false;
    }
    if (q.get("externo") === "like.booksy:*" && !String(p.externo || "").startsWith("booksy:")) return false;
    const st = /^in\.\((.*)\)$/.exec(q.get("status") || "");
    if (st && !st[1].split(",").includes(p.status)) return false;
    if (q.get("simulado") === "eq.false" && p.simulado) return false;
    const og = /^eq\.(.*)$/.exec(q.get("origem") || "");
    if (og && p.origem !== og[1]) return false;
    return true;
  });
}

// Banco falso da coleta: os agendamentos ficam numa lista que o POST enche e o PATCH muda, como no banco de verdade
let contador = 0;
function bancoDaColeta({ pedidos = [], caixas = [], clientes = [], extras = [] } = {}) {
  return A.instalarFetch([
    ...extras,
    { padrao: /\/rest\/v1\/barbearias\?id=eq\./, resposta: { corpo: [{ id: BARB, slug: "dom-manolo", whatsapp: null }] } },
    { metodo: "GET", padrao: /\/rest\/v1\/profissionais\?barbearia_id=eq\./, resposta: { corpo: [{ id: UUIDS.bruno, nome: "Bruno", externo: null }] } },
    { metodo: "PATCH", padrao: /\/rest\/v1\/profissionais\?id=eq\./, resposta: { status: 204 } },
    { metodo: "GET", padrao: /\/rest\/v1\/profissionais\?id=in\./, resposta: { corpo: [{ id: UUIDS.bruno, comissao_pct: "40.00" }] } },
    // A lista de preços: a coleta lê todos de uma vez; o Realizado lê um por nome
    { metodo: "GET", padrao: /\/rest\/v1\/servicos_precos\?barbearia_id=eq\.[^&]+&nome=eq\./, resposta: (url) => ({ corpo: SERVICOS.filter((s) => s.nome === decodeURIComponent(/nome=eq\.([^&]*)/.exec(url)[1])) }) },
    { metodo: "GET", padrao: /\/rest\/v1\/servicos_precos\?barbearia_id=eq\./, resposta: { corpo: [] } },
    { metodo: "POST", padrao: /\/rest\/v1\/servicos_precos/, resposta: { status: 201 } },
    { metodo: "GET", padrao: /\/rest\/v1\/produtos\?barbearia_id=eq\./, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /\/rest\/v1\/clientes\?barbearia_id=eq\./, resposta: () => ({ corpo: clientes }) },
    { metodo: "PATCH", padrao: /\/rest\/v1\/clientes\?id=eq\./, resposta: { status: 204 } },
    { metodo: "GET", padrao: /\/rest\/v1\/bloqueios\?profissional_id=in\./, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /\/rest\/v1\/caixas\?barbearia_id=eq\./, resposta: () => ({ corpo: caixas }) },
    { metodo: "GET", padrao: /\/rest\/v1\/pedidos\?/, resposta: (url) => ({ corpo: filtrar(pedidos, url) }) },
    { metodo: "POST", padrao: /\/rest\/v1\/pedidos/, resposta: (u, o, corpo) => { for (const x of [].concat(corpo)) pedidos.push({ ...x, id: "ped-" + (++contador) }); return { status: 201 }; } },
    {
      metodo: "PATCH",
      padrao: /\/rest\/v1\/pedidos\?id=in\./,
      resposta: (url, o, corpo) => {
        const ids = /id=in\.\(([^)]*)\)/.exec(url)[1].split(",");
        const guarda = /status=in\.\(([^)]*)\)/.exec(url);
        const feitos = [];
        for (const p of pedidos) {
          if (ids.includes(p.id) && (!guarda || guarda[1].split(",").includes(p.status))) { Object.assign(p, corpo); feitos.push({ ...p }); }
        }
        return { corpo: feitos };
      },
    },
  ]);
}
const patchesDePedidos = (chamadas) => chamadas.filter((c) => c.metodo === "PATCH" && /rest\/v1\/pedidos\?id=in\./.test(c.url));
const idsDoPatch = (c) => /id=in\.\(([^)]*)\)/.exec(c.url)[1].split(",");
const idsMudados = (chamadas) => patchesDePedidos(chamadas).flatMap(idsDoPatch);
const postsDePedidos = (chamadas) => chamadas.filter((c) => c.metodo === "POST" && /rest\/v1\/pedidos/.test(c.url)).flatMap((c) => [].concat(c.corpo));

// O que o coletor leu no Booksy: equipe, serviços e os agendamentos que o teste põe
const dados = (extra) => ({
  equipe: [{ id: 11, nome: "Bruno", visivel: true }],
  servicos: [{ id: 51, nome: "Corte", duracao: 40, preco: "40.00" }, { id: 52, nome: "Manutenção de Prótese Capilar", duracao: 90, preco: "130.00" }],
  agendamentos: [],
  ...extra,
});
const ag = (id, dia, status, hora = "10:00", extra) => ({ id, inicio: dia + "T" + hora, fim: dia + "T" + String(Number(hora.slice(0, 2)) + 1).padStart(2, "0") + hora.slice(2), status, servicoId: 51, equipeId: 11, ...extra });
const statusDe = (pedidos, id) => { const p = pedidos.find((x) => x.externo === "booksy:" + id); return p ? p.status : null; };

test("coleta de novo: o atendido nos dias que passaram entra confirmado e já conta como Realizado; não compareceu entra como Não realizado", async () => {
  const doSite = { id: "ped-site", barbearia_id: BARB, dia: dias(-1), horario: "09:00:00", status: "confirmado", servico: "Corte", valor: "40.00", profissional_id: UUIDS.bruno, clube_assinante_id: null, cliente_id: null, simulado: false, origem: "site", externo: null };
  const pedidos = [doSite];
  const chamadas = bancoDaColeta({ pedidos });
  const r = await migracao.importar(BARB, dados({
    agendaDesde: dias(-5),
    agendamentos: [
      ag(801, dias(-3), "F"), // atendido
      ag(802, dias(-1), "A", "15:00"), // aceito e nunca marcado como atendido: o marcado conta como Realizado
      ag(803, dias(-1), "N", "16:00"), // não compareceu
      ag(804, dias(-1), "W", "17:00"), // esperando confirmação num dia que passou: não entra
      ag(805, dias(-1), "C", "18:00"), // cancelado
      ag(806, dias(-9), "F"), // antes do que a coleta anterior já tinha: fica de fora
      ag(807, dias(1), "A"), // amanhã: confirmado, como sempre
    ],
  }));
  assert.deepEqual(r.agendamentos, { novos: 4, jaEstavam: 0, ligados: 0, semBarbeiro: 0, ignorados: 3, passados: 3 });
  assert.deepEqual(r.realizados, { realizados: 2, semPreco: 0, falharam: 0, restantes: 0, comCaixa: 0 });
  assert.equal(r.erros, undefined);
  assert.equal(r.parcial, undefined);
  assert.deepEqual(["801", "802", "803", "804", "805", "806", "807"].map((e) => statusDe(pedidos, e)), ["realizado", "realizado", "nao_realizado", null, null, null, "confirmado"]);

  // Entram como confirmados (a regra do caixa, depois, é que conta) e o não compareceu já vem com o motivo
  const posts = postsDePedidos(chamadas);
  const p801 = posts.find((p) => p.externo === "booksy:801");
  assert.deepEqual([p801.status, p801.motivo, p801.dia, p801.horario, p801.valor, p801.origem, p801.simulado, p801.servico, p801.profissional_id], ["confirmado", null, dias(-3), "10:00", 40, "booksy", false, "Corte", UUIDS.bruno]);
  const p803 = posts.find((p) => p.externo === "booksy:803");
  assert.deepEqual([p803.status, p803.motivo], ["nao_realizado", "cliente_nao_apareceu"]);
  assert.deepEqual([posts.find((p) => p.externo === "booksy:807").status, posts.find((p) => p.externo === "booksy:807").motivo], ["confirmado", null]);

  // O Realizado é o de sempre (valor que já veio, % do barbeiro, sem forma de pagamento) e só mexe no que é do Booksy
  const patches = patchesDePedidos(chamadas);
  assert.equal(patches.length, 1, "mesmo serviço e barbeiro: uma chamada só");
  assert.deepEqual(patches[0].corpo, { status: "realizado", motivo: null, comissao_pct: 40 });
  assert.ok(patches[0].url.includes("barbearia_id=eq." + BARB) && patches[0].url.includes("status=in.(confirmado,avulso)"), patches[0].url);
  const doBooksy = (e) => pedidos.find((p) => p.externo === "booksy:" + e).id;
  assert.deepEqual(idsDoPatch(patches[0]).sort(), [doBooksy(801), doBooksy(802)].sort());
  assert.equal(doSite.status, "confirmado", "o marcado que não veio do Booksy fica para a regra de sempre");
  const busca = chamadas.find((c) => c.metodo === "GET" && c.url.includes("status=in.(confirmado,avulso)"));
  assert.ok(busca.url.includes("origem=eq.booksy") && busca.url.includes("dia=lt." + A.hoje()), busca.url);
});

test("coleta de novo: dia com caixa (aberto ou fechado) fica confirmado para a equipe, e a coleta diz quantos são", async () => {
  const pedidos = [];
  const chamadas = bancoDaColeta({ pedidos, caixas: [{ dia: dias(-1) }] });
  const r = await migracao.importar(BARB, dados({ agendaDesde: dias(-5), agendamentos: [ag(811, dias(-3), "F"), ag(812, dias(-1), "A", "15:00"), ag(813, dias(-1), "F", "16:00")] }));
  assert.deepEqual(r.agendamentos, { novos: 3, jaEstavam: 0, ligados: 0, semBarbeiro: 0, ignorados: 0, passados: 3 });
  assert.deepEqual(r.realizados, { realizados: 1, semPreco: 0, falharam: 0, restantes: 0, comCaixa: 2 });
  assert.deepEqual(["811", "812", "813"].map((e) => statusDe(pedidos, e)), ["realizado", "confirmado", "confirmado"], "o fechamento do dia guarda a foto do caixa: nada muda sozinho");
  assert.deepEqual(idsMudados(chamadas), [pedidos.find((p) => p.externo === "booksy:811").id]);
});

test("coleta de novo: o horário que entrou como futuro e já passou também conta, sem duplicar; o que sobrar fica para o agendador das 09:00", async () => {
  // Entrou numa coleta de 09/12 como horário futuro e ficou confirmado; agora o dia passou
  const antigo = { id: "ped-antigo", barbearia_id: BARB, dia: dias(-2), horario: "10:00:00", status: "confirmado", servico: "Corte", valor: "40.00", profissional_id: UUIDS.bruno, clube_assinante_id: null, cliente_id: null, simulado: false, origem: "booksy", externo: "booksy:821" };
  const pedidos = [antigo];
  const chamadas = bancoDaColeta({ pedidos });
  const r = await migracao.importar(BARB, dados({ agendaDesde: dias(-5), agendamentos: [ag(821, dias(-2), "F")] }));
  assert.deepEqual(r.agendamentos, { novos: 0, jaEstavam: 1, ligados: 0, semBarbeiro: 0, ignorados: 0 });
  assert.equal(postsDePedidos(chamadas).length, 0, "nada duplica");
  assert.equal(antigo.status, "realizado");
  assert.deepEqual(r.realizados, { realizados: 1, semPreco: 0, falharam: 0, restantes: 0, comCaixa: 0 });

  // Sem tempo: nada fica pela metade, o resumo avisa que é parcial e o que sobrou o agendador das 09:00 conta
  const outro = { ...antigo, id: "ped-outro", externo: "booksy:822", status: "confirmado" };
  const lista = [outro];
  const c2 = bancoDaColeta({ pedidos: lista });
  const r2 = await migracao.importar(BARB, dados({ agendaDesde: dias(-5), agendamentos: [ag(822, dias(-2), "F")] }), { prazo: Date.now() - 1 });
  assert.equal(r2.parcial, true);
  assert.equal(r2.realizados, undefined);
  assert.equal(outro.status, "confirmado");
  assert.equal(patchesDePedidos(c2).length, 0);
});

test("coleta de novo: sem agendaDesde (primeira coleta ou coletor antigo) o passado fica de fora como antes; agendaDesde ruim vale como sem", async () => {
  const montar = (extra) => dados({ ...extra, agendamentos: [ag(831, dias(-1), "F"), ag(832, dias(-2), "A"), ag(833, dias(-1), "N", "11:00"), ag(834, dias(1), "A"), ag(835, A.hoje(), "A", "18:00")] });
  for (const agendaDesde of [undefined, "", "ontem", "2026-13-45", 20260101, dias(3), A.hoje()]) {
    const pedidos = [];
    const chamadas = bancoDaColeta({ pedidos });
    const r = await migracao.importar(BARB, montar({ agendaDesde }));
    assert.deepEqual(r.agendamentos, { novos: 2, jaEstavam: 0, ligados: 0, semBarbeiro: 0, ignorados: 3 }, String(agendaDesde));
    assert.equal(r.realizados, undefined, "sem dia que passou, o Realizado nem roda: " + agendaDesde);
    assert.deepEqual(pedidos.map((p) => p.externo).sort(), ["booksy:834", "booksy:835"], "só hoje e os próximos dias");
    assert.equal(chamadas.some((c) => c.metodo === "PATCH" && c.url.includes("/pedidos")), false);
  }
});

test("coleta de novo: hoje e os próximos dias seguem como antes, mas o atendido e o não compareceu de hoje agora também entram", async () => {
  const pedidos = [];
  bancoDaColeta({ pedidos });
  const hoje = A.hoje();
  const r = await migracao.importar(BARB, dados({ agendamentos: [ag(841, hoje, "F", "09:00"), ag(842, hoje, "N", "10:00"), ag(843, hoje, "A", "20:00"), ag(844, hoje, "W", "21:00"), ag(845, dias(2), "P"), ag(846, dias(2), "C", "11:00")] }));
  assert.deepEqual(r.agendamentos, { novos: 5, jaEstavam: 0, ligados: 0, semBarbeiro: 0, ignorados: 1 });
  assert.deepEqual(["841", "842", "843", "844", "845"].map((e) => statusDe(pedidos, e)), ["confirmado", "nao_realizado", "confirmado", "pendente", "pendente"]);
  assert.equal(pedidos.find((p) => p.externo === "booksy:842").motivo, "cliente_nao_apareceu");
  assert.equal(r.realizados, undefined, "hoje o Realizado vem ao fechar o caixa, na hora marcada");
});

test("coleta de novo: não volta mais de 60 dias (o limite do caixa), em qualquer agendaDesde", async () => {
  const pedidos = [];
  const chamadas = bancoDaColeta({ pedidos });
  const r = await migracao.importar(BARB, dados({ agendaDesde: dias(-200), agendamentos: [ag(851, dias(-61), "F"), ag(852, dias(-60), "F"), ag(853, dias(-59), "F")] }));
  assert.deepEqual(r.agendamentos, { novos: 2, jaEstavam: 0, ligados: 0, semBarbeiro: 0, ignorados: 1, passados: 2 });
  assert.deepEqual(["851", "852", "853"].map((e) => statusDe(pedidos, e)), [null, "realizado", "realizado"]);
  assert.equal(idsMudados(chamadas).length, 2);
});

test("coleta de novo: prótese capilar que entra como Realizado vira manutenção na ficha do cliente, como marcar Realizado um por um", async () => {
  const FICHA = "f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1";
  const pedidos = [];
  const chamadas = bancoDaColeta({
    pedidos,
    // O cliente já veio de uma coleta anterior (mesmo código do Booksy): o agendamento fica ligado a ele
    clientes: [{ id: "c-ana", externo: "booksy:1", nome: "Ana Lima", telefone: "81999990000", cpf: null, nascimento: null, observacao: "", ultima_visita_externa: null }],
    extras: [
      // O que a ficha de prótese lê e grava (lib/protese.js)
      { metodo: "GET", padrao: /\/rest\/v1\/clientes\?id=eq\./, resposta: { corpo: [{ telefone: "81999990000" }] } },
      { metodo: "GET", padrao: /\/rest\/v1\/protese_clientes\?/, resposta: { corpo: [{ id: FICHA, profissional_id: UUIDS.bruno, ultima_manutencao: dias(-30), aplicada_em: dias(-90) }] } },
      { metodo: "POST", padrao: /\/rest\/v1\/protese_manutencoes/, resposta: { status: 201 } },
      { metodo: "PATCH", padrao: /\/rest\/v1\/protese_clientes\?id=eq\./, resposta: { status: 204 } },
    ],
  });
  const r = await migracao.importar(BARB, dados({
    agendaDesde: dias(-5),
    clientes: [{ id: 1, nome: "Ana Lima", telefone: "81999990000" }],
    agendamentos: [ag(861, dias(-2), "A", "10:00", { servicoId: 52, clienteId: 1 }), ag(862, dias(-2), "F", "12:00", { clienteId: 1 })],
  }));
  assert.deepEqual(r.realizados, { realizados: 2, semPreco: 0, falharam: 0, restantes: 0, comCaixa: 0 });
  assert.deepEqual([statusDe(pedidos, 861), statusDe(pedidos, 862)], ["realizado", "realizado"]);
  const p861 = pedidos.find((p) => p.externo === "booksy:861");
  assert.equal(p861.cliente_id, "c-ana");
  assert.equal(patchesDePedidos(chamadas).find((c) => idsDoPatch(c).includes(p861.id)).corpo.comissao_pct, 20, "a % própria do serviço vale no lugar da do barbeiro");
  const nova = chamadas.filter((c) => c.metodo === "POST" && c.url.includes("protese_manutencoes"));
  assert.equal(nova.length, 1, "só o de prótese lança manutenção");
  assert.deepEqual([nova[0].corpo.pedido_id, nova[0].corpo.protese_cliente_id, nova[0].corpo.dia, nova[0].corpo.tipo], [p861.id, FICHA, dias(-2), "manutencao"]);
  const ficha = chamadas.find((c) => c.metodo === "PATCH" && c.url.includes("protese_clientes"));
  assert.equal(ficha.corpo.ultima_manutencao, dias(-2), "a próxima manutenção conta daqui");
});

// ---------- criar(): desde quando o coletor lê a agenda ----------
function bancoDoCodigo(migracoes, { falha = false } = {}) {
  return A.instalarFetch([
    { padrao: /\/rest\/v1\/barbearias\?id=eq\./, resposta: { corpo: [{ id: BARB, nome: "Dom Manolo", slug: "dom-manolo", demonstracao: null }] } },
    { metodo: "POST", padrao: /\/rest\/v1\/migracoes/, resposta: { status: 201 } },
    { metodo: "GET", padrao: /\/rest\/v1\/migracoes\?/, resposta: () => (falha ? { status: 500, corpo: { message: "fora do ar" } } : { corpo: migracoes }) },
    { padrao: /\/rest\/v1\/atendimentos_externos\?/, resposta: { corpo: [] } },
  ]);
}
const faz = (n) => new Date(Date.now() - n * 864e5).toISOString();
const completa = { agendamentos: { novos: 3 }, historico: { novos: 10 } };

test("coletor: o código diz desde que dia ler a agenda (a última coleta completa, com um dia de folga), sem passar de 60 dias", async () => {
  // Da mais recente para a mais antiga (o banco devolve ordenado). A de 2 dias atrás ficou pela metade e a de 4 é a que vale.
  const chamadas = bancoDoCodigo([
    { usado_em: faz(1), resumo: { historico: { novos: 5 } } }, // só histórico: não é a coleta da agenda
    { usado_em: faz(2), resumo: { agendamentos: { novos: 1 }, parcial: true } },
    { usado_em: faz(4), resumo: completa },
    { usado_em: faz(30), resumo: completa },
  ]);
  let r = await migracao.criar({ barbeariaId: BARB, userId: UUIDS.adminUser });
  assert.equal(r.agendaDesde, dias(-5), "última coleta completa (4 dias atrás) menos 1 dia");
  const busca = chamadas.find((c) => c.metodo === "GET" && c.url.includes("/migracoes?"));
  assert.ok(busca.url.includes("barbearia_id=eq." + BARB) && busca.url.includes("origem=eq.booksy") && busca.url.includes("usado_em=not.is.null") && busca.url.includes("order=usado_em.desc"), busca.url);
  assert.ok(!busca.url.includes("token"), "nada secreto na consulta");
  assert.equal(r.historicoDesde, null, "o histórico segue a conta de antes");

  // Coleta de hoje mesmo: a folga leva a ontem
  bancoDoCodigo([{ usado_em: faz(0), resumo: completa }]);
  assert.equal((await migracao.criar({ barbeariaId: BARB })).agendaDesde, dias(-1));

  // Coleta de 100 dias atrás: vai só até 60 (o limite do caixa)
  bancoDoCodigo([{ usado_em: faz(100), resumo: completa }]);
  assert.equal((await migracao.criar({ barbeariaId: BARB })).agendaDesde, dias(-60));

  // Primeira coleta (nenhuma antes), só coleta incompleta, ou a leitura falhou: sem agendaDesde, como antes
  bancoDoCodigo([]);
  assert.equal((await migracao.criar({ barbeariaId: BARB })).agendaDesde, null);
  bancoDoCodigo([{ usado_em: faz(3), resumo: { agendamentos: { novos: 1 }, parcial: true } }, { usado_em: faz(3), resumo: null }]);
  assert.equal((await migracao.criar({ barbeariaId: BARB })).agendaDesde, null);
  bancoDoCodigo([], { falha: true });
  r = await migracao.criar({ barbeariaId: BARB });
  assert.equal(r.agendaDesde, null, "se a leitura falhar, o código sai do mesmo jeito (só sem os dias que passaram)");
  assert.match(r.token, /^[0-9a-f]{48}$/);
});

// ---------- histórico: o que já está na agenda não entra de novo ----------
test("histórico do Booksy: o atendimento que já está na agenda (dia que passou) não vai de novo para o histórico", async () => {
  const chamadas = A.instalarFetch([
    { padrao: /\/rest\/v1\/barbearias\?id=eq\./, resposta: { corpo: [{ id: BARB, whatsapp: null }] } },
    { metodo: "GET", padrao: /\/rest\/v1\/clientes\?barbearia_id=eq\./, resposta: { corpo: [{ id: "c-ana", externo: "booksy:1", telefone: null }] } },
    { metodo: "GET", padrao: /\/rest\/v1\/profissionais\?barbearia_id=eq\./, resposta: { corpo: [] } },
    // Já estão na agenda (entraram como horário futuro, ou como dia que passou numa coleta de novo)
    { metodo: "GET", padrao: /\/rest\/v1\/pedidos\?barbearia_id=eq\.[^&]+&externo=like\.booksy/, resposta: { corpo: [{ externo: "booksy:900" }, { externo: "booksy:901" }] } },
    { metodo: "POST", padrao: /\/rest\/v1\/atendimentos_externos/, resposta: (u, o, corpo) => ({ status: 201, corpo: corpo.map((x, i) => ({ id: "h" + i })) }) },
    { metodo: "POST", padrao: /\/rest\/v1\/rpc\/recalcular_ritmo_externo/, resposta: { corpo: 1 } },
  ]);
  const r = await migracao.importarHistorico(BARB, { historico: [
    { id: 900, inicio: "2026-12-08T10:00", status: "F", clienteId: 1 },
    { id: 901, inicio: "2026-12-08T11:00", status: "N", clienteId: 1 },
    { id: 902, inicio: "2026-12-08T12:00", status: "F", clienteId: 1 },
    { id: 903, inicio: "2026-11-20T12:00", status: "F", clienteId: 1 },
  ] });
  assert.deepEqual(r, { novos: 2, jaEstavam: 0, semCliente: 0, ignorados: 0, naAgenda: 2, ritmos: 1 });
  const busca = chamadas.find((c) => c.metodo === "GET" && c.url.includes("/pedidos?"));
  assert.ok(busca.url.includes("dia=gte.2026-11-20") && busca.url.includes("dia=lte.2026-12-08"), "só olha os dias da parte: " + busca.url);
  const post = chamadas.find((c) => c.metodo === "POST" && c.url.includes("atendimentos_externos"));
  assert.deepEqual(post.corpo.map((x) => x.externo).sort(), ["booksy:902", "booksy:903"]);

  // Se a leitura da agenda falhar, vale o comportamento de antes (entra tudo; nada quebra)
  const chamadas2 = A.instalarFetch([
    { padrao: /\/rest\/v1\/barbearias\?id=eq\./, resposta: { corpo: [{ id: BARB, whatsapp: null }] } },
    { metodo: "GET", padrao: /\/rest\/v1\/clientes\?barbearia_id=eq\./, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /\/rest\/v1\/profissionais\?barbearia_id=eq\./, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /\/rest\/v1\/pedidos\?/, resposta: { status: 500, corpo: { message: "fora do ar" } } },
    { metodo: "POST", padrao: /\/rest\/v1\/atendimentos_externos/, resposta: (u, o, corpo) => ({ status: 201, corpo: corpo.map((x, i) => ({ id: "h" + i })) }) },
    { metodo: "POST", padrao: /\/rest\/v1\/rpc\/recalcular_ritmo_externo/, resposta: { corpo: 0 } },
  ]);
  const r2 = await migracao.importarHistorico(BARB, { historico: [{ id: 900, inicio: "2026-12-08T10:00", status: "F", clienteId: 1 }] });
  assert.equal(r2.novos, 1);
  assert.equal(r2.naAgenda, undefined);
  assert.equal(chamadas2.filter((c) => c.metodo === "POST" && c.url.includes("atendimentos_externos")).length, 1);
});

// ---------- o coletor (navegador): as semanas que ele pede ao Booksy ----------
// A função agenda() do coletor roda aqui como está no arquivo, com o Booksy falso: vale o texto de verdade, não uma cópia.
function agendaDoColetor(agendaDesde) {
  const c = ler("coletor-booksy.js");
  const pega = (inicio, fim) => { const a = c.indexOf(inicio), b = c.indexOf(fim, a); assert.ok(a > 0 && b > a, "não achei " + inicio); return c.slice(a, b); };
  const diaLocal = pega("function diaLocal(d)", "\n").trim();
  const agenda = pega("async function agenda()", "// Manda uma parte");
  const pedidos = [];
  const montar = new Function("DIAS", "AGENDA_DESDE", "ler", "aviso", "pausa", "PAUSA", diaLocal + "\n" + agenda + "\nreturn agenda;");
  const f = montar(90, agendaDesde, async (caminho) => { pedidos.push(caminho); return { bookings: {}, reservations: {} }; }, () => {}, async () => {}, 0);
  return { rodar: f, pedidos };
}
const hojeLocal = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const maisDias = (iso, n) => somaDias(iso, n);

test("coletor: a agenda é lida em semanas seguidas, sem buraco nem repetição, de agendaDesde (ou de hoje) até 90 dias à frente", async () => {
  for (const passados of [0, 1, 6, 13, 59]) {
    const hoje = hojeLocal();
    const { rodar, pedidos } = agendaDoColetor(passados ? maisDias(hoje, -passados) : "");
    await rodar();
    const janelas = pedidos.map((p) => { const m = /start_date=(\d{4}-\d{2}-\d{2})&end_date=(\d{4}-\d{2}-\d{2})&include_unconfirmed=true/.exec(p); assert.ok(m, p); return [m[1], m[2]]; });
    assert.equal(janelas[0][0], maisDias(hoje, -passados), "começa em agendaDesde (ou hoje)");
    assert.equal(janelas[janelas.length - 1][1], maisDias(hoje, 89), "termina 90 dias à frente, como antes");
    for (let i = 0; i < janelas.length; i++) {
      const [de, ate] = janelas[i];
      assert.ok(de <= ate && ate <= maisDias(de, 6), "semana de até 7 dias: " + de + " a " + ate);
      if (i) assert.equal(de, maisDias(janelas[i - 1][1], 1), "sem buraco nem repetição entre as semanas (" + passados + " dias atrás)");
    }
    assert.ok(janelas.some(([de, ate]) => de <= hoje && hoje <= ate), "hoje está numa das semanas");
  }
});

// ---------- pelo celular: um favorito fixo que pede o código da coleta ----------
// As funções do /app rodam aqui como estão no arquivo; o favorito roda num navegador falso, colando o que o celular colaria.
function funcoesDoCelular(api = "https://www.barbeirotop.com.br") {
  const app = ler("app.html");
  const a = app.indexOf("function favoritoDoCelular(j)"), b = app.indexOf("function passosDoCelular", a);
  assert.ok(a > 0 && b > a, "não achei o favorito do celular no /app");
  const coletor = /coletor: "([^"]+)"/.exec(app)[1];
  const f = new Function("ORIGENS_MIGRACAO", "location", app.slice(a, b) + "\nreturn { favoritoDoCelular: favoritoDoCelular, codigoDoCelular: codigoDoCelular };");
  return f({ booksy: { coletor } }, { origin: api });
}
function tocarFavorito(favorito, colado) {
  const janela = {}, scripts = [], alertas = [], perguntas = [];
  const contexto = vm.createContext({ window: janela, prompt: (t) => { perguntas.push(t); return colado; }, alert: (t) => alertas.push(t), document: { createElement: () => ({}), body: { appendChild: (s) => scripts.push(s) } } });
  // O navegador desfaz a codificação do endereço (%xx) antes de rodar o "javascript:"
  vm.runInContext(decodeURIComponent(favorito.replace(/^javascript:/, "")), contexto);
  // (uma cópia comum: o objeto criado dentro do navegador falso não se compara com os daqui)
  return { migracao: janela.__BIO_MIGRACAO && { ...janela.__BIO_MIGRACAO }, scripts, alertas, perguntas };
}
const TOKEN = "ab12".repeat(12);

test("celular: o favorito é sempre o mesmo, só com letras sem acento, e pede o código da coleta ao ser tocado", () => {
  const { favoritoDoCelular, codigoDoCelular } = funcoesDoCelular();
  const fav = favoritoDoCelular({ origem: "booksy" });
  assert.match(fav, /^javascript:\(function\(\)\{/);
  assert.match(fav, /^[\x20-\x7e]+$/, "o celular mexe nos acentos do endereço de um favorito: só ASCII");
  assert.ok(!/["%#]/.test(fav), "sem aspas duplas, % nem #: o navegador desfaz a codificação do endereço");
  assert.equal(fav, favoritoDoCelular({ origem: "booksy", token: "outro", historicoDesde: "2026-01-01" }), "não leva o código da coleta: serve para sempre");
  assert.ok(fav.includes("'https://www.barbeirotop.com.br/coletor-booksy.js?t='"), "carrega o coletor sempre novo (sem versão guardada pelo celular)");
  assert.doesNotThrow(() => new vm.Script(fav.replace(/^javascript:/, "")), "o código do favorito é JavaScript válido");

  // O código que vem do botão: token|histórico desde|agenda desde (sem data na primeira coleta)
  assert.equal(codigoDoCelular({ token: TOKEN, historicoDesde: "2026-11-08", agendaDesde: "2026-12-08" }), TOKEN + "|2026-11-08|2026-12-08");
  assert.equal(codigoDoCelular({ token: TOKEN, historicoDesde: null, agendaDesde: null }), TOKEN + "||");
  assert.equal(codigoDoCelular({ token: TOKEN + "'; zz", historicoDesde: "ontem", agendaDesde: "2026-12-08'" }), TOKEN + "||", "só entra o que tem a forma certa");

  // Endereço estranho vindo do servidor não consegue fechar as aspas do favorito
  const estranho = funcoesDoCelular("https://x.com'+alert(1)+'").favoritoDoCelular({ origem: "booksy" });
  assert.equal(estranho.split("'").length, fav.split("'").length, "mesmas aspas, sem sobrar nada");
  assert.doesNotThrow(() => new vm.Script(estranho.replace(/^javascript:/, "")));
});

test("celular: colar o código certo roda o coletor; código errado, vazio ou cancelado não roda; o código não escolhe o endereço do coletor", () => {
  const { favoritoDoCelular, codigoDoCelular } = funcoesDoCelular();
  const fav = favoritoDoCelular({ origem: "booksy" });

  let r = tocarFavorito(fav, codigoDoCelular({ token: TOKEN, historicoDesde: "2026-11-08", agendaDesde: "2026-12-08" }));
  assert.deepEqual(r.migracao, { token: TOKEN, api: "https://www.barbeirotop.com.br", desde: "2026-11-08", agendaDesde: "2026-12-08" });
  assert.equal(r.scripts.length, 1);
  assert.match(r.scripts[0].src, /^https:\/\/www\.barbeirotop\.com\.br\/coletor-booksy\.js\?t=\d+$/);
  assert.equal(r.perguntas.length, 1);
  assert.match(r.perguntas[0], /^[\x20-\x7e]+$/, "a pergunta também sem acento");

  // Primeira coleta (sem datas) e código colado com espaço ou quebra de linha no fim
  r = tocarFavorito(fav, "  " + codigoDoCelular({ token: TOKEN }) + " \n");
  assert.deepEqual(r.migracao, { token: TOKEN, api: "https://www.barbeirotop.com.br", desde: "", agendaDesde: "" });
  assert.equal(r.scripts.length, 1);

  // Cancelou, ficou vazio, colou outra coisa ou o código ficou pela metade: nada roda e a pessoa é avisada
  for (const colado of [null, "", "   "]) {
    r = tocarFavorito(fav, colado);
    assert.equal(r.scripts.length, 0, String(colado));
    assert.equal(r.migracao, undefined);
  }
  for (const colado of ["olá, tudo bem?", TOKEN.slice(0, 40) + "|2026-11-08|2026-12-08", TOKEN.toUpperCase() + "||", "javascript:alert(1)"]) {
    r = tocarFavorito(fav, colado);
    assert.equal(r.scripts.length, 0, colado);
    assert.equal(r.migracao, undefined, colado);
    assert.equal(r.alertas.length, 1, "avisa que o código não vale: " + colado);
    assert.match(r.alertas[0], /^[\x20-\x7e]+$/);
  }

  // O que vem depois do código não muda de onde o coletor é carregado nem entra no que o coletor lê
  r = tocarFavorito(fav, TOKEN + "|2026-11-08|2026-12-08|https://site-do-mal.example/x.js|https://outro.example");
  assert.match(r.scripts[0].src, /^https:\/\/www\.barbeirotop\.com\.br\/coletor-booksy\.js\?t=\d+$/);
  assert.deepEqual(Object.keys(r.migracao).sort(), ["agendaDesde", "api", "desde", "token"]);
  r = tocarFavorito(fav, TOKEN + "|https://site-do-mal.example|<img src=x>");
  assert.deepEqual([r.migracao.desde, r.migracao.agendaDesde], ["", ""], "só data de verdade vale");
});

test("celular: o /app explica o passo a passo (iPhone e Android) e tem os dois botões de copiar; o coletor aceita as datas vazias", () => {
  const app = ler("app.html");
  assert.match(app, /passosDoCelular\(j, ate\),/, "a parte do celular aparece junto do código da coleta");
  assert.match(app, /Pelo celular, sem computador/);
  assert.match(app, /Copiar favorito \(1ª vez\)/);
  assert.match(app, /Copiar código desta coleta/);
  assert.match(app, /P\.copiar\(favoritoDoCelular\(j\)/);
  assert.match(app, /P\.copiar\(codigoDoCelular\(j\)/);
  assert.match(app, /Safari/);
  assert.match(app, /Chrome/);
  assert.match(app, /Versão para computador/, "se o Booksy pedir o aplicativo");
  assert.match(app, /não o aplicativo do Booksy/, "precisa do Booksy no navegador, não do aplicativo");
  // O coletor trata a data vazia como "sem data" (primeira coleta pelo celular)
  const c = ler("coletor-booksy.js");
  assert.match(c, /var DESDE = \/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\/\.test\(String\(M\.desde \|\| ""\)\) \? String\(M\.desde\) : "";/);
  assert.match(c, /var AGENDA_DESDE = \/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\/\.test\(String\(M\.agendaDesde \|\| ""\)\) \? String\(M\.agendaDesde\) : "";/);
});

test("coletor e /app: o coletor manda agendaDesde com a agenda; o favorito leva a data do servidor e o resultado mostra os dias que passaram", () => {
  const c = ler("coletor-booksy.js");
  assert.match(c, /var AGENDA_DESDE = \/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\/\.test\(String\(M\.agendaDesde \|\| ""\)\) \? String\(M\.agendaDesde\) : "";/, "só uma data AAAA-MM-DD");
  assert.match(c, /bloqueios: ag\.bloqueios, agendaDesde: AGENDA_DESDE \}\);/, "o servidor precisa saber até onde o coletor leu");
  assert.equal((c.match(/method:\s*"POST"/g) || []).length, 1, "o único POST continua sendo o envio para o barbeirotop");
  assert.doesNotMatch(c, /method:\s*"(PUT|PATCH|DELETE)"/, "nada é alterado no Booksy");
  assert.match(c, /Dias que já passaram: /);
  assert.match(c, /já estão na agenda/);

  const app = ler("app.html");
  assert.match(app, /coletor: "\/coletor-booksy\.js\?v=8"/, "versão nova do coletor (o navegador não guarda o antigo)");
  assert.match(app, /agendaDesde:'/, "o favorito leva a data");
  assert.match(app, /String\(j\.agendaDesde \|\| ""\)/, "só uma data AAAA-MM-DD entra no favorito");
  assert.match(app, /Dias que já passaram: /);
  assert.match(app, /já estão na agenda/);
  const servidor = ler("lib/migracao.js");
  assert.match(servidor, /historicoDesde, agendaDesde, barbearia:/, "o servidor devolve a data junto do código");
});
