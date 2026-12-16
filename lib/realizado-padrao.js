// Atendimento marcado conta como Realizado (pedido do Tiago, 15/12, para a Dom Manolo).
// Marcar "Realizado" um por um, na hora de fechar o caixa, dava trabalho e o caixa ficava sem fechar. Agora todo atendimento
// marcado (confirmado ou avulso) que já aconteceu conta como Realizado, e a equipe só marca a exceção ("Não realizado"), na aba
// Caixa do dia. Isso roda em três momentos:
//   - ao fechar o caixa de um dia (lib/caixa.js): o que ficou marcado e já aconteceu vira Realizado antes da conta;
//   - no botão "Contar todos como Realizado" da aba Caixa (acao "realizar-marcados"), para ver a conta antes de fechar;
//   - todo dia de manhã, pelo agendador (api/config.js), nos dias que passaram SEM caixa (nem aberto nem fechado), até 60
//     dias atrás: é o limite do caixa, depois dele ninguém mais consegue marcar as exceções. Dia com caixa aberto ou fechado
//     fica com a equipe: o fechamento guarda a foto do dia e quem está ajustando não é surpreendido.
// A forma de pagamento fica em branco ("Sem forma informada" no caixa): ninguém disse como o cliente pagou. O valor e a comissão
// são os do Realizado de sempre (parteDoRealizado, a mesma conta de marcar um por um) e a prótese vira manutenção na ficha.
// Atendimento de demonstração (simulado) e barbearia de demonstração nunca entram.
const { rest } = require("./supabase");
const { pctDaComissao, comissaoFixaDe } = require("./comissao");
const { regraDoServico } = require("./precos");
const { hojeBr, agoraMinBr, somaDias, minutos } = require("./horarios");

// O mesmo limite do caixa (abrir e reabrir um dia que passou): depois dele ninguém consegue marcar as exceções
const DIAS_DO_AJUSTE = 60;
const POR_VEZ = 40; // ids por chamada (o endereço da chamada não pode ficar enorme)
const EM_PARALELO = 6;
const CAMPOS = "id,barbearia_id,dia,horario,status,servico,valor,profissional_id,clube_assinante_id,cliente_id";

// A parte do Realizado que não depende de quem marcou: o valor (se faltar, o preço da lista) e a comissão do momento.
// pedido = o atendimento (valor, clube_assinante_id); servico = a regra da lista de preços (regraDoServico, ou null);
// barbeiro = { comissao_pct } (ou null); valorInformado = o valor que quem atende informou (undefined = não informou).
// A % gravada é a do serviço, quando o dono definiu uma; senão, a do barbeiro. Serviço com comissão sobre valor fixo grava a
// comissão em reais; a do clube já veio gravada e fica.
function parteDoRealizado(pedido, servico, barbeiro, valorInformado) {
  const corpo = {};
  if (valorInformado !== undefined) corpo.valor = valorInformado;
  if (corpo.valor === undefined && pedido.valor == null) corpo.valor = servico ? Number(servico.preco) : null;
  corpo.comissao_pct = pctDaComissao(servico, barbeiro);
  const fixa = pedido.clube_assinante_id ? null : comissaoFixaDe(servico, corpo.comissao_pct);
  if (fixa !== null) corpo.comissao_valor = fixa;
  return corpo;
}

// Já aconteceu? Dia que passou: sim. Hoje: se a hora marcada já chegou. Dia que vem: não.
function jaAconteceu(p, hoje = hojeBr(), agoraMin = agoraMinBr()) {
  return p.dia < hoje || (p.dia === hoje && minutos(p.horario) <= agoraMin);
}

// O marcado de um dia (confirmado ou avulso) que já aconteceu
async function marcadosDoDia(barbeariaId, dia, { hoje = hojeBr(), agoraMin = agoraMinBr() } = {}) {
  if (dia > hoje) return [];
  const linhas = await rest(`pedidos?barbearia_id=eq.${barbeariaId}&dia=eq.${dia}&status=in.(confirmado,avulso)&simulado=eq.false&select=${CAMPOS}&order=horario.asc&limit=1000`);
  return linhas.filter((p) => jaAconteceu(p, hoje, agoraMin));
}

// O marcado dos dias que passaram (até 60 dias atrás), separado pelo caixa: sem caixa nenhum (conta sozinho) e com caixa, aberto
// ou fechado (fica com a equipe). origem: só os que vieram de um lugar, como "booksy" (a coleta de outro aplicativo).
async function marcadosDosDiasQuePassaram(barbeariaId, { hoje = hojeBr(), origem } = {}) {
  const desde = somaDias(hoje, -DIAS_DO_AJUSTE);
  const deOrigem = origem && /^[a-z_]+$/.test(origem) ? `&origem=eq.${origem}` : "";
  const [linhas, caixas] = await Promise.all([
    rest(`pedidos?barbearia_id=eq.${barbeariaId}&status=in.(confirmado,avulso)&simulado=eq.false${deOrigem}&dia=gte.${desde}&dia=lt.${hoje}&select=${CAMPOS}&order=dia.asc,horario.asc&limit=1000`),
    rest(`caixas?barbearia_id=eq.${barbeariaId}&dia=gte.${desde}&dia=lt.${hoje}&select=dia&limit=1000`),
  ]);
  const comCaixa = new Set(caixas.map((c) => c.dia));
  return { semCaixa: linhas.filter((p) => !comCaixa.has(p.dia)), comCaixa: linhas.filter((p) => comCaixa.has(p.dia)) };
}

