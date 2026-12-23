'use server'

import db from '@/lib/db'
import { exigirSessao, exigirPerfil } from '@/lib/session'
import { registrarAuditoria } from '@/lib/auditoria'
import { gerarCodigoProduto, verificarNomeProduto, mensagemConflitoProduto } from '@/lib/catalogo-cadastro.mjs'
import { normalizarNomeProduto } from '@/lib/catalogo.mjs'
import { revalidatePath } from 'next/cache'
import type { SessaoAtual } from '@/lib/session'

export interface ItemFichaTecnica {
  id?: number
  tipo_item: 'Filamento' | 'Insumo'
  item_id: number
  item_nome: string
  unidade: string
  quantidade_por_unidade: number
  custo_unitario: number
}

export interface ProdutoVersaoHistorico {
  id: number
  versao: number
  preco_base_unitario: number
  tempo_impressao_horas_unidade: number
  observacoes: string | null
  impressora_preferida_nome: string | null
  diametro_bico_mm: number | null
  altura_camada_mm: number | null
  unidades_por_placa: number | null
  perfil_fatiamento: string | null
  placa_referencia: string | null
  ativa: number
  criado_em: string
}

export interface ProdutoCatalogo {
  arquivo_3mf_id?: number | null
  capa_produto_id?: number | null
  id: number
  codigo: string
  nome: string
  categoria: string | null
  descricao: string | null
  versao_id: number | null
  versao: number | null
  preco_base_unitario: number
  tempo_impressao_horas_unidade: number
  observacoes_versao: string | null
  impressora_preferida_id: number | null
  impressora_preferida_nome: string | null
  diametro_bico_mm: number | null
  altura_camada_mm: number | null
  unidades_por_placa: number | null
  perfil_fatiamento: string | null
  placa_referencia: string | null
  total_versoes: number
  total_pedidos: number
  unidades_vendidas: number
  preco_medio_vendido: number
  tempo_real_medio_unidade: number
  pedidos_com_falha: number
  estoque_acabado_disponivel: number
  estoque_acabado_reservado: number
  itens: ItemFichaTecnica[]
  checklist: Array<{ id: number; etapa: 'Produção' | 'Qualidade'; texto: string; ordem: number }>
  versoes: ProdutoVersaoHistorico[]
}

export interface CatalogoDados {
  produtos: ProdutoCatalogo[]
  impressoras: Array<{ id: number; nome: string; modelo: string | null; bico_atual: string | null }>
  materiais: Array<{
    tipo_item: 'Filamento' | 'Insumo'
    item_id: number
    nome: string
    unidade: string
    custo_unitario: number
  }>
}

export interface ProdutoCatalogoInput {
  nome: string
  categoria: string
  descricao: string
  precoBaseUnitario: number
  tempoImpressaoHorasUnidade: number
  observacoesVersao: string
  impressoraPreferidaId: number | null
  diametroBicoMm: number | null
  alturaCamadaMm: number | null
  unidadesPorPlaca: number | null
  perfilFatiamento: string
  placaReferencia: string
  itens: Array<{ tipoItem: 'Filamento' | 'Insumo'; itemId: number; quantidadePorUnidade: number }>
}

type ActionResult = { success: boolean; message: string }

