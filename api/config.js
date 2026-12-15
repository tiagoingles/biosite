// Dados públicos que o navegador precisa para falar com o Supabase (a chave anon é pública por desenho).
// Também concentra o monitoramento, para não passar do limite de funções da Vercel no plano gratuito:
//   GET  /api/config?saude=1          checagem de saúde (banco, configuração, tempo de resposta). Usada pelo
//                                      monitor do GitHub Actions e pelo painel. Não mostra segredos.
//   GET  /api/config?saude=1&resumo=1  resumo das últimas 24 h (erros, Web Vitals). Só a conta da plataforma.
//   POST /api/config { tipo: "vital" | "erro", ... }  eventos do navegador (Web Vitals e erros de JavaScript).
//   POST /api/config { tipo: "lead", nome, barbearia, whatsapp, ... }  contato da página de vendas.
//   GET  /api/config?lembretes=proximos  avisos perto da hora (cliente chegando, atrasado), a cada 5 min (lib/lembretes.js);
//   POST /api/config { tipo: "lembrete-cliente", slug, subscription, codigo?, app?, novidades? }  o cliente liga os
//                                      avisos no celular (lib/app-cliente.js);
//   GET  /api/config?presenca=TOKEN    o horário do link de confirmação; POST { tipo: "presenca", token, resposta }
//                                      o cliente confirma ou cancela pelo celular (lib/presenca.js);
//   GET  /api/config?formulario=TOKEN   formulário inicial da implantação (lib/formulario.js);
//   POST /api/config { tipo: "formulario", token, dados, enviar } salva (e envia) as respostas;
//   POST /api/config { tipo: "formulario-midia", token, tipoArquivo, tamanho } link para enviar foto ou vídeo.
//   POST /api/config?stripe=webhook   avisos do Stripe sobre a assinatura das barbearias (lib/assinatura.js).
//   GET  /api/config?lembretes=clube  aviso diário do clube no celular do dono (agendado no vercel.json,
//                                      lib/avisos.js). Só o agendador da Vercel chama. No mesmo agendamento: abre as agendas
//                                      "sempre abertas" e conta como Realizado o atendimento marcado dos dias que passaram
//                                      sem caixa (lib/realizado-padrao.js).
// Variáveis na Vercel: SUPABASE_URL e SUPABASE_ANON_KEY.
const { rest } = require("../lib/supabase");
const { registrar, origemDe, contarTentativas, corpoDe, falha } = require("../lib/seguranca");
const formulario = require("../lib/formulario");
const lembretes = require("../lib/lembretes");
const presenca = require("../lib/presenca");
const migracao = require("../lib/migracao");
const { usuarioDaRequisicao, ehAdminDaPlataforma } = require("../lib/conta");

const { VERSAO: GERADOR_VERSAO } = require("../lib/gerador");
const assinatura = require("../lib/assinatura");
const { avisoDiarioDoClube, chamadaDoAgendador } = require("../lib/avisos");
const { abrirAgendasDeTodas } = require("../lib/agenda-dia");
const { realizarDeTodas } = require("../lib/realizado-padrao");

const VITAIS = ["LCP", "CLS", "INP", "FCP", "TTFB", "carregamento"];
const VERSAO = "2026-11-05";

async function saude(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const inicio = Date.now();
  const verificacoes = {
    configuracao: !!(process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY && process.env.SUPABASE_SERVICE_KEY),
    avisos: !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY),
    criador: !!(process.env.CRIADOR_SENHA && process.env.GITHUB_TOKEN && process.env.GITHUB_REPO),
    banco: false,
  };
  let msBanco = null;
  try {
    const t = Date.now();
    await rest("barbearias?select=id&limit=1");
    msBanco = Date.now() - t;
    verificacoes.banco = true;
  } catch (e) {
    console.error("saude: banco indisponível:", e.message);
  }
  const ok = verificacoes.configuracao && verificacoes.banco;
  const corpo = { ok, versao: VERSAO, gerador: GERADOR_VERSAO, verificacoes, msBanco, ms: Date.now() - inicio, em: new Date().toISOString() };

  if (req.query.resumo === "1") {
    const u = await usuarioDaRequisicao(req).catch(() => null);
    if (!u || !(await ehAdminDaPlataforma(u.id).catch(() => false))) return res.status(403).json({ message: "Só a conta da plataforma vê o resumo." });
    corpo.resumo = await rest("rpc/resumo_saude", { metodo: "POST", corpo: { p_horas: Math.min(168, Math.max(1, Number(req.query.horas) || 24)) } });
  }
  return res.status(ok ? 200 : 503).json(corpo);
}

