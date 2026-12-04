// Preço de cada serviço no momento do agendamento.
// A tabela servicos_precos é a fonte: se o dono já cadastrou o preço, ele vale.
// Se não, usa o preço que o site mostrou ao cliente e já cadastra esse preço na tabela.
const { rest } = require("./supabase");

// "45,00" -> 45 ; "1.250,00" -> 1250 ; texto sem número -> null
function valorDoTexto(v) {
  let t = String(v == null ? "" : v).replace(/[^\d,.]/g, "");
  if (!t) return null;
  t = t.replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".");
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n <= 100000 ? Math.round(n * 100) / 100 : null;
}

async function precoDoServico(barbeariaId, nome, precoDoSite) {
  if (!nome) return null;
  const cadastrado = await rest(`servicos_precos?barbearia_id=eq.${barbeariaId}&nome=eq.${encodeURIComponent(nome)}&select=preco`);
  if (cadastrado.length) return Number(cadastrado[0].preco);
  const valor = valorDoTexto(precoDoSite);
  if (valor === null) return null;
  // Cadastra o preço do site; se outra requisição cadastrou antes, não sobrescreve
  await rest("servicos_precos?on_conflict=barbearia_id,nome", {
    metodo: "POST",
    prefer: "resolution=ignore-duplicates,return=minimal",
    corpo: { barbearia_id: barbeariaId, nome, preco: valor, simulado: false },
  });
  return valor;
}

// Regra de comissão do serviço de um atendimento (fases 52 e 54): a linha da lista de preços do Financeiro (preco, comissao_pct)
// e, no combo, as partes ([{ nome, preco, comissao_pct }]), para a comissão se dividir na proporção do preço de cada parte vendida
// separada (lib/comissao.js, pctDaComissao). É combo quando a linha tem "Combo de" (coluna combo, 2 a 4 nomes) ou quando o nome
// "A + B" não está na lista, mas cada parte está com o nome exato (aí o preço é a soma das partes). Se alguma parte não está na
// lista, vale como serviço comum. null = o nome não está na lista.
async function regraDoServico(barbeariaId, nome) {
  if (!nome) return null;
  const buscar = async (n) => (await rest(`servicos_precos?barbearia_id=eq.${barbeariaId}&nome=eq.${encodeURIComponent(n)}&select=nome,preco,comissao_pct,combo,comissao_base`))[0] || null;
  const linha = await buscar(nome);
  let nomes = null;
  if (linha && Array.isArray(linha.combo) && linha.combo.length >= 2) nomes = linha.combo;
  else if (!linha && nome.includes(" + ")) nomes = nome.split(" + ").map((s) => s.trim()).filter(Boolean);
  if (!nomes || nomes.length < 2) return linha;
  const partes = await Promise.all(nomes.map(buscar));
  if (partes.some((p) => !p)) return linha;
  const soma = Math.round(partes.reduce((t, p) => t + (Number(p.preco) || 0), 0) * 100) / 100;
  return { ...(linha || { nome, preco: soma, comissao_pct: null }), partes: partes.map((p) => ({ nome: p.nome, preco: Number(p.preco) || 0, comissao_pct: p.comissao_pct })) };
}

module.exports = { precoDoServico, valorDoTexto, regraDoServico };