export async function getCatalogoDados(): Promise<CatalogoDados> {
  const sessao = await exigirSessao()
  const TENANT_ID = sessao.tenantId

  const produtos = db.prepare(`
    SELECT pc.id, pc.codigo, pc.nome, pc.categoria, pc.descricao,
      (SELECT cp.id FROM pedido_capas_bambu cp WHERE cp.tenant_id=pc.tenant_id
        AND cp.produto_id=pc.id AND cp.produto_versao_id=pv.id ORDER BY cp.id DESC LIMIT 1) AS capa_produto_id,
      (SELECT a.id FROM arquivos_producao a WHERE a.tenant_id = pc.tenant_id
        AND a.produto_id = pc.id AND a.produto_versao_id = pv.id
        AND a.ativo = 1 AND a.extensao = '.3mf' ORDER BY a.id DESC LIMIT 1) AS arquivo_3mf_id,
      pv.id AS versao_id, pv.versao,
      COALESCE(pv.preco_base_unitario, 0) AS preco_base_unitario,
      COALESCE(pv.tempo_impressao_horas_unidade, 0) AS tempo_impressao_horas_unidade,
      pv.observacoes AS observacoes_versao,
      pv.impressora_preferida_id, imp.nome AS impressora_preferida_nome,
      pv.diametro_bico_mm, pv.altura_camada_mm, pv.unidades_por_placa,
      pv.perfil_fatiamento, pv.placa_referencia,
      (SELECT COUNT(*) FROM produto_versoes todas WHERE todas.produto_id = pc.id) AS total_versoes,
      COUNT(DISTINCT p.id) AS total_pedidos,
      COALESCE(SUM(CASE WHEN p.orcamento_status = 'Aprovado' AND p.status != 'Cancelado' THEN p.quantidade ELSE 0 END), 0) AS unidades_vendidas,
      COALESCE(ROUND(AVG(CASE WHEN p.orcamento_status = 'Aprovado' AND p.status != 'Cancelado'
        THEN COALESCE(p.preco_unitario, p.valor_total_cobrado / MAX(p.quantidade, 1)) END), 2), 0) AS preco_medio_vendido,
      COALESCE(ROUND(
        SUM(CASE WHEN p.orcamento_status = 'Aprovado' AND p.status != 'Cancelado' AND p.tempo_real_horas IS NOT NULL THEN p.tempo_real_horas ELSE 0 END) /
        NULLIF(SUM(CASE WHEN p.orcamento_status = 'Aprovado' AND p.status != 'Cancelado' AND p.tempo_real_horas IS NOT NULL THEN p.quantidade ELSE 0 END), 0)
      , 2), 0) AS tempo_real_medio_unidade,
      COUNT(DISTINCT CASE WHEN p.orcamento_status = 'Aprovado' AND p.status != 'Cancelado' AND p.falhas_impressao > 0 THEN p.id END) AS pedidos_com_falha
      , COALESCE((SELECT SUM(saldo.disponivel) FROM (
          SELECT l.id,
            COALESCE(SUM(CASE m.tipo WHEN 'Entrada' THEN m.quantidade WHEN 'Devolução' THEN m.quantidade WHEN 'Ajuste entrada' THEN m.quantidade
              WHEN 'Saída' THEN -m.quantidade WHEN 'Perda' THEN -m.quantidade WHEN 'Ajuste saída' THEN -m.quantidade ELSE 0 END), 0) -
            COALESCE((SELECT SUM(r.quantidade_reservada - r.quantidade_saida) FROM reservas_produtos_acabados r
              WHERE r.lote_id = l.id AND r.tenant_id = l.tenant_id AND r.liberada_em IS NULL), 0) AS disponivel
          FROM lotes_produtos_acabados l LEFT JOIN movimentos_produtos_acabados m ON m.lote_id = l.id
          WHERE l.produto_id = pc.id AND l.tenant_id = pc.tenant_id GROUP BY l.id
        ) saldo), 0) AS estoque_acabado_disponivel
      , COALESCE((SELECT SUM(r.quantidade_reservada - r.quantidade_saida)
          FROM reservas_produtos_acabados r JOIN lotes_produtos_acabados l ON l.id = r.lote_id
          WHERE l.produto_id = pc.id AND r.tenant_id = pc.tenant_id AND r.liberada_em IS NULL), 0) AS estoque_acabado_reservado
    FROM produtos_catalogo pc
    LEFT JOIN produto_versoes pv ON pv.produto_id = pc.id AND pv.ativa = 1
    LEFT JOIN impressoras imp ON imp.id = pv.impressora_preferida_id AND imp.tenant_id = pc.tenant_id
    LEFT JOIN pedidos p ON p.produto_id = pc.id AND p.tenant_id = pc.tenant_id
    WHERE pc.tenant_id = ? AND pc.ativo = 1
    GROUP BY pc.id, pv.id
    ORDER BY pc.nome
  `).all(TENANT_ID) as Array<Omit<ProdutoCatalogo, 'itens' | 'checklist' | 'versoes'>>

  const buscarItens = db.prepare(`
    SELECT pvi.id, pvi.tipo_item, pvi.item_id, pvi.quantidade_por_unidade,
      CASE pvi.tipo_item WHEN 'Filamento' THEN
        COALESCE((SELECT f.material || ' ' || f.cor FROM filamentos f WHERE f.id = pvi.item_id), 'Filamento removido')
      ELSE COALESCE((SELECT i.nome FROM insumos i WHERE i.id = pvi.item_id), 'Insumo removido') END AS item_nome,
      CASE pvi.tipo_item WHEN 'Filamento' THEN 'g'
      ELSE COALESCE((SELECT i.unidade FROM insumos i WHERE i.id = pvi.item_id), 'unid') END AS unidade,
      CASE pvi.tipo_item WHEN 'Filamento' THEN COALESCE((
        SELECT f.preco_rolo / f.peso_rolo_gramas FROM filamentos f WHERE f.id = pvi.item_id
      ), 0) ELSE COALESCE((SELECT i.custo_unitario FROM insumos i WHERE i.id = pvi.item_id), 0) END AS custo_unitario
    FROM produto_versao_itens pvi WHERE pvi.versao_id = ? ORDER BY pvi.tipo_item, pvi.id
  `)
  const buscarChecklist = db.prepare(`SELECT id, etapa, texto, ordem
    FROM produto_checklist_itens WHERE tenant_id = ? AND produto_id = ? AND ativo = 1
    ORDER BY CASE etapa WHEN 'Produção' THEN 0 ELSE 1 END, ordem, id`)
  const buscarVersoes = db.prepare(`
    SELECT pv.id, pv.versao, pv.preco_base_unitario, pv.tempo_impressao_horas_unidade,
      pv.observacoes, imp.nome AS impressora_preferida_nome, pv.diametro_bico_mm,
      pv.altura_camada_mm, pv.unidades_por_placa, pv.perfil_fatiamento,
      pv.placa_referencia, pv.ativa, pv.criado_em
    FROM produto_versoes pv
    LEFT JOIN impressoras imp ON imp.id = pv.impressora_preferida_id
    WHERE pv.produto_id = ?
    ORDER BY pv.versao DESC
  `)

  const materiais = db.prepare(`
    SELECT 'Filamento' AS tipo_item, id AS item_id, material || ' ' || cor AS nome,
      'g' AS unidade, preco_rolo / peso_rolo_gramas AS custo_unitario
    FROM filamentos WHERE tenant_id = ? AND ativo = 1
    UNION ALL
    SELECT 'Insumo', id, nome, unidade, custo_unitario
    FROM insumos WHERE tenant_id = ? AND ativo = 1
    ORDER BY tipo_item, nome
  `).all(TENANT_ID, TENANT_ID) as CatalogoDados['materiais']

  const impressoras = db.prepare(`SELECT id, nome, modelo, bico_atual FROM impressoras
    WHERE tenant_id = ? AND ativo = 1 ORDER BY nome`).all(TENANT_ID) as CatalogoDados['impressoras']

  return {
    produtos: produtos.map(produto => ({
      ...produto,
      itens: produto.versao_id ? buscarItens.all(produto.versao_id) as ItemFichaTecnica[] : [],
      checklist: buscarChecklist.all(TENANT_ID, produto.id) as ProdutoCatalogo['checklist'],
      versoes: buscarVersoes.all(produto.id) as ProdutoVersaoHistorico[],
    })),
    materiais,
    impressoras,
  }
}