// O marcado dos dias que passaram sem caixa (nem aberto nem fechado), de até 60 dias atrás
async function marcadosSemCaixa(barbeariaId, opcoes = {}) {
  return (await marcadosDosDiasQuePassaram(barbeariaId, opcoes)).semCaixa;
}

// Roda fn em cada item, EM_PARALELO de cada vez
async function emLotes(itens, fn) {
  for (let i = 0; i < itens.length; i += EM_PARALELO) await Promise.all(itens.slice(i, i + EM_PARALELO).map(fn));
}

// Marca como Realizado os atendimentos dados (já filtrados: marcados e que já aconteceram). Os que têm o mesmo serviço, o mesmo
// barbeiro e a mesma situação do valor recebem a mesma conta, então vão numa chamada só. Só muda o que ainda está confirmado ou
// avulso (se alguém marcou no meio tempo, esse fica como a pessoa marcou). limiteMs: para o agendador, que tem hora para acabar:
// o que sobrar fica para o dia seguinte.
async function realizarLinhas(barbeariaId, linhas, { limiteMs } = {}) {
  const resultado = { realizados: 0, semPreco: 0, falharam: 0, restantes: 0 };
  if (!linhas.length) return resultado;
  const inicio = Date.now();
  const nomes = [...new Set(linhas.map((p) => p.servico || ""))];
  const ids = [...new Set(linhas.map((p) => p.profissional_id).filter(Boolean))];
  const [regras, barbeiros] = await Promise.all([
    // undefined = a leitura falhou: o grupo fica como está e entra na próxima vez (null = o serviço não está na lista)
    Promise.all(nomes.map((n) => regraDoServico(barbeariaId, n).catch(() => undefined))),
    ids.length ? rest(`profissionais?id=in.(${ids.join(",")})&barbearia_id=eq.${barbeariaId}&select=id,comissao_pct`) : [],
  ]);
  const barbeiroDe = new Map(barbeiros.map((b) => [b.id, b]));
  const grupos = new Map();
  for (const p of linhas) {
    const chave = JSON.stringify([p.servico || "", p.profissional_id || null, !!p.clube_assinante_id, p.valor == null]);
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(p);
  }
  const protese = [];
  await emLotes([...grupos.values()], async (grupo) => {
    if (limiteMs && Date.now() - inicio > limiteMs) { resultado.restantes += grupo.length; return; }
    const p0 = grupo[0];
    const regra = regras[nomes.indexOf(p0.servico || "")];
    if (regra === undefined) { resultado.falharam += grupo.length; return; }
    const corpo = { status: "realizado", motivo: null, ...parteDoRealizado(p0, regra, p0.profissional_id ? barbeiroDe.get(p0.profissional_id) || null : null) };
    for (let i = 0; i < grupo.length; i += POR_VEZ) {
      const lista = grupo.slice(i, i + POR_VEZ).map((p) => p.id).join(",");
      try {
        const feitos = await rest(`pedidos?id=in.(${lista})&barbearia_id=eq.${barbeariaId}&status=in.(confirmado,avulso)`, { metodo: "PATCH", prefer: "return=representation", corpo });
        resultado.realizados += feitos.length;
        resultado.semPreco += feitos.filter((p) => p.valor == null).length;
        protese.push(...feitos);
      } catch (e) {
        resultado.falharam += Math.min(POR_VEZ, grupo.length - i);
        console.error("realizado por padrão:", e.message);
      }
    }
  });
  // Prótese capilar: o atendimento realizado vira manutenção na ficha do cliente, um de cada vez (falha aqui não derruba nada)
  const { registrarDoAtendimento, ehProtese } = require("./protese");
  for (const p of protese) if (ehProtese(p.servico)) await registrarDoAtendimento(p);
  return resultado;
}

// Um dia do caixa (ao fechar ou no botão da aba Caixa): hoje só até a hora de agora; dia que passou, inteiro
async function realizarMarcados(barbeariaId, dia, opcoes = {}) {
  return realizarLinhas(barbeariaId, await marcadosDoDia(barbeariaId, dia, opcoes), opcoes);
}

// Todo dia de manhã (agendador): as barbearias de verdade, nos dias que passaram sem caixa
async function realizarDeTodas({ limiteMs = 30000, hoje = hojeBr() } = {}) {
  const inicio = Date.now();
  const lojas = await rest("barbearias?demonstracao=is.null&select=id&limit=1000");
  const total = { barbearias: lojas.length, realizados: 0, semPreco: 0, falharam: 0, restantes: 0 };
  for (const l of lojas) {
    try {
      const r = await realizarLinhas(l.id, await marcadosSemCaixa(l.id, { hoje }), { limiteMs: Math.max(1000, limiteMs - (Date.now() - inicio)) });
      for (const k of ["realizados", "semPreco", "falharam", "restantes"]) total[k] += r[k];
    } catch (e) {
      total.falharam++;
      console.error("realizado por padrão (barbearia):", e.message);
    }
  }
  if (total.realizados || total.falharam || total.restantes) console.log("realizado por padrão:", JSON.stringify(total));
  return total;
}

module.exports = { parteDoRealizado, jaAconteceu, marcadosDoDia, marcadosDosDiasQuePassaram, marcadosSemCaixa, realizarLinhas, realizarMarcados, realizarDeTodas, DIAS_DO_AJUSTE };
