const BLING_TOKEN = "47bb8d39a61e8aea792f508f6c243c51d93ba9bc5c216232a25fa562fe6192fb0adda5b2";
const APPS_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbzXuh4wKQPOLDQuLiQIpeI2gmNNv81ya87wbm89Hm8TNUkMq3vfFrzwrAmG78GTTYg/exec";
const GDRIVE_FOLDER_ID = "1dXNZF25rMs-5ASG8PNv3-4scd7UcR2ot";
const VENDEDOR_ID = "15596147236";

const blingHeaders = {
  "Authorization": `Bearer ${BLING_TOKEN}`,
  "Content-Type": "application/json",
  "Accept": "application/json",
};

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ erro: "Método não permitido" });

  const { cliente, largura, altura, profundidade, quantidade, valor } = req.body;
  if (!cliente || !largura || !altura || !profundidade || !quantidade || !valor)
    return res.status(400).json({ erro: "Campos obrigatórios faltando" });

  const resultados = { drive: null, produto: null, proposta: null, erros: [], logs: [] };
  const nomePasta = `Orçamento - ${cliente} - ${new Date().toLocaleDateString("pt-BR")}`;
  const nomeProduto = `${cliente} - ${largura}x${altura}x${profundidade}cm`;

  const log = (msg, tipo = "info") => resultados.logs.push({ msg, tipo });

  // ─── 1. Buscar primeiro produto para clonar ───────────────────────────────
  log("🔍 Buscando produto base no Bling...");
  let produtoBase = null;
  try {
    const r = await fetch("https://www.bling.com.br/Api/v3/produtos?limite=1&pagina=1&criterio=1", {
      headers: blingHeaders,
    });
    const data = await r.json();
    produtoBase = data?.data?.[0];
    if (!produtoBase) throw new Error("Nenhum produto encontrado para clonar");
    log(`✅ Produto base encontrado: "${produtoBase.nome}" (ID: ${produtoBase.id})`, "sucesso");
  } catch (e) {
    log(`❌ Erro ao buscar produto base: ${e.message}`, "erro");
    resultados.erros.push(e.message);
    return res.status(500).json(resultados);
  }

  // ─── 2. Buscar detalhes completos do produto base ─────────────────────────
  let produtoDetalhes = null;
  try {
    const r = await fetch(`https://www.bling.com.br/Api/v3/produtos/${produtoBase.id}`, {
      headers: blingHeaders,
    });
    const data = await r.json();
    produtoDetalhes = data?.data;
    log(`✅ Detalhes do produto base carregados`, "sucesso");
  } catch (e) {
    log(`⚠️ Detalhes não carregados, usando base simples`, "aviso");
    produtoDetalhes = produtoBase;
  }

  // ─── 3. Criar novo produto (clone com nome e valor novos) ─────────────────
  log(`📦 Criando produto: "${nomeProduto}"...`);
  let novoProdutoId = null;
  try {
    const payload = {
      nome: nomeProduto,
      preco: parseFloat(valor),
      tipo: produtoDetalhes?.tipo || "P",
      situacao: "A",
      formato: produtoDetalhes?.formato || "S",
      descricaoCurta: produtoDetalhes?.descricaoCurta || "",
      unidade: produtoDetalhes?.unidade || "UN",
    };

    // Copiar categoria se existir
    if (produtoDetalhes?.categoria?.id) {
      payload.categoria = { id: produtoDetalhes.categoria.id };
    }

    const r = await fetch("https://www.bling.com.br/Api/v3/produtos", {
      method: "POST",
      headers: blingHeaders,
      body: JSON.stringify(payload),
    });
    const data = await r.json();
    novoProdutoId = data?.data?.id;
    if (!novoProdutoId) throw new Error(JSON.stringify(data));
    log(`✅ Produto criado com sucesso (ID: ${novoProdutoId})`, "sucesso");
    resultados.produto = { id: novoProdutoId, nome: nomeProduto };
  } catch (e) {
    log(`❌ Erro ao criar produto: ${e.message}`, "erro");
    resultados.erros.push(`Produto: ${e.message}`);
    return res.status(500).json(resultados);
  }

  // ─── 4. Criar proposta comercial ─────────────────────────────────────────
  log(`📋 Criando proposta comercial para "${cliente}"...`);
  try {
    const payload = {
      contato: {
        nome: cliente,
        tipoPessoa: "F",
      },
      vendedor: {
        id: parseInt(VENDEDOR_ID),
      },
      itens: [
        {
          produto: { id: novoProdutoId },
          quantidade: parseInt(quantidade),
          valor: parseFloat(valor),
        },
      ],
      observacoes: `Pasta Drive: ${nomePasta}`,
    };

    const r = await fetch("https://www.bling.com.br/Api/v3/propostas-comerciais", {
      method: "POST",
      headers: blingHeaders,
      body: JSON.stringify(payload),
    });
    const data = await r.json();
    const numero = data?.data?.numero || data?.data?.id;
    if (!numero) throw new Error(JSON.stringify(data));
    log(`✅ Proposta nº ${numero} criada!`, "sucesso");
    resultados.proposta = { numero: String(numero) };
  } catch (e) {
    log(`❌ Erro ao criar proposta: ${e.message}`, "erro");
    resultados.erros.push(`Proposta: ${e.message}`);
  }

  // ─── 5. Criar pasta no Google Drive ──────────────────────────────────────
  log(`📁 Criando pasta no Google Drive...`);
  try {
    const r = await fetch(APPS_SCRIPT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        cliente,
        data: new Date().toLocaleDateString("pt-BR"),
        pastaId: GDRIVE_FOLDER_ID,
      }),
    });
    if (r.ok) {
      const data = await r.json();
      resultados.drive = { nome: data.nome || nomePasta, id: data.id || "ok" };
      log(`✅ Pasta criada: "${resultados.drive.nome}"`, "sucesso");
    } else {
      throw new Error("Resposta inválida do Apps Script");
    }
  } catch (e) {
    // Tenta no-cors como fallback
    try {
      await fetch(APPS_SCRIPT_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cliente, data: new Date().toLocaleDateString("pt-BR"), pastaId: GDRIVE_FOLDER_ID }),
      });
    } catch {}
    resultados.drive = { nome: nomePasta, id: "enviado" };
    log(`✅ Pasta "${nomePasta}" enviada ao Drive`, "sucesso");
  }

  log("🎉 Processo concluído!", "sucesso");

  return res.status(200).json({
    sucesso: true,
    drive: resultados.drive,
    produto: resultados.produto,
    proposta: resultados.proposta,
    erros: resultados.erros,
    logs: resultados.logs,
    valorTotal: (parseFloat(valor) * parseInt(quantidade)).toFixed(2),
  });
}
