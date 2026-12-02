/* global module */
// Simulador de prótese na câmera. Roda só no celular do cliente: o vídeo e as fotos nunca saem do aparelho.
// Uso no site: Simulador.abrir({ aoEscolher: function (codigo) { ... } }).
// A biblioteca de rastreio do rosto (MediaPipe) e o modelo só são baixados quando o cliente abre o simulador.
(function (raiz) {
  "use strict";

  const VERSAO_MEDIAPIPE = "1.2.3";
  // Os arquivos do rastreio ficam no próprio site (pasta mediapipe/, pacote @mediapipe/tasks-vision na versão acima, licença Apache 2.0):
  // a política de segurança do site não permite scripts de outros endereços e, assim, nenhum dado vai para terceiros.
  const BASE_MEDIAPIPE = "/mediapipe";
  const MODELO_ROSTO = BASE_MEDIAPIPE + "/face_landmarker.task";
  const AVISO = "Simulação ilustrativa em 2D. O resultado real pode variar.";

  // Pontos da malha do rosto do MediaPipe Face Landmarker (478 pontos).
  const PONTOS = { testa: 10, esquerda: 234, direita: 454, queixo: 152 };

  // Os modelos de prótese. O código é o que vai junto com o agendamento (pedidos.protese_modelo).
  // proporcao = altura/largura da imagem; ancoraY = onde, de cima para baixo (0 a 1), fica a linha do cabelo no centro da testa;
  // escala = largura da imagem / largura do rosto. Para trocar uma imagem provisória pela final, só mude o arquivo.
  const MODELOS = [
    { codigo: "natural", nome: "Natural", arquivo: "protese-modelos/natural.svg", proporcao: 0.5, ancoraY: 0.5, escala: 1.25 },
    { codigo: "volume", nome: "Volume", arquivo: "protese-modelos/volume.svg", proporcao: 0.5, ancoraY: 0.5, escala: 1.35 },
    { codigo: "entradas", nome: "Entradas", arquivo: "protese-modelos/entradas.svg", proporcao: 0.5, ancoraY: 0.62, escala: 1.25 },
    { codigo: "topo", nome: "Topo", arquivo: "protese-modelos/topo.svg", proporcao: 0.5, ancoraY: 0.55, escala: 1.0 },
  ];

  function modeloPorCodigo(codigo) {
    for (let i = 0; i < MODELOS.length; i++) if (MODELOS[i].codigo === codigo) return MODELOS[i];
    return null;
  }

  // Conta pura: a partir dos pontos do rosto (coordenadas de 0 a 1, como o MediaPipe devolve)
  // e do tamanho do vídeo em pixels, diz onde desenhar a imagem da prótese.
  // ajustes (opcionais, do cliente): { tamanho (1 = normal), subir (fração da largura do rosto), giro (graus) }
  // Devolve { cx, cy, w, h, angulo } (centro e tamanho em pixels, ângulo em radianos) ou null se faltar ponto.
  function calcularEncaixe(pontos, largura, altura, modelo, ajustes) {
    if (!pontos || !(largura > 0) || !(altura > 0) || !modelo) return null;
    const t = pontos[PONTOS.testa], e = pontos[PONTOS.esquerda], d = pontos[PONTOS.direita];
    if (!t || !e || !d) return null;
    const aj = ajustes || {};
    const ex = e.x * largura, ey = e.y * altura, dx = d.x * largura, dy = d.y * altura;
    const larguraRosto = Math.hypot(dx - ex, dy - ey);
    if (!(larguraRosto > 0)) return null;
    const angulo = Math.atan2(dy - ey, dx - ex) + ((aj.giro || 0) * Math.PI) / 180;
    // "Para cima" da cabeça na tela, já girado junto com o rosto.
    const cima = { x: Math.sin(angulo), y: -Math.cos(angulo) };
    const w = larguraRosto * modelo.escala * (aj.tamanho || 1);
    const h = w * modelo.proporcao;
    const ancoraX = t.x * largura + cima.x * larguraRosto * (aj.subir || 0);
    const ancoraY = t.y * altura + cima.y * larguraRosto * (aj.subir || 0);
    // O centro da imagem fica acima do ponto de ancoragem, na distância entre a linha do cabelo e o meio da imagem.
    const recuo = (modelo.ancoraY - 0.5) * h;
    return { cx: ancoraX + cima.x * recuo, cy: ancoraY + cima.y * recuo, w: w, h: h, angulo: angulo };
  }

  // Guia de posição na tela (em frações da imagem): o rosto deve ficar com esta largura e neste centro.
  const GUIA = { largura: 0.48, centroX: 0.5, centroY: 0.46 };

  // Diz se o rosto está bem posicionado no guia (tamanho e centro). Pontos de 0 a 1, como o MediaPipe devolve.
  function rostoNoGuia(pontos) {
    if (!pontos) return false;
    const t = pontos[PONTOS.testa], e = pontos[PONTOS.esquerda], d = pontos[PONTOS.direita], q = pontos[PONTOS.queixo];
    if (!t || !e || !d || !q) return false;
    const larg = Math.abs(d.x - e.x), cx = (d.x + e.x) / 2, cy = (t.y + q.y) / 2;
    return Math.abs(larg - GUIA.largura) < 0.12 && Math.abs(cx - GUIA.centroX) < 0.1 && Math.abs(cy - GUIA.centroY) < 0.1;
  }

  // Navegadores dentro de aplicativos (Instagram, Facebook, WhatsApp, TikTok...) costumam bloquear a câmera.
  function navegadorDeApp(ua) {
    return /Instagram|FBAN|FBAV|FB_IAB|WhatsApp|TikTok|musical_ly|Line\/|MicroMessenger|Snapchat/i.test(ua || "");
  }

  // Mensagem simples para cada tipo de problema (nome do erro do navegador).
  function mensagemErro(nome, emApp) {
    if (nome === "sem-camera-api") {
      return emApp
        ? "Este navegador do aplicativo não deixa usar a câmera. Abra o site no Chrome ou no Safari do celular, ou escolha uma foto da galeria."
        : "Este aparelho ou navegador não deixa usar a câmera. Escolha uma foto da galeria.";
    }
    if (nome === "NotAllowedError" || nome === "SecurityError") {
      return "A câmera está bloqueada. Libere a câmera nas permissões do navegador e toque em Tentar de novo, ou escolha uma foto da galeria.";
    }
    if (nome === "NotFoundError" || nome === "OverconstrainedError") return "Não encontrei uma câmera neste aparelho. Escolha uma foto da galeria.";
    if (nome === "NotReadableError") return "A câmera está sendo usada por outro aplicativo. Feche o outro e toque em Tentar de novo.";
    if (nome === "rastreio") return "Não deu para carregar o rastreio do rosto. Confira a internet e tente de novo.";
    return "Não deu para abrir a câmera agora. Tente de novo ou escolha uma foto da galeria.";
  }

  const api = {
    PONTOS: PONTOS, MODELOS: MODELOS, AVISO: AVISO,
    modeloPorCodigo: modeloPorCodigo, calcularEncaixe: calcularEncaixe, rostoNoGuia: rostoNoGuia, GUIA: GUIA,
    navegadorDeApp: navegadorDeApp, mensagemErro: mensagemErro,
  };

  // ---------- Tela do simulador (só no navegador) ----------

  let marcadorPronto = null; // promessa: { video, imagem } do MediaPipe, criada uma vez só

  function carregarRastreio() {
    if (marcadorPronto) return marcadorPronto;
    marcadorPronto = (async function () {
      const lib = await import(BASE_MEDIAPIPE + "/vision_bundle.mjs");
      const wasm = await lib.FilesetResolver.forVisionTasks(BASE_MEDIAPIPE + "/wasm");
      const criar = function (delegate, modo) {
        return lib.FaceLandmarker.createFromOptions(wasm, {
          baseOptions: { modelAssetPath: MODELO_ROSTO, delegate: delegate },
          runningMode: modo, numFaces: 1,
        });
      };
      let video;
      try { video = await criar("GPU", "VIDEO"); } catch (e) { video = await criar("CPU", "VIDEO"); }
      return { video: video, imagem: await criar("CPU", "IMAGE") };
    })();
    marcadorPronto.catch(function () { marcadorPronto = null; });
    return marcadorPronto;
  }

  function el(tag, estilo, texto) {
    const n = document.createElement(tag);
    if (estilo) n.style.cssText = estilo;
    if (texto) n.textContent = texto;
    return n;
  }

  // Imagem da prótese com a cor ajustada (mais escura ou mais clara), feita num canvas à parte
  // porque o filtro de cor do canvas não funciona em todos os iPhones.
  function tingir(imagem, cor) {
    const c = document.createElement("canvas");
    c.width = imagem.naturalWidth || 400; c.height = imagem.naturalHeight || 200;
    const x = c.getContext("2d");
    x.drawImage(imagem, 0, 0, c.width, c.height);
    if (cor) {
      x.globalCompositeOperation = "source-atop";
      x.fillStyle = cor > 0 ? "rgba(255,255,255," + Math.min(cor, 1) * 0.6 + ")" : "rgba(0,0,0," + Math.min(-cor, 1) * 0.7 + ")";
      x.fillRect(0, 0, c.width, c.height);
    }
    return c;
  }

  function abrir(opcoes) {
    const op = opcoes || {};
    const emApp = navegadorDeApp(navigator.userAgent);
    const estado = { modelo: MODELOS[0], tamanho: 1, subir: 0, giro: 0, cor: 0, opacidade: 1, modo: null, fluxo: null, resultadoFoto: null, fechado: false };
    const imagens = {};
    let tingida = null, tingidaChave = "";

    const fundo = el("div", "position:fixed;inset:0;z-index:99999;background:#000;color:#fff;font-family:system-ui,sans-serif;display:flex;flex-direction:column;overflow:auto");
    const topo = el("div", "display:flex;align-items:center;justify-content:space-between;padding:10px 14px");
    topo.appendChild(el("strong", "font-size:16px", "Experimentar na câmera"));
    const fechar = el("button", "background:none;border:0;color:#fff;font-size:28px;line-height:1;padding:4px 10px;cursor:pointer", "×");
    fechar.setAttribute("aria-label", "Fechar");
    topo.appendChild(fechar);
    const palco = el("div", "position:relative;width:100%;max-width:520px;margin:0 auto;background:#111;min-height:200px");
    const video = el("video", "width:100%;max-height:58vh;object-fit:contain;display:none");
    video.setAttribute("playsinline", ""); video.muted = true; video.autoplay = true;
    const foto = el("img", "width:100%;max-height:58vh;object-fit:contain;display:none");
    const tela = el("canvas", "position:absolute;left:0;top:0;width:100%;height:100%;object-fit:contain");
    // Guia de posição (listras): oval do rosto, linha do meio, linha dos olhos e linha do cabelo
    const guia = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    guia.setAttribute("viewBox", "0 0 100 133"); guia.setAttribute("preserveAspectRatio", "xMidYMid meet");
    guia.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;display:none";
    guia.innerHTML = '<g fill="none" stroke="#fff" stroke-width="0.7" stroke-dasharray="3 2.4" opacity="0.9">' +
      '<ellipse id="guiaOval" cx="50" cy="61" rx="24" ry="33"/><line x1="50" y1="20" x2="50" y2="104"/><line x1="30" y1="54" x2="70" y2="54"/><line x1="36" y1="34" x2="64" y2="34"/></g>';
    const msg = el("div", "position:absolute;left:0;right:0;top:0;padding:24px 18px;text-align:center;font-size:15px;line-height:1.4");
    palco.appendChild(video); palco.appendChild(foto); palco.appendChild(tela); palco.appendChild(guia); palco.appendChild(msg);
    const dica = el("div", "text-align:center;font-size:13px;color:#fff;padding:8px 14px 0;display:none", "Encaixe o rosto no desenho: olhos na linha do meio e a testa na linha de cima.");
    const aviso = el("div", "text-align:center;font-size:12px;color:#bbb;padding:8px 14px", AVISO);
    const chips = el("div", "display:flex;gap:8px;justify-content:center;flex-wrap:wrap;padding:6px 14px");
    const controles = el("details", "max-width:520px;width:100%;margin:0 auto;padding:0 14px 8px;box-sizing:border-box");
    controles.appendChild(el("summary", "cursor:pointer;font-size:14px;color:#ddd;padding:6px 0", "Ajustar tamanho, altura, giro e cor"));
    const acoes = el("div", "display:flex;gap:8px;justify-content:center;flex-wrap:wrap;padding:10px 14px 16px;position:sticky;bottom:0;background:#000;margin-top:auto");
    fundo.appendChild(topo); fundo.appendChild(palco); fundo.appendChild(dica); fundo.appendChild(aviso); fundo.appendChild(chips); fundo.appendChild(controles); fundo.appendChild(acoes);

    const botao = function (texto, forte) {
      return el("button", "border:0;border-radius:22px;padding:11px 16px;font-size:15px;cursor:pointer;" + (forte ? "background:#fff;color:#000;font-weight:600" : "background:#333;color:#fff"), texto);
    };
    const escolher = botao("Escolher este modelo", true);
    const salvar = botao("Salvar foto");
    const galeria = botao("Usar foto da galeria");
    const outra = botao("Tentar de novo");
    const arquivo = el("input"); arquivo.type = "file"; arquivo.accept = "image/*"; arquivo.style.display = "none";
    acoes.appendChild(escolher); acoes.appendChild(salvar); acoes.appendChild(galeria); acoes.appendChild(outra); acoes.appendChild(arquivo);

    const botoesModelo = {};
    function marcarModelo() {
      MODELOS.forEach(function (m) {
        botoesModelo[m.codigo].style.background = m.codigo === estado.modelo.codigo ? "#fff" : "#333";
        botoesModelo[m.codigo].style.color = m.codigo === estado.modelo.codigo ? "#000" : "#fff";
      });
    }
    MODELOS.forEach(function (m) {
      const b = botao(m.nome);
      b.onclick = function () { estado.modelo = m; marcarModelo(); refazerFoto(); };
      botoesModelo[m.codigo] = b; chips.appendChild(b);
      const im = new Image(); im.src = m.arquivo; imagens[m.codigo] = im;
    });
    marcarModelo();

    [["tamanho", "Tamanho", 0.6, 1.6, 0.01], ["subir", "Altura", -0.2, 0.3, 0.01], ["giro", "Giro", -20, 20, 1],
      ["cor", "Cor (mais escura ← → mais clara)", -1, 1, 0.05], ["opacidade", "Transparência (mais transparente ← → mais firme)", 0.3, 1, 0.01]].forEach(function (c) {
      const rotulo = el("label", "display:block;font-size:13px;margin-top:8px;color:#ddd", c[1]);
      const barra = el("input", "width:100%;display:block");
      barra.type = "range"; barra.min = c[2]; barra.max = c[3]; barra.step = c[4]; barra.value = estado[c[0]];
      barra.oninput = function () { estado[c[0]] = parseFloat(barra.value); refazerFoto(); };
      rotulo.appendChild(barra); controles.appendChild(rotulo);
    });

    // Com a imagem na tela, o aviso fica embaixo (para não cobrir o guia); sem imagem, no alto
    function mostrarMsg(texto) {
      const comImagem = estado.modo === "camera" || estado.modo === "foto";
      msg.style.top = comImagem ? "auto" : "0"; msg.style.bottom = comImagem ? "0" : "auto";
      msg.style.background = comImagem ? "rgba(0,0,0,0.6)" : "none"; msg.style.padding = comImagem ? "10px 14px" : "24px 18px";
      msg.textContent = texto || ""; msg.style.display = texto ? "block" : "none";
    }

    function desenhar(largura, altura, resultado) {
      if (tela.width !== largura) tela.width = largura;
      if (tela.height !== altura) tela.height = altura;
      const ctx = tela.getContext("2d");
      ctx.clearRect(0, 0, largura, altura);
      const p = resultado && resultado.faceLandmarks && resultado.faceLandmarks[0];
      const e = p && calcularEncaixe(p, largura, altura, estado.modelo, estado);
      if (!e) return false;
      const chave = estado.modelo.codigo + "|" + estado.cor;
      const im = imagens[estado.modelo.codigo];
      if (!im.complete || !im.naturalWidth) return true;
      if (chave !== tingidaChave) { tingida = tingir(im, estado.cor); tingidaChave = chave; }
      ctx.save();
      ctx.globalAlpha = estado.opacidade;
      ctx.translate(e.cx, e.cy); ctx.rotate(e.angulo);
      ctx.drawImage(tingida, -e.w / 2, -e.h / 2, e.w, e.h);
      ctx.restore();
      return true;
    }

    function refazerFoto() {
      if (estado.modo === "foto" && estado.resultadoFoto) desenhar(foto.naturalWidth, foto.naturalHeight, estado.resultadoFoto);
    }

    let ultimoTempo = -1, achouAntes = true;
    function laco(rastreio) {
      if (estado.fechado || estado.modo !== "camera") return;
      if (video.readyState >= 2 && video.currentTime !== ultimoTempo) {
        ultimoTempo = video.currentTime;
        const resultado = rastreio.video.detectForVideo(video, performance.now());
        const achou = desenhar(video.videoWidth, video.videoHeight, resultado);
        pintarGuia(achou && rostoNoGuia(resultado.faceLandmarks[0]));
        if (achou !== achouAntes) { achouAntes = achou; mostrarMsg(achou ? "" : "Não encontrei o rosto. Fique de frente e com boa luz."); }
      }
      requestAnimationFrame(function () { laco(rastreio); });
    }

    function mostrarGuia(sim) {
      guia.style.display = sim ? "block" : "none"; dica.style.display = sim ? "block" : "none";
      if (!sim) pintarGuia(false);
    }
    function pintarGuia(certo) { guia.firstChild.setAttribute("stroke", certo ? "#4ade80" : "#fff"); }

    function pararCamera() {
      if (estado.fluxo) estado.fluxo.getTracks().forEach(function (t) { t.stop(); });
      estado.fluxo = null;
    }

    function mostrarErro(nome) {
      pararCamera(); estado.modo = null; mostrarGuia(false);
      video.style.display = "none";
      mostrarMsg(mensagemErro(nome, emApp));
      salvar.style.display = "none";
    }

    async function abrirCamera() {
      mostrarMsg("Abrindo a câmera…");
      pararCamera(); foto.style.display = "none"; salvar.style.display = "none"; mostrarGuia(false);
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return mostrarErro("sem-camera-api");
      let rastreio;
      try { estado.fluxo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false }); } catch (e) { return mostrarErro(e && e.name); }
      try { rastreio = await carregarRastreio(); } catch (e) { return mostrarErro("rastreio"); }
      if (estado.fechado) return pararCamera();
      video.srcObject = estado.fluxo;
      video.style.display = "block"; video.style.transform = "scaleX(-1)"; tela.style.transform = "scaleX(-1)";
      try { await video.play(); } catch (e) { return mostrarErro(e && e.name); }
      estado.modo = "camera"; salvar.style.display = ""; mostrarMsg(""); mostrarGuia(true);
      laco(rastreio);
    }

    async function usarFoto(arq) {
      if (!arq) return;
      pararCamera(); estado.modo = null; mostrarGuia(false); video.style.display = "none";
      mostrarMsg("Procurando o rosto…");
      let rastreio;
      try { rastreio = await carregarRastreio(); } catch (e) { return mostrarErro("rastreio"); }
      foto.onload = function () {
        foto.onload = null; tela.style.transform = "none";
        estado.modo = "foto"; estado.resultadoFoto = rastreio.imagem.detect(foto);
        const achou = desenhar(foto.naturalWidth, foto.naturalHeight, estado.resultadoFoto);
        mostrarMsg(achou ? "" : "Não encontrei o rosto nesta foto. Tente outra, de frente e com boa luz.");
        salvar.style.display = achou ? "" : "none";
      };
      foto.style.display = "block"; foto.src = URL.createObjectURL(arq);
    }

    // "Salvar foto": junta imagem e prótese num arquivo, que o celular baixa. Nada é enviado.
    function salvarFoto() {
      const fonte = estado.modo === "camera" ? video : foto;
      const l = estado.modo === "camera" ? video.videoWidth : foto.naturalWidth;
      const a = estado.modo === "camera" ? video.videoHeight : foto.naturalHeight;
      if (!l || !a) return;
      const c = document.createElement("canvas"); c.width = l; c.height = a;
      const x = c.getContext("2d");
      if (estado.modo === "camera") { x.translate(l, 0); x.scale(-1, 1); }
      x.drawImage(fonte, 0, 0, l, a); x.drawImage(tela, 0, 0, l, a);
      c.toBlob(function (blob) {
        if (!blob) return;
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob); link.download = "simulacao-" + estado.modelo.codigo + ".jpg";
        link.click(); setTimeout(function () { URL.revokeObjectURL(link.href); }, 4000);
      }, "image/jpeg", 0.9);
    }

    function fecharTudo() {
      estado.fechado = true; pararCamera();
      if (fundo.parentNode) fundo.parentNode.removeChild(fundo);
      if (op.aoFechar) op.aoFechar();
    }
    fechar.onclick = fecharTudo;
    escolher.onclick = function () { const c = estado.modelo.codigo; fecharTudo(); if (op.aoEscolher) op.aoEscolher(c); };
    salvar.onclick = salvarFoto;
    galeria.onclick = function () { arquivo.click(); };
    arquivo.onchange = function () { usarFoto(arquivo.files && arquivo.files[0]); };
    outra.onclick = abrirCamera;

    document.body.appendChild(fundo);
    abrirCamera();
    return { fechar: fecharTudo, usarFoto: usarFoto };
  }

  api.abrir = abrir;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else raiz.Simulador = api;
})(typeof window !== "undefined" ? window : this);