export async function salvarProdutoCatalogo(id: number | null, data: ProdutoCatalogoInput): Promise<ActionResult> {
  const sessao = await exigirPerfil(['admin', 'operador'])
  const resultado = gravarProduto(sessao, id, data)
  if (resultado.success) atualizarCatalogo()
  return resultado
}

function atualizarCatalogo() {
  for (const rota of ['/', '/produtos', '/orcamentos']) revalidatePath(rota)
}

export interface PecaImportada {
  nome: string
  categoria: string
  segundos: number
  cores: { itemId: number; gramas: number }[]
}

export async function importarPecas(pecas: PecaImportada[]): Promise<ActionResult> {
  const sessao = await exigirPerfil(['admin', 'operador'])
  if (!Array.isArray(pecas) || !pecas.length || pecas.length > 30) {
    return { success: false, message: 'Selecione de 1 a 30 peças.' }
  }
  let mensagem = 'Não foi possível importar as peças.'
  try {
    db.transaction(() => {
      for (const [i, peca] of pecas.entries()) {
        mensagem = `Revise a peça ${i + 1} e os materiais de cada cor.`
        if (!Number.isFinite(peca.segundos) || peca.segundos <= 0 ||
            !Array.isArray(peca.cores) || !peca.cores.length || peca.cores.length > 100) throw new Error()
        const consumo = new Map<number, number>()
        for (const { itemId, gramas } of peca.cores) {
          if (!Number.isFinite(gramas) || gramas <= 0) throw new Error()
          consumo.set(itemId, (consumo.get(itemId) ?? 0) + gramas)
        }
        const resultado = gravarProduto(sessao, null, {
          nome: peca.nome, categoria: peca.categoria, descricao: '', precoBaseUnitario: 0,
          tempoImpressaoHorasUnidade: peca.segundos / 3600,
          observacoesVersao: 'Tempo e consumo totais do arquivo fatiado. Preço a definir.',
          impressoraPreferidaId: null, diametroBicoMm: null, alturaCamadaMm: null,
          unidadesPorPlaca: null, perfilFatiamento: '', placaReferencia: '',
          itens: Array.from(consumo, ([itemId, quantidadePorUnidade]) =>
            ({ tipoItem: 'Filamento', itemId, quantidadePorUnidade })),
        })
        if (!resultado.success) {
          mensagem = `${peca.nome} — ${resultado.message}`
          throw new Error()
        }
      }
    }).immediate()
  } catch {
    return { success: false, message: mensagem }
  }
  atualizarCatalogo()
  return { success: true, message: `Peças criadas no catálogo: ${pecas.length}. Simule os preços em Orçamentos.` }
}

