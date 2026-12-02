// Pedidos de horário.
// POST: recebe um pedido feito no site. Confere o horário com a agenda publicada, grava como
// "pendente" de forma atômica (sem dois clientes no mesmo horário) e devolve o código que o
// cliente envia junto na mensagem do WhatsApp.
// Assinante do clube (clube: true, clubeWhatsapp): o WhatsApp identifica a assinatura e as regras do
// plano são conferidas no banco; o pedido vai com valor 0 e a comissão fixa do plano.
// WhatsApp do cliente (whatsapp, opcional; novidades: aceita receber promoções): o pedido fica ligado ao
// cadastro do cliente na barbearia, criado na primeira vez (lib/clientes.js).
// GET e POST ?convite=<token>: o cliente se cadastra pelo link que a barbearia mandou (lib/clientes.js).
// GET, PATCH e POST com "acao": o painel lista e decide os pedidos (ver lib/pedidos-painel.js).
// Usa a mesma função para não passar do limite de funções da Vercel no plano gratuito.
const { rest } = require("../lib/supabase");
const simulador = require("../simulador");
const { codigoNovo, texto } = require("../lib/agenda");
const painel = require("../lib/pedidos-painel");
const { avisarNovoPedido } = require("../lib/avisos");
const { disponibilidadeDoDia, escolherLivre, dadosDoDia, cabe } = require("../lib/disponibilidade");
const { precoDoServico } = require("../lib/precos");
const { dataValida, horaValida, hojeBr, somaDias, minutos, agoraMinBr } = require("../lib/horarios");
const { randomUUID } = require("crypto");
const { origemDe, falha, corpoDe, UUID, bloqueadoPorTentativas, registrarErroDeSenha } = require("../lib/seguranca");
const sinal = require("../lib/sinal");
const clube = require("../lib/clube");
const clientes = require("../lib/clientes");
const espera = require("../lib/espera");

const DIAS_A_FRENTE = 60; // até quantos dias à frente o cliente pode agendar
// Limites contra abuso (robô ou pessoa enchendo a agenda de pedidos falsos)
const LIMITE_HORA_ORIGEM = 6;
const LIMITE_DIA_ORIGEM = 15;
const LIMITE_DIA_POR_BARBEIRO = 30;

function erro(res, status, message) {
  return res.status(status).json({ message });
}

// Vários serviços (fase 37): soma dos preços; se algum não tiver preço, o atendimento fica sem preço (o dono põe depois)
async function somaDosPrecos(barbeariaId, servicos) {
  const precos = await Promise.all(servicos.map((s) => precoDoServico(barbeariaId, s.nome, s.preco)));
  return precos.some((p) => p == null) ? null : Math.round(precos.reduce((t, p) => t + p, 0) * 100) / 100;
}
const duracaoOk = (v) => (Number.isInteger(Number(v)) && Number(v) >= 5 && Number(v) <= 240 ? Number(v) : 30);