// Eventos do navegador: amostrados e limitados por origem, para não virar porta de abuso
async function evento(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const b = corpoDe(req);
  const rota = String(b.rota || "").replace(/[?#].*$/, "").slice(0, 200);
  try {
    const n = await contarTentativas(`telemetria:${origemDe(req) || "sem-origem"}`, 600, true);
    if (n > 60) return res.status(204).end();
    if (b.tipo === "vital" && VITAIS.includes(b.nome) && Number.isFinite(Number(b.valor)) && Number(b.valor) >= 0 && Number(b.valor) < 120000) {
      await registrar({ tipo: "vital", rota, nome: b.nome, valor: Number(b.valor) });
    } else if (b.tipo === "erro") {
      await registrar({ tipo: "erro_navegador", rota, nome: String(b.nome || "Error"), detalhe: String(b.detalhe || "").slice(0, 1500) });
    }
  } catch (e) {
    console.error("telemetria:", e.message);
  }
  return res.status(204).end();
}

// Interessados da página de vendas (index.html): guarda o contato para a equipe chamar no WhatsApp.
// Público, então: campos limitados, campo-isca contra robôs e no máximo 5 contatos por origem por hora.
const BARBEIROS = ["1", "2-3", "4-6", "7+"];
const PLANOS = ["", "Lançamento", "Sob medida", "Solo", "Barbearia"];
function limpo(v, max) {
  return String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
async function interessado(req, res, b) {
  res.setHeader("Cache-Control", "no-store");
  // Campo-isca preenchido: robô. Responde como se tivesse dado certo e não grava nada.
  if (b.website) return res.status(201).json({ ok: true });
  const nome = limpo(b.nome, 80), barbearia = limpo(b.barbearia, 80), cidade = limpo(b.cidade, 80);
  const whatsapp = String(b.whatsapp || "").replace(/\D/g, "");
  if (nome.length < 2) return res.status(400).json({ message: "Informe o seu nome." });
  if (barbearia.length < 2) return res.status(400).json({ message: "Informe o nome da barbearia." });
  if (whatsapp.length < 10 || whatsapp.length > 13) return res.status(400).json({ message: "Informe o WhatsApp com DDD." });
  try {
    const origem = origemDe(req) || "sem-origem";
    if ((await contarTentativas(`lead:${origem}`, 3600, true)) > 5) {
      return res.status(429).json({ message: "Recebemos vários contatos deste aparelho. Tente de novo mais tarde." });
    }
    await rest("leads", {
      metodo: "POST",
      prefer: "return=minimal",
      corpo: {
        nome, barbearia, cidade, whatsapp, origem,
        barbeiros: BARBEIROS.includes(String(b.barbeiros)) ? String(b.barbeiros) : "",
        plano: PLANOS.includes(String(b.plano || "")) ? String(b.plano || "") : "",
        pagina: limpo(b.pagina, 120),
      },
    });
    return res.status(201).json({ ok: true });
  } catch (e) {
    return falha(res, e, "POST /api/config (interessado)");
  }
}

module.exports = async (req, res) => {
  // Avisos do Stripe: lidos antes de qualquer outra coisa, porque precisam do corpo bruto
  if (req.query && req.query.stripe === "webhook") return assinatura.webhook(req, res);
  // Coletor da migração (roda na página do Booksy): pré-verificação do navegador
  if (req.method === "OPTIONS") { migracao.cors(req, res); return res.status(204).end(); }
  if (req.method === "POST") {
    const b = corpoDe(req);
    if (b.tipo === "migracao") return migracao.receber(req, res, b).catch((e) => { migracao.cors(req, res); return falha(res, e, "POST /api/config (migracao)"); });
    if (b.tipo === "lembrete-cliente") return lembretes.inscreverCliente(req, res, b).catch((e) => falha(res, e, "POST /api/config (lembrete-cliente)"));
    if (b.tipo === "presenca") return presenca.responder(req, res, b).catch((e) => falha(res, e, "POST /api/config (presenca)"));
    if (b.tipo === "formulario" || b.tipo === "formulario-midia") {
      res.setHeader("Cache-Control", "no-store");
      return (b.tipo === "formulario" ? formulario.salvarPublico(req, res, b) : formulario.midiaPublica(req, res, b)).catch((e) => falha(res, e, "POST /api/config (formulario)"));
    }
    return b.tipo === "lead" ? interessado(req, res, b) : evento(req, res);
  }
  if (req.method !== "GET") return res.status(405).json({ message: "Método não permitido." });
  if (req.query && req.query.saude === "1") return saude(req, res);
  // Avisos perto da hora (o agendador do banco chama a cada 5 minutos)
  if (req.query && req.query.lembretes === "proximos") return lembretes.proximos(req, res).catch((e) => falha(res, e, "GET /api/config?lembretes=proximos"));
  if (req.query && req.query.presenca) return presenca.info(req, res, String(req.query.presenca)).catch((e) => falha(res, e, "GET /api/config?presenca"));
  if (req.query && req.query.formulario) {
    res.setHeader("Cache-Control", "no-store");
    return formulario.lerPublico(req, res, String(req.query.formulario)).catch((e) => falha(res, e, "GET /api/config (formulario)"));
  }
  // O aviso diário é a única tarefa agendada do projeto: a chamada do agendador da Vercel roda o aviso
  // mesmo se chegar sem o "?lembretes=clube" do vercel.json
  if ((req.query && req.query.lembretes === "clube") || chamadaDoAgendador(req)) {
    // Antes do aviso, as barbearias em "Sempre aberta" renovam os próximos 30 dias (só quando o agendador chama)
    if (chamadaDoAgendador(req)) await abrirAgendasDeTodas().catch((e) => console.error("abrir agendas:", e.message));
    // E o atendimento marcado de um dia que passou sem caixa vira Realizado (pedido do Tiago, 15/12; lib/realizado-padrao.js)
    if (chamadaDoAgendador(req)) await realizarDeTodas().catch((e) => console.error("realizado por padrão:", e.message));
    return avisoDiarioDoClube(req, res);
  }

  res.setHeader("Cache-Control", "public, max-age=300");
  const url = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const anon = process.env.SUPABASE_ANON_KEY || "";
  if (!url || !anon) return res.status(500).json({ message: "Login não configurado (faltam SUPABASE_URL ou SUPABASE_ANON_KEY na Vercel)." });
  // Chave pública do Web Push (não é segredo): o navegador precisa dela para assinar os avisos
  return res.status(200).json({ url, anon, vapidPublic: process.env.VAPID_PUBLIC_KEY || "" });
};

// Planos que a página de vendas pode enviar (os testes conferem a página contra esta lista)
module.exports.PLANOS = PLANOS;