function gravarProduto(sessao: SessaoAtual, id: number | null, data: ProdutoCatalogoInput): ActionResult {
  const TENANT_ID = sessao.tenantId
  const USUARIO_ID = sessao.usuarioId

  try {
    const nome = data.nome.trim()
    const nomeChave = normalizarNomeProduto(nome)
    if (!nome || nome.length > 160) return { success: false, message: 'Informe um nome de produto válido.' }
    if (!nomeChave) return { success: false, message: 'Nome de produto inválido.' }
    if (data.categoria.length > 80 || data.descricao.length > 1000 || data.observacoesVersao.length > 1000 ||
        data.perfilFatiamento.length > 160 || data.placaReferencia.length > 120) {
      return { success: false, message: 'Categoria, descrição ou observações muito longas.' }
    }
    if (!Number.isFinite(data.precoBaseUnitario) || data.precoBaseUnitario < 0 || data.precoBaseUnitario > 1_000_000 ||
        !Number.isFinite(data.tempoImpressaoHorasUnidade) || data.tempoImpressaoHorasUnidade < 0 || data.tempoImpressaoHorasUnidade > 10_000) {
      return { success: false, message: 'Preço ou tempo de impressão inválido.' }
    }
    if ((data.impressoraPreferidaId !== null && (!Number.isSafeInteger(data.impressoraPreferidaId) || data.impressoraPreferidaId <= 0)) ||
        (data.diametroBicoMm !== null && (!Number.isFinite(data.diametroBicoMm) || data.diametroBicoMm <= 0 || data.diametroBicoMm > 2)) ||
        (data.alturaCamadaMm !== null && (!Number.isFinite(data.alturaCamadaMm) || data.alturaCamadaMm <= 0 || data.alturaCamadaMm > 1)) ||
        (data.unidadesPorPlaca !== null && (!Number.isSafeInteger(data.unidadesPorPlaca) || data.unidadesPorPlaca <= 0 || data.unidadesPorPlaca > 100_000))) {
      return { success: false, message: 'Revise a impressora, o bico, a camada e a capacidade por placa.' }
    }
    if (!Array.isArray(data.itens) || data.itens.length > 30) return { success: false, message: 'Ficha técnica inválida.' }
    const unicos = new Set<string>()
    for (const item of data.itens) {
      const chave = `${item.tipoItem}-${item.itemId}`
      if (!['Filamento', 'Insumo'].includes(item.tipoItem) || !Number.isSafeInteger(item.itemId) || item.itemId <= 0 ||
          !Number.isFinite(item.quantidadePorUnidade) || item.quantidadePorUnidade <= 0 || item.quantidadePorUnidade > 1_000_000 || unicos.has(chave)) {
        return { success: false, message: 'Há materiais duplicados ou com quantidade inválida.' }
      }
      unicos.add(chave)
    }

    let produtoId = id
    let versao = 1
    const salvar = db.transaction(() => {
      verificarNomeProduto(db, TENANT_ID, nomeChave, id)
      if (data.impressoraPreferidaId !== null && !db.prepare(`SELECT 1 FROM impressoras
        WHERE id = ? AND tenant_id = ? AND ativo = 1`).get(data.impressoraPreferidaId, TENANT_ID)) {
        throw new Error('IMPRESSORA_INVALIDA')
      }
      for (const item of data.itens) {
        const tabela = item.tipoItem === 'Filamento' ? 'filamentos' : 'insumos'
        if (!db.prepare(`SELECT 1 FROM ${tabela} WHERE id = ? AND tenant_id = ? AND ativo = 1`).get(item.itemId, TENANT_ID)) {
          throw new Error('ITEM_INVALIDO')
        }
      }
      if (id === null) {
        const codigo = gerarCodigoProduto(db, TENANT_ID)
        const result = db.prepare(`INSERT INTO produtos_catalogo
          (tenant_id, usuario_id, codigo, nome, nome_chave, categoria, descricao)
          VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(TENANT_ID, USUARIO_ID, codigo, nome, nomeChave,
            data.categoria.trim() || null, data.descricao.trim() || null)
        produtoId = Number(result.lastInsertRowid)
      } else {
        const atual = db.prepare(`SELECT COALESCE(MAX(pv.versao), 0) AS ultima
          FROM produtos_catalogo pc LEFT JOIN produto_versoes pv ON pv.produto_id = pc.id
          WHERE pc.id = ? AND pc.tenant_id = ? AND pc.ativo = 1`).get(id, TENANT_ID) as { ultima: number } | undefined
        if (!atual) throw new Error('NOT_FOUND')
        versao = atual.ultima + 1
        db.prepare(`UPDATE produtos_catalogo SET nome = ?, nome_chave = ?, categoria = ?, descricao = ?
          WHERE id = ? AND tenant_id = ?`).run(nome, nomeChave, data.categoria.trim() || null,
            data.descricao.trim() || null, id, TENANT_ID)
        db.prepare('UPDATE produto_versoes SET ativa = 0 WHERE produto_id = ? AND ativa = 1').run(id)
      }
      const versaoResult = db.prepare(`INSERT INTO produto_versoes
        (produto_id, versao, preco_base_unitario, tempo_impressao_horas_unidade, observacoes,
          impressora_preferida_id, diametro_bico_mm, altura_camada_mm, unidades_por_placa,
          perfil_fatiamento, placa_referencia)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(produtoId, versao, data.precoBaseUnitario, data.tempoImpressaoHorasUnidade,
          data.observacoesVersao.trim() || null, data.impressoraPreferidaId,
          data.diametroBicoMm, data.alturaCamadaMm, data.unidadesPorPlaca,
          data.perfilFatiamento.trim() || null, data.placaReferencia.trim() || null)
      const versaoId = Number(versaoResult.lastInsertRowid)
      const inserirItem = db.prepare(`INSERT INTO produto_versao_itens
        (versao_id, tipo_item, item_id, quantidade_por_unidade) VALUES (?, ?, ?, ?)`)
      for (const item of data.itens) inserirItem.run(versaoId, item.tipoItem, item.itemId, item.quantidadePorUnidade)
      registrarAuditoria(db, { tenantId: sessao.tenantId, usuarioId: sessao.usuarioId, entidade: 'ProdutoCatalogo', entidadeId: produtoId,
        acao: id ? 'NOVA_VERSAO' : 'CRIAR', descricao: `${nome} · versão ${versao}` })
    })
    salvar.immediate()
    return { success: true, message: id ? `Nova versão ${versao} da ficha salva.` : 'Produto e ficha técnica cadastrados.' }
  } catch (error) {
    if (error instanceof Error && error.message === 'NOT_FOUND') return { success: false, message: 'Produto não encontrado.' }
    if (error instanceof Error && error.message === 'ITEM_INVALIDO') return { success: false, message: 'Um material da ficha não está mais disponível.' }
    if (error instanceof Error && error.message === 'IMPRESSORA_INVALIDA') return { success: false, message: 'A impressora preferida não está disponível.' }
    const conflito = mensagemConflitoProduto(error)
    if (conflito) return { success: false, message: conflito }
    console.error('[salvarProdutoCatalogo]', error)
    return { success: false, message: 'Erro interno ao salvar a ficha técnica.' }
  }
}

export async function arquivarProdutoCatalogo(id: number): Promise<ActionResult> {
  const sessao = await exigirPerfil(['admin', 'operador'])
  const TENANT_ID = sessao.tenantId

  if (!Number.isSafeInteger(id) || id <= 0) return { success: false, message: 'Produto inválido.' }
  const result = db.prepare('UPDATE produtos_catalogo SET ativo = 0 WHERE id = ? AND tenant_id = ? AND ativo = 1')
    .run(id, TENANT_ID)
  if (result.changes !== 1) return { success: false, message: 'Produto não encontrado.' }
  registrarAuditoria(db, { tenantId: sessao.tenantId, usuarioId: sessao.usuarioId, entidade: 'ProdutoCatalogo', entidadeId: id, acao: 'ARQUIVAR', descricao: 'Ficha arquivada' })
  revalidatePath('/produtos')
  return { success: true, message: 'Produto arquivado; vendas e versões anteriores foram preservadas.' }
}

export async function restaurarVersaoProduto(produtoId: number, versaoId: number): Promise<ActionResult> {
  const sessao = await exigirPerfil(['admin', 'operador'])
  const TENANT_ID = sessao.tenantId

  if (!Number.isSafeInteger(produtoId) || produtoId <= 0 || !Number.isSafeInteger(versaoId) || versaoId <= 0) {
    return { success: false, message: 'Produto ou versão inválida.' }
  }
  try {
    let origemVersao = 0
    let novaVersao = 0
    const restaurar = db.transaction(() => {
      const origem = db.prepare(`
        SELECT pv.* FROM produto_versoes pv
        JOIN produtos_catalogo pc ON pc.id = pv.produto_id
        WHERE pv.id = ? AND pv.produto_id = ? AND pc.tenant_id = ? AND pc.ativo = 1
      `).get(versaoId, produtoId, TENANT_ID) as {
        id: number; versao: number; preco_base_unitario: number; tempo_impressao_horas_unidade: number
        observacoes: string | null; impressora_preferida_id: number | null; diametro_bico_mm: number | null
        altura_camada_mm: number | null; unidades_por_placa: number | null
        perfil_fatiamento: string | null; placa_referencia: string | null
      } | undefined
      if (!origem) throw new Error('NOT_FOUND')
      origemVersao = origem.versao
      novaVersao = (db.prepare('SELECT COALESCE(MAX(versao), 0) + 1 AS valor FROM produto_versoes WHERE produto_id = ?')
        .get(produtoId) as { valor: number }).valor
      db.prepare('UPDATE produto_versoes SET ativa = 0 WHERE produto_id = ? AND ativa = 1').run(produtoId)
      const nova = db.prepare(`INSERT INTO produto_versoes (
          produto_id, versao, preco_base_unitario, tempo_impressao_horas_unidade, observacoes,
          impressora_preferida_id, diametro_bico_mm, altura_camada_mm, unidades_por_placa,
          perfil_fatiamento, placa_referencia
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(produtoId, novaVersao, origem.preco_base_unitario, origem.tempo_impressao_horas_unidade,
        origem.observacoes, origem.impressora_preferida_id, origem.diametro_bico_mm,
        origem.altura_camada_mm, origem.unidades_por_placa, origem.perfil_fatiamento, origem.placa_referencia)
      db.prepare(`INSERT INTO produto_versao_itens (versao_id, tipo_item, item_id, quantidade_por_unidade)
        SELECT ?, tipo_item, item_id, quantidade_por_unidade FROM produto_versao_itens WHERE versao_id = ?`
      ).run(Number(nova.lastInsertRowid), origem.id)
      registrarAuditoria(db, { tenantId: sessao.tenantId, usuarioId: sessao.usuarioId, entidade: 'ProdutoCatalogo', entidadeId: produtoId, acao: 'RESTAURAR_VERSAO',
        descricao: `Versão ${origemVersao} restaurada como versão ${novaVersao}` })
    })
    restaurar.immediate()
    revalidatePath('/produtos')
    revalidatePath('/producao')
    return { success: true, message: `Versão ${origemVersao} restaurada como nova versão ${novaVersao}.` }
  } catch (error) {
    if (error instanceof Error && error.message === 'NOT_FOUND') return { success: false, message: 'Versão não encontrada.' }
    console.error('[restaurarVersaoProduto]', error)
    return { success: false, message: 'Erro interno ao restaurar a versão.' }
  }
}
