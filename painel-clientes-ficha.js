// Ficha do cliente na aba Clientes: dados, visitas e produtos comprados (e as visitas do aplicativo anterior), campanhas recebidas e apagar (LGPD).
// Parte da aba Clientes (painel-clientes.js, que carrega antes): usa o que ela compartilha em window.Clientes.interno.
(function () {
  "use strict";
  const Aba = window.Clientes.interno;
  const P = Aba.P, h = Aba.h, STATUS = Aba.STATUS, ORIGEM = Aba.ORIGEM, APP_ANTERIOR = Aba.APP_ANTERIOR, api = Aba.api, whatsBr = Aba.whatsBr, dataBrAno = Aba.dataBrAno, abrirLink = Aba.abrirLink, linkZap = Aba.linkZap, sugestao = Aba.sugestao, janela = Aba.janela, carregar = Aba.carregar, linhaRetorno = Aba.linhaRetorno;

  // Quanto o cliente consome (fase 46): serviços e produtos separados e o total. O ticket médio é só dos atendimentos.
  function linhasConsumo(k) {
    if (!k || (!k.atendimentos && !k.compras)) return [];
    var plural = function (n, um, varios) { return n + " " + (n === 1 ? um : varios); };
    return [
      ["Consumo", P.brl(k.total) + " no total"],
      ["Serviços", k.atendimentos ? P.brl(k.servicos) + " · " + plural(k.atendimentos, "atendimento", "atendimentos") : "nenhum atendimento pago"],
      ["Produtos", k.compras ? P.brl(k.produtos) + " · " + plural(k.compras, "compra", "compras") : "nenhuma compra ainda"],
      k.atendimentos ? ["Ticket médio", P.brl(k.ticket) + " por atendimento (só serviços)"] : null,
    ].filter(Boolean);
  }

  // ---------- ficha ----------
  function ficha(id) {
    P.api("/api/equipe?area=clientes&id=" + id).then(function (f) {
      var c = f.cliente;
      var resumo = (Aba.dados && Aba.dados.clientes.filter(function (x) { return x.id === id; })[0]) || {};
      var linhas = [
        ["WhatsApp", c.telefone ? whatsBr(c.telefone) : "—"],
        ["Aniversário", c.nascimento ? dataBrAno(c.nascimento) : c.aniversario || "—"],
        Aba.op.dono ? ["CPF", c.cpfMascarado || "—"] : null,
        ["Retorno", resumo.status ? (STATUS[resumo.status] || [resumo.status])[0] + " · " + linhaRetorno(resumo) : "—"],
      ].concat(linhasConsumo(f.consumo), [
        ["Novidades", c.saiu_em ? "Pediu para não receber (" + P.dataBr(String(c.saiu_em).slice(0, 10)) + ")" : c.aceita ? "Aceitou em " + P.dataBr(String(c.aceite_em || c.criado_em).slice(0, 10)) + (c.aceite_origem ? " (" + (ORIGEM[c.aceite_origem] || c.aceite_origem).replace(/^se /, "") + ")" : "") : "Ainda não aceitou"],
        ["Origem", c.veioDe && APP_ANTERIOR[c.veioDe] ? "veio do " + APP_ANTERIOR[c.veioDe] + " (aplicativo anterior)" : ORIGEM[c.origem] || c.origem],
        c.ultima_visita_externa ? ["Antes do Bio Site", "última visita em " + dataBrAno(c.ultima_visita_externa)] : null,
      ]).filter(Boolean);
      // Serviços (visitas) e produtos comprados na mesma lista, do mais recente para o mais antigo. A compra entra quando o dono
      // escolhe este cliente em "Vender produto" (fase 44).
      var compras = f.produtos || [];
      var historico = f.visitas.map(function (v) { return { dia: v.dia, visita: v }; })
        .concat(compras.map(function (x) { return { dia: x.dia, compra: x }; }))
        .sort(function (a, b) { return a.dia < b.dia ? 1 : a.dia > b.dia ? -1 : 0; });
      var visitas = historico.length ? h("ul", { class: "mini-lista visitas" }, historico.slice(0, 30).map(function (it) {
        if (it.compra) {
          var x = it.compra;
          return h("li", null, [
            h("span", null, [h("b", { texto: P.dataBr(x.dia) + "/" + x.dia.slice(2, 4) + " · " + x.produto }), h("small", { texto: "Produto comprado" + (x.unidades > 1 ? " · " + x.unidades + " unidades" : "") + (x.forma ? " · " + P.formaNome(x.forma) : "") })]),
            h("b", { texto: P.brl(x.valor) }),
          ]);
        }
        var v = it.visita;
        var st = (P.STATUS && P.STATUS[v.status]) || [v.status];
        return h("li", null, [
          h("span", null, [h("b", { texto: P.dataBr(v.dia) + "/" + v.dia.slice(2, 4) + " · " + v.servico }), h("small", { texto: (v.profissional ? "com " + v.profissional + " · " : "") + st[0] })]),
          h("b", { texto: v.valor == null ? "—" : P.brl(v.valor) }),
        ]);
      })) : h("p", { class: "nota p", texto: "Nenhum atendimento ligado a este cliente ainda." });
      // Atendimentos no aplicativo anterior (migração do Booksy): separados, só como histórico
      var ant = f.anteriores || [];
      var app = ant.length ? (APP_ANTERIOR[ant[0].origem] || "aplicativo anterior") : "";
      var anteriores = ant.length ? h("details", { class: "anteriores" }, [
        h("summary", { texto: "No " + app + " (aplicativo anterior) · " + (ant.length >= 300 ? "os 300 atendimentos mais recentes" : ant.length + (ant.length === 1 ? " atendimento" : " atendimentos")) + ", de " + ant[ant.length - 1].dia.slice(0, 4) + " a " + ant[0].dia.slice(0, 4) }),
        h("p", { class: "nota p", texto: "Feitos antes do barbeirotop, no " + app + ". Ficam só como histórico: não entram no financeiro nem nas comissões." }),
        h("ul", { class: "mini-lista visitas" }, ant.map(function (v) {
          return h("li", null, [h("span", null, [
            h("b", { texto: P.dataBr(v.dia) + "/" + v.dia.slice(2, 4) + " · " + (v.servico || "Atendimento") }),
            h("small", { texto: (v.profissional ? "com " + v.profissional + " · " : "") + (v.status === "faltou" ? "não compareceu" : "atendido") + " · " + app }),
          ])]);
        })),
      ]) : null;
      var conteudo = [
        h("dl", { class: "ficha-dados" }, linhas.map(function (l) { return h("div", null, [h("dt", { texto: l[0] }), h("dd", { texto: l[1] })]); })),
        c.observacao ? h("p", { class: "obs", texto: c.observacao }) : null,
        h("h3", { class: "sub-titulo", texto: compras.length ? "Visitas e produtos" : "Visitas" }),
        visitas,
        anteriores,
        f.campanhas.length ? h("p", { class: "nota p", texto: "Campanhas recebidas: " + f.campanhas.map(function (x) { return x.nome + " (" + P.dataBr(String(x.enviado_em).slice(0, 10)) + ")"; }).join(", ") }) : null,
      ];
      var j = janela(c.nome, conteudo);
      var acoes = [];
      if (Aba.op.dono) acoes.push({ texto: "Apagar dados", classe: "perigo", icone: "lixo", fn: function () { j.fechar(); apagar(c); } });
      acoes.push({ texto: "Editar", icone: "lapis", fn: function () { j.fechar(); Aba.formulario(c); } });
      if (c.telefone) acoes.push({ texto: "WhatsApp", classe: "whats", icone: "whats", fn: function () { abrirLink(linkZap(c.telefone, sugestao(Object.assign({}, resumo, c)))); } });
      if (Aba.op.dono && resumo.app) acoes.push({ texto: "Aviso", icone: "sino", fn: function () { j.fechar(); Aba.avisoNoCelular({ cliente: Object.assign({}, resumo, c) }); } });
      j.acoes(acoes);
    }).catch(function (e) { P.toast(e.message, "erro"); });
  }

  function apagar(c) {
    P.confirmar("Apagar os dados de " + c.nome + "?", "Use quando o cliente pedir (LGPD). O cadastro some para sempre; os atendimentos continuam no financeiro, sem o nome ligado ao cadastro.", "Apagar para sempre", true).then(function (ok) {
      if (!ok) return;
      api({ acao: "apagar", id: c.id }).then(function () { P.toast("Dados apagados.", "ok"); carregar(); }).catch(function (e) { P.toast(e.message, "erro"); });
    });
  }

  Aba.ficha = ficha;
})();