// Vários serviços com barbeiros ou horários diferentes (fase 38): o site manda o plano (barbeiro e horário de cada
// serviço). Confere todos antes de gravar; com o mesmo barbeiro, um logo depois do outro, vira um atendimento só
// (como antes). Senão, um atendimento por serviço, ligados pelo grupo. Se um deles não entrar, os outros são cancelados.
async function pedidoEmGrupo(o) {
  const { res, req, b, itens, barbearia_id, barb, equipe, automatico, cliente, observacao, dia, slug, zapCliente } = o;
  const porId = Object.fromEntries(equipe.map((p) => [p.id, p]));
  if (itens.some((x) => !porId[x.profissionalId])) return erro(res, 400, "Profissional não encontrado nesta barbearia.");
  const dados = {};
  await Promise.all([...new Set(itens.map((x) => x.profissionalId))].map(async (id) => (dados[id] = await dadosDoDia(id, dia))));
  const agoraMin = dia === hojeBr() ? agoraMinBr() : -1;
  for (let i = 0; i < itens.length; i++) {
    const x = itens[i];
    const ini = minutos(x.horario);
    const doMesmo = itens.slice(0, i).some((y) => y.profissionalId === x.profissionalId && ini < minutos(y.horario) + y.duracao && minutos(y.horario) < ini + x.duracao);
    if (doMesmo || !cabe(dados[x.profissionalId], ini, x.duracao, agoraMin)) return erro(res, 409, "Este horário não está mais livre. Escolha outro.");
  }
  const emSequencia = itens.every((x, i) => x.profissionalId === itens[0].profissionalId && (i === 0 || minutos(x.horario) === minutos(itens[i - 1].horario) + itens[i - 1].duracao));
  const linhas = emSequencia
    ? [{ servico: itens.map((x) => x.servico).join(" + "), duracao: itens.reduce((t, x) => t + x.duracao, 0), horario: itens[0].horario, profissionalId: itens[0].profissionalId, itens }]
    : itens.map((x) => ({ servico: x.servico, duracao: x.duracao, horario: x.horario, profissionalId: x.profissionalId, itens: [x] }));
  for (const l of linhas) l.valor = await somaDosPrecos(barbearia_id, l.itens.map((x) => ({ nome: x.servico, preco: x.preco })));
  const total = linhas.every((l) => l.valor != null) ? Math.round(linhas.reduce((t, l) => t + l.valor, 0) * 100) / 100 : null;
  // Sinal no Pix: um só, no primeiro atendimento, sobre o total (vale se algum dos serviços pede sinal)
  const valorSinal = Math.max(0, ...itens.map((x) => sinal.valorDoSinal(barb.sinal, { dia, servico: x.servico, preco: total })));
  const confirmaSozinho = automatico && !valorSinal;
  const origem = origemDe(req);
  const limiteBarbearia = automatico ? Math.max(60, (LIMITE_DIA_POR_BARBEIRO + 4) * equipe.length) : Math.max(40, LIMITE_DIA_POR_BARBEIRO * equipe.length);
  const feitos = [];
  for (let k = 0; k < linhas.length; k++) {
    const l = linhas[k];
    let r = null;
    let codigo = null;
    for (let tentativa = 0; tentativa < 4 && !r; tentativa++) {
      codigo = codigoNovo(tentativa < 2 ? 4 : 5);
      try {
        r = await rest("rpc/criar_pedido", {
          metodo: "POST",
          corpo: {
            p: {
              slug, barbearia_id, profissional_id: l.profissionalId, profissional: porId[l.profissionalId].nome, codigo, servico: l.servico, dia, horario: l.horario,
              cliente, observacao, duracao_min: l.duracao, valor: l.valor, status: confirmaSozinho ? "confirmado" : "pendente",
              sinal_valor: k === 0 && valorSinal ? valorSinal : null, origem, limite_hora_origem: LIMITE_HORA_ORIGEM, limite_dia_origem: LIMITE_DIA_ORIGEM, limite_dia_barbearia: limiteBarbearia,
            },
          },
        });
      } catch (e) {
        if (!/duplicate|unique/i.test(e.message)) throw e;
      }
    }
    if (!r || r.erro || !r.id) {
      if (feitos.length) await rest(`pedidos?id=in.(${feitos.map((f) => f.id).join(",")})`, { metodo: "PATCH", prefer: "return=minimal", corpo: { status: "cancelado" } });
      if (!r) throw new Error("Não foi possível gerar um código livre para o pedido.");
      if (r.erro === "limite_origem") return erro(res, 429, "Você já fez vários pedidos agora há pouco. Se precisar de mais, fale com a barbearia pelo WhatsApp.");
      if (r.erro === "limite_barbearia") return erro(res, 429, "A barbearia recebeu muitos pedidos hoje. Fale com ela pelo WhatsApp.");
      return erro(res, 409, "Este horário acabou de ser reservado. Escolha outro.");
    }
    feitos.push({ id: r.id, codigo, linha: l });
  }
  if (feitos.length > 1) await rest(`pedidos?id=in.(${feitos.map((f) => f.id).join(",")})`, { metodo: "PATCH", prefer: "return=minimal", corpo: { grupo_id: randomUUID() } });
  for (const f of feitos) {
    if (zapCliente) {
      await clientes.clienteDoAgendamento({ barbeariaId: barbearia_id, pedidoId: f.id, nome: cliente, telefone: zapCliente, novidades: b.novidades === true }).catch((e) => console.error("cliente do agendamento:", e.message));
    }
    await avisarNovoPedido({ barbearia_id, profissional_id: f.linha.profissionalId, cliente, servico: f.linha.servico, dia, horario: f.linha.horario, confirmado: confirmaSozinho }).catch((e) =>
      console.error("aviso de pedido:", e.message)
    );
  }
  const nomes = [...new Set(feitos.map((f) => porId[f.linha.profissionalId].nome))];
  return res.status(201).json({
    codigo: feitos[0].codigo, codigos: feitos.map((f) => f.codigo), profissional: nomes.join(" e "), verificado: true, clube: false, confirmado: confirmaSozinho,
    sinal: valorSinal ? sinal.pixDoPedido(barb.sinal, valorSinal, feitos[0].codigo) : null, whatsapp: barb.whatsapp || undefined,
  });
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  // Cadastro do cliente pelo link de convite (público, sem login)
  if (req.query && req.query.convite !== undefined) {
    if (req.method === "GET") return clientes.conviteInfo(req, res);
    if (req.method === "POST") return clientes.conviteSalvar(req, res);
    return erro(res, 405, "Método não permitido.");
  }
  // Lista de espera pelo site (fase 39, público): quem não achou horário diz de que horas até que horas pode
  if (req.query && req.query.espera !== undefined) return espera.entrar(req, res);
  if (req.method === "GET" || req.method === "PATCH") return painel(req, res);
  const b = corpoDe(req);
  // Ações do painel (atendimento espontâneo, remarcar...) exigem login
  if (req.method === "POST" && b.acao) return painel(req, res);
  if (req.method !== "POST") return erro(res, 405, "Método não permitido.");

  // Campo escondido no formulário: robô costuma preencher, pessoa não
  if (b.website) return res.status(201).json({ codigo: "" });

  const slug = texto(b.slug, 60).toLowerCase();
  const dia = texto(b.dia, 10);
  const horario = texto(b.horario, 5);
  // Mais de um serviço no mesmo horário (fase 37): um atendimento só, com os serviços um depois do outro e o
  // mesmo barbeiro; o site manda o tempo total, e o preço é a soma. Até 4 serviços.
  const lista = Array.isArray(b.servicos) ? b.servicos : [];
  if (lista.length > 4) return erro(res, 400, "Escolha até 4 serviços.");
  const varios = lista.map((s) => ({ nome: texto(s && s.nome, 80), preco: s && s.preco })).filter((s) => s.nome);
  const servico = varios.length > 1 ? varios.map((s) => s.nome).join(" + ") : texto(b.servico, 80);
  // Plano com barbeiro e horário de cada serviço (fase 38): no mesmo horário com barbeiros diferentes, ou em sequência
  const brutos = Array.isArray(b.itens) ? b.itens : [];
  if (brutos.length > 4) return erro(res, 400, "Escolha até 4 serviços.");
  const itens = brutos.map((x) => ({ servico: texto(x && x.servico, 80), preco: x && x.preco, duracao: duracaoOk(x && x.duracao), profissionalId: texto(x && x.profissionalId, 36), horario: texto(x && x.horario, 5) }));
  if (itens.length > 1 && itens.some((x) => !x.servico || !UUID.test(x.profissionalId) || !horaValida(x.horario))) return erro(res, 400, "Serviço, barbeiro ou horário inválido.");
  const profissionalNome = texto(b.profissional, 80);
  const profissionalId = texto(b.profissionalId, 36);
  // Cliente sem preferência de barbeiro: o sistema escolhe um livre naquele horário
  const qualquer = b.qualquer === true;
  const cliente = texto(b.cliente, 80);
  const observacao = texto(b.observacao, 200);
  // Modelo de prótese escolhido no simulador da câmera: só aceita os códigos conhecidos (ver simulador.js)
  const proteseModelo = (simulador.modeloPorCodigo(texto(b.protese_modelo, 20)) || {}).codigo || null;
  // Duração do serviço, para bloquear o horário certo na agenda. Sem valor válido, assume 30 min.
  const duracao = Number.isInteger(Number(b.duracao)) && Number(b.duracao) >= 5 && Number(b.duracao) <= 240 ? Number(b.duracao) : 30;

  if (!/^[a-z0-9-]{3,40}$/.test(slug)) return erro(res, 400, "Barbearia inválida.");
  if (!dataValida(dia) || !horaValida(horario)) return erro(res, 400, "Data ou horário inválido.");
  const hoje = hojeBr();
  if (dia < hoje) return erro(res, 400, "Esta data já passou. Escolha outro dia.");
  if (dia > somaDias(hoje, DIAS_A_FRENTE)) return erro(res, 400, `Dá para agendar até ${DIAS_A_FRENTE} dias à frente.`);
  if (profissionalId && !UUID.test(profissionalId)) return erro(res, 400, "Profissional inválido.");
  if (!servico) return erro(res, 400, "Escolha o serviço.");
  if (cliente.length < 2) return erro(res, 400, "Informe seu nome.");
  if (!profissionalNome && !profissionalId && !qualquer) return erro(res, 400, "Escolha o profissional.");
  const peloClube = b.clube === true;
  if (peloClube && !clube.normalizarWhats(b.clubeWhatsapp)) return res.status(400).json({ message: "Informe o WhatsApp do clube com DDD.", clube: true });
  if (peloClube && (varios.length > 1 || itens.length > 1)) return res.status(400).json({ message: "Pelo clube, marque um serviço por vez.", clube: true });
  // WhatsApp do cliente (opcional): liga o agendamento ao cadastro dele. Pelo clube, vale o número do clube.
  const temZap = String(b.whatsapp || "").replace(/\D/g, "").length > 0;
  const zapCliente = temZap ? clube.normalizarWhats(b.whatsapp) : peloClube ? clube.normalizarWhats(b.clubeWhatsapp) : "";
  if (temZap && !zapCliente) return erro(res, 400, "Confira seu WhatsApp: DDD e número.");

  try {
    const barb = await rest(`barbearias?slug=eq.${slug}&select=id,confirmacao_automatica,sinal,whatsapp,demonstracao`);
    if (!barb.length) return erro(res, 404, "Barbearia não encontrada.");
    // Vitrine da página de vendas (fase 25): aberta ao público, não grava agendamento de ninguém
    if (barb[0].demonstracao === "vitrine") return res.status(403).json({ message: "Esta é uma barbearia de demonstração: o agendamento não é enviado.", demonstracao: true });
    const barbearia_id = barb[0].id;
    // A barbearia escolhe: o agendamento do site entra confirmado sozinho ou espera o dono/barbeiro confirmar
    const automatico = barb[0].confirmacao_automatica === true;

    // Assinante do clube. Número não encontrado conta como tentativa errada (ninguém fica testando números à toa).
    let assinante = null;
    if (peloClube) {
      if (await bloqueadoPorTentativas(req, "clube")) return res.status(429).json({ message: "Muitas tentativas com o WhatsApp do clube. Espere 15 minutos ou marque sem o clube.", clube: true });
      assinante = await clube.assinantePorWhatsapp(barbearia_id, b.clubeWhatsapp);
      if (assinante.erro) {
        await registrarErroDeSenha(req, "clube");
        return res.status(422).json({ message: assinante.erro, clube: true });
      }
    }
    // O nome do serviço vai escrito como está no plano (o banco compara o texto exato)
    const servicoPedido = assinante ? clube.servicoDoPlano(assinante.servicos, servico) : servico;
    const equipe = await rest(`profissionais?barbearia_id=eq.${barbearia_id}&ativo=eq.true&select=id,nome&order=criado_em.asc`);
    if (itens.length > 1) return await pedidoEmGrupo({ res, req, b, itens, barbearia_id, barb: barb[0], equipe, automatico, cliente, observacao, dia, slug, zapCliente });

    // Quem vai atender: o escolhido, um livre da equipe, ou (site antigo, sem id) o barbeiro com aquele nome
    let escolhido = null;
    let verificado = true;
    if (profissionalId) {
      escolhido = equipe.find((p) => p.id === profissionalId) || null;
      if (!escolhido) return erro(res, 400, "Profissional não encontrado nesta barbearia.");
      const d = await disponibilidadeDoDia(escolhido.id, dia, duracao);
      if (!d.livres.includes(horario)) return erro(res, 409, "Este horário não está mais livre. Escolha outro.");
    } else if (qualquer) {
      escolhido = await escolherLivre(equipe, dia, duracao, horario);
      if (!escolhido) return erro(res, 409, "Este horário não está mais livre. Escolha outro.");
    } else {
      const nome = profissionalNome.toLowerCase();
      escolhido = equipe.find((p) => p.nome.trim().toLowerCase() === nome) || null;
      if (escolhido) {
        const d = await disponibilidadeDoDia(escolhido.id, dia, duracao);
        if (!d.livres.includes(horario)) return erro(res, 409, "Este horário não está mais livre. Escolha outro.");
      } else {
        verificado = false; // site gerado antes da agenda no banco: a barbearia confirma pelo WhatsApp
      }
    }

    // Valor do atendimento já no agendamento: preço cadastrado pelo dono, ou o preço que o site mostrou
    const valor = varios.length > 1 ? await somaDosPrecos(barbearia_id, varios) : await precoDoServico(barbearia_id, servico, b.preco);
    // Sinal no Pix (fase 22): o pedido fica aguardando o sinal; o dono confirma ao tocar em "Recebi o sinal".
    // Assinante do clube não paga sinal (a mensalidade já garante). Vários serviços: vale se algum deles pede sinal.
    const nomesSinal = varios.length > 1 ? varios.map((s) => s.nome) : [servico];
    const valorSinal = peloClube ? 0 : Math.max(0, ...nomesSinal.map((nome) => sinal.valorDoSinal(barb[0].sinal, { dia, servico: nome, preco: valor })));
    const confirmaSozinho = automatico && !valorSinal;
    const origem = origemDe(req);
    // Com a confirmação automática, a trava conta também os confirmados do site: limite um pouco maior
    const limiteBarbearia = automatico ? Math.max(60, (LIMITE_DIA_POR_BARBEIRO + 4) * equipe.length) : Math.max(40, LIMITE_DIA_POR_BARBEIRO * equipe.length);

    // Grava de forma atômica. Se o código sorteado já existir na mesma barbearia, tenta outro.
    for (let tentativa = 0; tentativa < 4; tentativa++) {
      const codigo = codigoNovo(tentativa < 2 ? 4 : 5);
      let r;
      try {
        r = await rest("rpc/criar_pedido", {
          metodo: "POST",
          corpo: {
            p: {
              slug,
              barbearia_id,
              profissional_id: escolhido ? escolhido.id : null,
              profissional: escolhido ? escolhido.nome : profissionalNome,
              codigo,
              servico: servicoPedido,
              dia,
              horario,
              cliente,
              observacao,
              duracao_min: duracao,
              valor,
              status: confirmaSozinho ? "confirmado" : "pendente",
              sinal_valor: valorSinal || null,
              origem,
              limite_hora_origem: LIMITE_HORA_ORIGEM,
              limite_dia_origem: LIMITE_DIA_ORIGEM,
              limite_dia_barbearia: limiteBarbearia,
              clube_assinante_id: assinante ? assinante.id : null,
            },
          },
        });
      } catch (e) {
        if (/duplicate|unique/i.test(e.message)) continue;
        throw e;
      }
      if (r && r.erro === "conflito") return erro(res, 409, "Este horário acabou de ser reservado. Escolha outro.");
      if (r && r.erro === "limite_origem") return erro(res, 429, "Você já fez vários pedidos agora há pouco. Se precisar de mais, fale com a barbearia pelo WhatsApp.");
      if (r && r.erro === "limite_barbearia") return erro(res, 429, "A barbearia recebeu muitos pedidos hoje. Fale com ela pelo WhatsApp.");
      if (r && r.erro === "clube") return res.status(422).json({ message: clube.mensagemDoClube(r), clube: true });
      if (!r || !r.id) throw new Error("Pedido não gravado: resposta inesperada do banco.");

      // Modelo de prótese do simulador: guardado depois da criação (a função criar_pedido do banco não muda); falha não derruba o pedido
      if (proteseModelo) {
        await rest(`pedidos?id=eq.${r.id}`, { metodo: "PATCH", corpo: { protese_modelo: proteseModelo } }).catch((e) =>
          console.error("modelo de prótese do pedido:", e.message)
        );
      }

      // Liga o pedido ao cadastro do cliente pelo WhatsApp (cria na primeira vez); falha não derruba o pedido
      if (zapCliente) {
        await clientes.clienteDoAgendamento({ barbeariaId: barbearia_id, pedidoId: r.id, nome: cliente, telefone: zapCliente, novidades: b.novidades === true }).catch((e) =>
          console.error("cliente do agendamento:", e.message)
        );
      }

      // Aviso no celular do dono e do barbeiro; se falhar, o pedido já foi gravado
      await avisarNovoPedido({ barbearia_id, profissional_id: escolhido ? escolhido.id : null, cliente, servico: assinante ? servicoPedido + " · Clube" : servico, dia, horario, confirmado: confirmaSozinho }).catch((e) =>
        console.error("aviso de pedido:", e.message)
      );
      // whatsapp: o número atual da barbearia (fase 25), para a mensagem do pedido ir para ele mesmo se o site estiver em cache
      return res.status(201).json({ codigo, profissional: escolhido ? escolhido.nome : profissionalNome, verificado, clube: !!assinante, confirmado: confirmaSozinho, sinal: valorSinal ? sinal.pixDoPedido(barb[0].sinal, valorSinal, codigo) : null, whatsapp: barb[0].whatsapp || undefined });
    }
    throw new Error("Não foi possível gerar um código livre para o pedido.");
  } catch (e) {
    return falha(res, e, "POST /api/pedido");
  }
};
