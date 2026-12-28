'use server'

/**
 * app/actions/pedidos.ts  -  v3
 * Server Actions para o modulo de pedidos (ERP completo).
 * Suporta: multiplos filamentos, insumos, custos detalhados,
 * desconto, frete, data de entrega, recebimentos e dashboard stats.
 */

import db from '@/lib/db'
import { lerKitInterno, substituirMiniaturasKit, validarMiniaturasKit, type ItemKitInterno } from '@/lib/miniaturas-kit.mjs'
import { vendasFinalizadasMes } from '@/lib/fechamento-mensal.mjs'
import { exigirPerfil, exigirSessao } from '@/lib/session'
import { finalizarPedidoNoBanco, mensagemErroFechamento } from '@/lib/fechamento-pedido.mjs'
import { iniciarProducaoPedidoNoBanco, mensagemErroInicioProducao } from '@/lib/inicio-producao.mjs'
import { calcularSugestaoReposicao, CONSULTA_ITENS_REPOSICAO } from '@/lib/estoque.mjs'
import { registrarAuditoria } from '@/lib/auditoria'
import { liberarOuDevolverPedidoEstoqueNoBanco, reservarProdutosAcabadosParaPedidoNoBanco } from '@/lib/producao-estoque.mjs'
import {
  aplicarPisoHistorico,
  arredondarMoeda,
  calcularPrecoPlanilha,
  calcularValorVenda,
  calcularKit,
  normalizarChaveTexto,
  TIPOS_PEDIDO,
} from '@/lib/orcamento.mjs'
import { revalidatePath } from 'next/cache'
import {
  DIMENSIONAMENTO_PLATES_AUTOMATICO,
  DIMENSIONAMENTO_PLATES_MANUAL,
  MODO_CALCULO_PLATES,
  MODO_CALCULO_TRADICIONAL,
  obterPlatesPedidoNoBanco,
  agruparImpressaoPorPeca,
  substituirPlatesPedidoNoBanco,
  validarEDimensionarPlatesAutomaticamente,
  validarEAgruparPlates,
} from '@/lib/orcamento-plates.mjs'

function buscarProdutoCatalogo(tenantId: number, nome: string): { produtoId: number; produtoVersaoId: number | null } | null {
  const produto = db.prepare(`SELECT pc.id,
      (SELECT pv.id FROM produto_versoes pv
        WHERE pv.produto_id = pc.id AND pv.ativa = 1
        ORDER BY pv.versao DESC LIMIT 1) AS versao_id
    FROM produtos_catalogo pc
    WHERE pc.tenant_id = ? AND pc.ativo = 1
      AND (pc.nome_chave = ? OR pc.nome = ? COLLATE NOCASE)
    LIMIT 1`).get(tenantId, normalizarChaveTexto(nome), nome.trim()) as { id: number; versao_id: number | null } | undefined
  return produto ? { produtoId: produto.id, produtoVersaoId: produto.versao_id } : null
}

function buscarReferenciaProdutoAcabado(
  tenantId: number,
  produtoVersaoId: number,
  quantidade: number,
  pedidoIgnoradoId = -1,
): { produtoId: number; produtoVersaoId: number; nome: string; custoTotal: number; precoBase: number } | null {
  const lotes = db.prepare(`WITH saldos AS (
      SELECT l.id, l.produto_id, l.produto_versao_id,
        l.fabricado_em,
        COALESCE(SUM(CASE m.tipo WHEN 'Entrada' THEN m.quantidade WHEN 'Devolução' THEN m.quantidade WHEN 'Ajuste entrada' THEN m.quantidade
          WHEN 'Saída' THEN -m.quantidade WHEN 'Perda' THEN -m.quantidade WHEN 'Ajuste saída' THEN -m.quantidade ELSE 0 END), 0) -
        COALESCE((SELECT SUM(r.quantidade_reservada - r.quantidade_saida) FROM reservas_produtos_acabados r
          WHERE r.lote_id = l.id AND r.tenant_id = l.tenant_id AND r.liberada_em IS NULL AND r.pedido_id <> ?), 0) AS disponivel,
        COALESCE(SUM(CASE m.tipo WHEN 'Entrada' THEN m.quantidade WHEN 'Devolução' THEN m.quantidade WHEN 'Ajuste entrada' THEN m.quantidade
          WHEN 'Saída' THEN -m.quantidade WHEN 'Perda' THEN -m.quantidade WHEN 'Ajuste saída' THEN -m.quantidade ELSE 0 END), 0) AS saldo_fisico,
        COALESCE(SUM(CASE m.tipo WHEN 'Entrada' THEN m.custo_total_centavos WHEN 'Devolução' THEN m.custo_total_centavos
          WHEN 'Ajuste entrada' THEN m.custo_total_centavos WHEN 'Saída' THEN -m.custo_total_centavos
          WHEN 'Perda' THEN -m.custo_total_centavos WHEN 'Ajuste saída' THEN -m.custo_total_centavos ELSE 0 END), 0) AS saldo_custo_centavos
      FROM lotes_produtos_acabados l LEFT JOIN movimentos_produtos_acabados m
        ON m.lote_id = l.id AND m.tenant_id = l.tenant_id
      WHERE l.tenant_id = ? AND l.produto_versao_id = ? GROUP BY l.id
    ) SELECT pc.id AS produto_id, pv.id AS produto_versao_id, pc.nome, pv.preco_base_unitario,
      s.disponivel, CASE WHEN s.saldo_fisico > 0 THEN s.saldo_custo_centavos / 100.0 / s.saldo_fisico ELSE 0 END AS custo_unitario
    FROM saldos s JOIN produtos_catalogo pc ON pc.id = s.produto_id AND pc.tenant_id = ?
    JOIN produto_versoes pv ON pv.id = s.produto_versao_id AND pv.produto_id = pc.id
    WHERE s.disponivel > 0
    ORDER BY s.fabricado_em, s.id`).all(pedidoIgnoradoId, tenantId, produtoVersaoId, tenantId) as {
      produto_id: number; produto_versao_id: number; nome: string; preco_base_unitario: number
      disponivel: number; custo_unitario: number
    }[]
  const referencia = lotes[0]
  if (!referencia) return null
  let restante = quantidade
  let custoTotal = 0
  for (const lote of lotes) {
    const usar = Math.min(restante, Math.floor(lote.disponivel))
    custoTotal += usar * lote.custo_unitario
    restante -= usar
    if (restante === 0) break
  }
  if (restante > 0) return null
  return {
    produtoId: referencia.produto_id,
    produtoVersaoId: referencia.produto_versao_id,
    nome: referencia.nome,
    custoTotal: arredondarMoeda(custoTotal),
    precoBase: referencia.preco_base_unitario,
  }
}

function expirarOrcamentosVencidos(TENANT_ID: number, USUARIO_ID: number) {
  const vencidos = db.prepare(`
    SELECT id FROM pedidos
    WHERE tenant_id = ? AND orcamento_status IN ('Rascunho', 'Enviado')
      AND validade_orcamento IS NOT NULL AND date(validade_orcamento) < date('now')
  `).all(TENANT_ID) as { id: number }[]
  if (vencidos.length === 0) return
  db.transaction(() => {
    const atualizar = db.prepare(`
      UPDATE pedidos SET orcamento_status = 'Expirado'
      WHERE id = ? AND tenant_id = ? AND orcamento_status IN ('Rascunho', 'Enviado')
    `)
    const historico = db.prepare(`
      INSERT INTO historico_pedidos (tenant_id, pedido_id, usuario_id, evento, descricao)
      VALUES (?, ?, ?, 'Status do orçamento', 'Validade encerrada automaticamente')
    `)
    const liberarReserva = db.prepare(`UPDATE reservas_produtos_acabados
      SET liberada_em = COALESCE(liberada_em, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      WHERE pedido_id = ? AND tenant_id = ?`)
    for (const item of vencidos) {
      if (atualizar.run(item.id, TENANT_ID).changes === 1) {
        liberarReserva.run(item.id, TENANT_ID)
        historico.run(TENANT_ID, item.id, USUARIO_ID)
      }
    }
  })()
}

// --- Tipos publicos ---

export interface Cliente {
  id: number
  nome: string
  telefone: string | null
}

export interface Filamento {
  id: number
  material: string
  cor: string
  peso_rolo_gramas: number
  preco_rolo: number
}

export interface ActionResult {
  success: boolean
  message: string
  pedidoId?: number
  valorTotal?: number
}

export interface PedidoResumo {
  foto_capa_id?: number | null
  arquivo_3mf_id?: number | null
  capa_id?: number | null
  capa_produto_id?: number | null
  impressora_id?: number | null
  id: number
  nome_da_peca: string
  cliente_nome: string
  cliente_telefone: string | null
  materiais: string
  peso_total_gramas: number
  tempo_impressao_horas: number
  custo_filamento: number
  custo_insumos: number
  custo_energia: number
  custo_embalagem: number
  valor_reserva_maquina: number
  taxa_operacional: number
  desconto: number
  frete_cobrado: number
  frete_pago: number
  valor_total_cobrado: number
  status: string
  data_pedido: string
  data_entrega: string | null
  total_recebido: number
  numero_orcamento: string | null
  orcamento_status: string
  validade_orcamento: string | null
  vencimento_em: string | null
  parcelas: number
  quantidade: number
  quantidade_produzida: number
  quantidade_entregue: number
  prioridade_producao: 'Normal' | 'Alta' | 'Urgente'
  ordem_fila: number | null
  impressora_nome: string | null
  inicio_previsto: string | null
  fim_previsto: string | null
  lucro_liquido: number
  margem_percentual: number
}

export interface PedidoParaDuplicar {
  impressao_por_peca: number
  composicao_kit: ItemKitInterno[] | null
  origem_id: number
  origem_numero: string | null
  cliente_id: number
  orcamento_status: string
  nome_da_peca: string
  quantidade: number
  tempo_impressao_horas: number
  custo_embalagem: number
  desconto: number
  frete_cobrado: number
  frete_pago: number
  parcelas: number
  sinal_percentual: number
  condicao_pagamento: string | null
  valor_total_original: number
  preco_unitario_original: number
  tipo_venda: string | null
  impressora_id: number | null
  data_entrega: string | null
  validade_orcamento: string | null
  vencimento_em: string | null
  materiais_avulsos_por_unidade: number
  horas_trabalho_ativo: number
  setup_projeto: number
  margem_perdas: number
  modo_calculo: 'Tradicional' | 'Plates'
  plates_dimensionamento: 'Manual' | 'Automatico'
  atendimento_tipo: 'Encomenda' | 'Estoque'
  produto_versao_id: number | null
  materiais: MaterialInput[]
  insumos: InsumoInput[]
  plates: PlateInput[]
}

export interface ReferenciaPreco {
  pedido_id: number
  numero_orcamento: string | null
  cliente_id: number
  nome_da_peca: string
  preco_unitario: number
  data_pedido: string
}

export interface DashboardStats {
  pedidosMes: number
  faturamentoBruto: number
  custosTotais: number
  pedidosFinalizadosMes: number
  pedidosEmProducao: number
  pedidosTotal: number
  totalRecebidoMes: number
  inadimplenciaTotal: number
  lucroLiquido: number
  margemMedia: number
  ticketMedio: number
  estoqueBaixo: number
  orcamentosPendentes: number
  pedidosAtrasados: number
}

// --- Dashboard stats ---

export async function getDashboardStats(): Promise<DashboardStats> {
  const sessao = await exigirSessao()
  const TENANT_ID = sessao.tenantId

  expirarOrcamentosVencidos(TENANT_ID, sessao.usuarioId)
  const pedidosMesRow = db
    .prepare(
      `SELECT COUNT(*) AS pedidos_mes
       FROM pedidos
       WHERE tenant_id = ?
         AND status != 'Cancelado'
         AND orcamento_status = 'Aprovado'
         AND strftime('%Y-%m', data_pedido) = strftime('%Y-%m', 'now')`
    )
    .get(TENANT_ID) as { pedidos_mes: number }

  const financeiroMes = vendasFinalizadasMes(db, TENANT_ID)

  const emProducaoRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM pedidos
       WHERE tenant_id = ? AND orcamento_status = 'Aprovado'
         AND status IN ('Fila', 'Imprimindo', 'Acabamento')`
    )
    .get(TENANT_ID) as { cnt: number }

  const totalRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM pedidos WHERE tenant_id = ?')
    .get(TENANT_ID) as { cnt: number }

  const recebidoMesRow = db
    .prepare(
      `SELECT COALESCE(SUM(r.valor), 0) AS total
       FROM recebimentos r
       WHERE r.tenant_id = ?
         AND r.estornado_em IS NULL
         AND strftime('%Y-%m', r.data_recebimento) = strftime('%Y-%m', 'now')`
    )
    .get(TENANT_ID) as { total: number }

  const inadimplenciaRow = db
    .prepare(
      `SELECT COALESCE(SUM(
         p.valor_total_cobrado -
         COALESCE((SELECT SUM(r.valor) FROM recebimentos r
           WHERE r.pedido_id = p.id AND r.estornado_em IS NULL), 0)
       ), 0) AS total
       FROM pedidos p
       WHERE p.tenant_id = ?
         AND p.status != 'Cancelado'
         AND p.orcamento_status = 'Aprovado'
         AND p.valor_total_cobrado >
               COALESCE((SELECT SUM(r.valor) FROM recebimentos r
                 WHERE r.pedido_id = p.id AND r.estornado_em IS NULL), 0)`
    )
    .get(TENANT_ID) as { total: number }

  const operacaoRow = db.prepare(`
    SELECT COALESCE(SUM(valor_total_cobrado - custo_gerencial), 0) AS lucro_liquido,
      COALESCE(AVG(CASE WHEN valor_total_cobrado > 0 THEN
        (valor_total_cobrado - custo_gerencial) / valor_total_cobrado * 100 END), 0) AS margem_media
    FROM vw_pedidos_custeados
    WHERE tenant_id = ? AND status = 'Finalizado' AND orcamento_status = 'Aprovado'
      AND strftime('%Y-%m', COALESCE(data_conclusao, data_pedido)) = strftime('%Y-%m', 'now')
  `).get(TENANT_ID) as { lucro_liquido: number; margem_media: number }

  const alertasRow = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM filamentos WHERE tenant_id = ? AND ativo = 1
        AND estoque_minimo_gramas > 0 AND COALESCE(estoque_gramas, peso_rolo_gramas) <= estoque_minimo_gramas) +
      (SELECT COUNT(*) FROM insumos WHERE tenant_id = ? AND ativo = 1
        AND estoque_minimo > 0 AND estoque_atual <= estoque_minimo) AS estoque_baixo,
      (SELECT COUNT(*) FROM pedidos WHERE tenant_id = ?
        AND orcamento_status IN ('Rascunho', 'Enviado')) AS orcamentos_pendentes,
      (SELECT COUNT(*) FROM pedidos WHERE tenant_id = ? AND orcamento_status = 'Aprovado' AND status != 'Finalizado'
        AND status != 'Cancelado' AND data_entrega IS NOT NULL
        AND date(data_entrega) < date('now', 'localtime')) AS pedidos_atrasados
  `).get(TENANT_ID, TENANT_ID, TENANT_ID, TENANT_ID) as {
    estoque_baixo: number
    orcamentos_pendentes: number
    pedidos_atrasados: number
  }

  return {
    pedidosMes:        pedidosMesRow.pedidos_mes,
    faturamentoBruto:  financeiroMes.faturamento_bruto,
    custosTotais:      financeiroMes.custos_totais,
    pedidosFinalizadosMes: financeiroMes.pedidos_finalizados,
    pedidosEmProducao: emProducaoRow.cnt,
    pedidosTotal:      totalRow.cnt,
    totalRecebidoMes:  recebidoMesRow.total,
    inadimplenciaTotal: inadimplenciaRow.total,
    lucroLiquido: operacaoRow.lucro_liquido,
    margemMedia: operacaoRow.margem_media,
    ticketMedio: financeiroMes.pedidos_finalizados > 0
      ? financeiroMes.faturamento_bruto / financeiroMes.pedidos_finalizados
      : 0,
    estoqueBaixo: (db.prepare(CONSULTA_ITENS_REPOSICAO).all(TENANT_ID, TENANT_ID) as Array<Record<string, unknown>>)
      .filter((item) => calcularSugestaoReposicao(item).quantidadeRepor > 0).length,
    orcamentosPendentes: alertasRow.orcamentos_pendentes,
    pedidosAtrasados: alertasRow.pedidos_atrasados,
  }
}

// --- Queries de leitura ---

export async function getClientes(): Promise<Cliente[]> {
  const sessao = await exigirSessao()
  const TENANT_ID = sessao.tenantId

  return db
    .prepare(
      `SELECT id, nome, telefone
       FROM clientes
       WHERE tenant_id = ? AND ativo = 1
       ORDER BY nome ASC`
    )
    .all(TENANT_ID) as Cliente[]
}

export async function getFilamentos(): Promise<Filamento[]> {
  const sessao = await exigirSessao()
  const TENANT_ID = sessao.tenantId

  return db
    .prepare(
      `SELECT id, material, cor, peso_rolo_gramas, preco_rolo
       FROM filamentos
       WHERE tenant_id = ? AND ativo = 1
       ORDER BY material ASC, cor ASC`
    )
    .all(TENANT_ID) as Filamento[]
}

export async function getPedidosRecentes(limite = 20, inicio = 0): Promise<PedidoResumo[]> {
  const sessao = await exigirSessao()
  const TENANT_ID = sessao.tenantId

  expirarOrcamentosVencidos(TENANT_ID, sessao.usuarioId)
  return db
    .prepare(
      `SELECT
         p.id, p.impressora_id, capas.capa_id, capas.capa_produto_id,
         (SELECT fc.arquivo_id FROM pedido_fotos_capa fc WHERE fc.pedido_id=p.id AND fc.tenant_id=p.tenant_id) AS foto_capa_id,
         (SELECT a.id FROM arquivos_producao a
          WHERE a.tenant_id = p.tenant_id AND a.ativo = 1 AND a.extensao = '.3mf'
            AND (a.pedido_id = p.id OR (a.produto_id = p.produto_id AND a.produto_versao_id = p.produto_versao_id))
          ORDER BY a.id DESC LIMIT 1) AS arquivo_3mf_id,
         p.nome_da_peca,
         c.nome  AS cliente_nome,
         c.telefone AS cliente_telefone,
         COALESCE(
           (SELECT GROUP_CONCAT(f.material || ' ' || f.cor, ' · ')
            FROM pedido_filamentos pf
            JOIN filamentos f ON f.id = pf.filamento_id
            WHERE pf.pedido_id = p.id), 'sem filamento'
         ) AS materiais,
         COALESCE(
           (SELECT SUM(pf.peso_gasto_gramas)
            FROM pedido_filamentos pf
            WHERE pf.pedido_id = p.id), 0
         ) AS peso_total_gramas,
         p.tempo_impressao_horas,
         p.custo_filamento,
         p.custo_insumos,
         p.custo_energia,
         p.custo_embalagem,
         p.valor_reserva_maquina,
         p.taxa_operacional,
         p.desconto,
         p.frete_cobrado,
         p.frete_pago,
         p.valor_total_cobrado,
         p.status,
         p.data_pedido,
         p.data_entrega,
         p.numero_orcamento,
         p.orcamento_status,
         p.validade_orcamento,
         p.vencimento_em,
         p.parcelas,
         p.quantidade,
         p.quantidade_produzida,
         p.prioridade_producao,
         p.ordem_fila,
         COALESCE((SELECT SUM(e.quantidade) FROM entregas_pedido e
           WHERE e.pedido_id = p.id AND e.cancelada_em IS NULL), 0) AS quantidade_entregue,
         imp.nome AS impressora_nome,
         p.inicio_previsto,
         p.fim_previsto,
         p.valor_total_cobrado - p.custo_gerencial AS lucro_liquido,
         CASE WHEN p.valor_total_cobrado > 0 THEN
           (p.valor_total_cobrado - p.custo_gerencial) / p.valor_total_cobrado * 100 ELSE 0 END AS margem_percentual,
         COALESCE(
           (SELECT SUM(r.valor) FROM recebimentos r
            WHERE r.pedido_id = p.id AND r.estornado_em IS NULL), 0
         ) AS total_recebido
       FROM vw_pedidos_custeados p
       JOIN vw_capas_pedidos capas ON capas.tenant_id=p.tenant_id AND capas.pedido_id=p.id
       JOIN clientes c ON c.id = p.cliente_id
       LEFT JOIN impressoras imp ON imp.id = p.impressora_id
       WHERE p.tenant_id = ?
       ORDER BY p.data_pedido DESC, p.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(TENANT_ID, Math.max(1, Math.min(500, Math.trunc(limite))), Math.max(0, Math.trunc(inicio))) as PedidoResumo[]
}

export async function getPedidoParaDuplicar(pedidoId: number): Promise<PedidoParaDuplicar | null> {
  if (!Number.isSafeInteger(pedidoId) || pedidoId <= 0) return null
  let sessao
  try {
    sessao = await exigirPerfil(['admin', 'operador'])
  } catch {
    return null
  }
  const pedido = db.prepare(`
    SELECT id AS origem_id, numero_orcamento AS origem_numero, cliente_id,
      orcamento_status, nome_da_peca, composicao_kit, impressao_por_peca, modo_calculo, plates_dimensionamento,
      atendimento_tipo, produto_versao_id,
      quantidade, tempo_impressao_horas, custo_embalagem, desconto,
      frete_cobrado, frete_pago, parcelas, condicao_pagamento,
      sinal_percentual,
      tipo_venda, impressora_id, data_entrega, validade_orcamento, vencimento_em,
      materiais_avulsos_por_unidade, horas_trabalho_ativo, setup_projeto, margem_perdas,
      valor_total_cobrado AS valor_total_original,
      COALESCE(NULLIF(preco_unitario, 0),
        (valor_total_cobrado + desconto - frete_cobrado) / MAX(quantidade, 1)
      ) AS preco_unitario_original
    FROM pedidos WHERE id = ? AND tenant_id = ?
  `).get(pedidoId, sessao.tenantId) as (Omit<PedidoParaDuplicar, 'materiais' | 'insumos' | 'plates' | 'composicao_kit'> & { composicao_kit: string | null }) | undefined
  if (!pedido) return null

  const materiais = db.prepare(`
    SELECT pf.filamento_id, pf.peso_gasto_gramas
    FROM pedido_filamentos pf
    JOIN filamentos f ON f.id = pf.filamento_id
    WHERE pf.pedido_id = ? AND f.tenant_id = ? AND f.ativo = 1
    ORDER BY pf.id
  `).all(pedidoId, sessao.tenantId) as MaterialInput[]
  const insumos = db.prepare(`
    SELECT pi.insumo_id, pi.quantidade
    FROM pedido_insumos pi
    JOIN insumos i ON i.id = pi.insumo_id
    WHERE pi.pedido_id = ? AND i.tenant_id = ? AND i.ativo = 1
    ORDER BY pi.id
  `).all(pedidoId, sessao.tenantId) as InsumoInput[]

  const plates = obterPlatesPedidoNoBanco(db, sessao, pedidoId) as PlateInput[]
  return { ...pedido, composicao_kit: lerKitInterno(db, sessao.tenantId, pedidoId, pedido.composicao_kit), materiais, insumos, plates }
}

export async function getReferenciasPrecos(limite = 500): Promise<ReferenciaPreco[]> {
  const sessao = await exigirSessao()
  const TENANT_ID = sessao.tenantId

  const limiteSeguro = Number.isSafeInteger(limite) ? Math.min(Math.max(limite, 1), 2_000) : 500
  return db.prepare(`
    SELECT p.id AS pedido_id, p.numero_orcamento, p.cliente_id, p.nome_da_peca,
      COALESCE(NULLIF(p.preco_unitario, 0),
        (p.valor_total_cobrado + p.desconto - p.frete_cobrado) / MAX(p.quantidade, 1)
      ) AS preco_unitario,
      p.data_pedido
    FROM pedidos p
    WHERE p.tenant_id = ?
      AND p.orcamento_status = 'Aprovado'
      AND p.status != 'Cancelado'
      AND p.valor_total_cobrado > 0
    ORDER BY p.data_pedido DESC, p.id DESC
    LIMIT ?
  `).all(TENANT_ID, limiteSeguro) as ReferenciaPreco[]
}

function buscarPrecoHistorico(tenantId: number, clienteId: number, nomeDaPeca: string): number | null {
  const chave = normalizarChaveTexto(nomeDaPeca)
  if (!chave) return null
  const candidatos = db.prepare(`
    SELECT nome_da_peca,
      COALESCE(NULLIF(preco_unitario, 0),
        (valor_total_cobrado + desconto - frete_cobrado) / MAX(quantidade, 1)
      ) AS preco_unitario
    FROM pedidos
    WHERE tenant_id = ? AND cliente_id = ?
      AND orcamento_status = 'Aprovado' AND status != 'Cancelado'
      AND valor_total_cobrado > 0
    ORDER BY data_pedido DESC, id DESC
    LIMIT 200
  `).all(tenantId, clienteId) as { nome_da_peca: string; preco_unitario: number }[]
  const encontrado = candidatos.find((item) => normalizarChaveTexto(item.nome_da_peca) === chave)
  return encontrado?.preco_unitario && encontrado.preco_unitario > 0
    ? arredondarMoeda(encontrado.preco_unitario)
    : null
}

// --- Tipos de entrada ---

export interface MaterialInput {
  filamento_id: number
  peso_gasto_gramas: number
}

export interface InsumoInput {
  insumo_id: number
  quantidade: number
}

export interface PlateInput {
  nome: string
  quantidade_pecas: number
  repeticoes: number
  tempo_execucao_minutos: number
  capacidade_comercial?: number
  parcial_quantidade_comercial?: number | null
  parcial_tempo_segundos?: number | null
  filamentos: Array<{
    filamento_id: number
    gramas_por_execucao: number
    gramas_parcial?: number | null
  }>
}

export interface CriarPedidoInput {
  impressao_por_peca?: boolean
  composicao_kit?: ItemKitInterno[] | null
  nome_da_peca: string
  cliente_id: number
  tempo_impressao_horas: number
  quantidade?: number
  tipo_pedido: string
  materials: MaterialInput[]
  insumos: InsumoInput[]
  custo_embalagem: number
  desconto: number
  frete_cobrado: number
  frete_pago: number
  data_entrega?: string
  validade_orcamento?: string
  vencimento_em?: string
  parcelas?: number
  sinal_percentual?: number
  condicao_pagamento?: string
  pedido_origem_id?: number
  preco_unitario?: number
  materiais_avulsos_por_unidade: number
  horas_trabalho_ativo: number
  setup_projeto: number
  margem_perdas: number
  impressora_id?: number | null
  modo_calculo?: 'Tradicional' | 'Plates'
  plates_dimensionamento?: 'Manual' | 'Automatico'
  plates?: PlateInput[]
  plates_quantidade_revisada?: number
  atendimento_tipo?: 'Encomenda' | 'Estoque'
  produto_versao_estoque_id?: number
}

function calcularProducaoOrcamento(data: CriarPedidoInput): {
  tempoImpressaoValidado: number
  materiaisInformados: MaterialInput[]
  platesValidadas: ReturnType<typeof validarEAgruparPlates>['plates']
} | { erro: string } {
  const { quantidade = 1, plates = [], impressao_por_peca: individual = false } = data
  const automatico = data.plates_dimensionamento === DIMENSIONAMENTO_PLATES_AUTOMATICO
  if (individual && (individual !== true || data.atendimento_tipo === 'Estoque' ||
      data.modo_calculo !== MODO_CALCULO_PLATES || automatico)) {
    return { erro: 'Modo de impressão por peça inválido.' }
  }
  if (data.modo_calculo !== MODO_CALCULO_PLATES) {
    return { tempoImpressaoValidado: data.tempo_impressao_horas, materiaisInformados: data.materials, platesValidadas: [] }
  }
  if (!individual && !automatico && data.plates_quantidade_revisada !== quantidade) {
    return { erro: 'Revise as plates para a quantidade comercial informada.' }
  }
  try {
    const producao = individual
      ? agruparImpressaoPorPeca(data.composicao_kit, quantidade, plates)
      : automatico ? validarEDimensionarPlatesAutomaticamente(plates, quantidade) : validarEAgruparPlates(plates)
    return {
      tempoImpressaoValidado: producao.tempoTotalHoras,
      materiaisInformados: producao.materiais,
      platesValidadas: producao.plates,
    }
  } catch {
    return { erro: individual
      ? 'Revise o tempo e os filamentos de cada peça do kit.'
      : 'Revise as referências, capacidades, tempos e filamentos das plates.' }
  }
}

// --- Mutation: criar pedido ---

export async function criarPedido(data: CriarPedidoInput): Promise<ActionResult> {
  try {
    const sessao = await exigirPerfil(['admin', 'operador'])
    const tenantId = sessao.tenantId
    const usuarioId = sessao.usuarioId
    const {
      nome_da_peca,
      cliente_id,
      quantidade = 1,
      tipo_pedido,
      insumos,
      custo_embalagem,
      desconto,
      frete_cobrado,
      frete_pago,
      data_entrega,
      validade_orcamento,
      vencimento_em,
      parcelas = 1,
      sinal_percentual = 0,
      condicao_pagamento,
      pedido_origem_id,
      preco_unitario,
      materiais_avulsos_por_unidade,
      horas_trabalho_ativo,
      setup_projeto,
      margem_perdas,
      impressora_id = null,
      modo_calculo = MODO_CALCULO_TRADICIONAL,
      plates_dimensionamento = DIMENSIONAMENTO_PLATES_MANUAL,
      atendimento_tipo = 'Encomenda',
      produto_versao_estoque_id,
    } = data

    const kit = calcularKit(data.composicao_kit)
    if (kit.erro) return { success: false, message: kit.erro }
    const miniaturas = await validarMiniaturasKit(data.composicao_kit)
    if (!miniaturas) return { success: false, message: 'Miniatura inválida. Remova ou importe novamente a imagem do modelo.' }
    if (![MODO_CALCULO_TRADICIONAL, MODO_CALCULO_PLATES].includes(modo_calculo)) {
      return { success: false, message: 'Modo de cálculo inválido.' }
    }
    if (![DIMENSIONAMENTO_PLATES_MANUAL, DIMENSIONAMENTO_PLATES_AUTOMATICO].includes(plates_dimensionamento)) {
      return { success: false, message: 'Dimensionamento de plates inválido.' }
    }
    const producao = calcularProducaoOrcamento(data)
    if ('erro' in producao) return { success: false, message: producao.erro }
    let { tempoImpressaoValidado, materiaisInformados, platesValidadas } = producao

    if (!['Encomenda', 'Estoque'].includes(atendimento_tipo)) {
      return { success: false, message: 'Tipo de atendimento inválido.' }
    }
    const atendimentoEstoque = atendimento_tipo === 'Estoque'
    let produtoEstoque: { produtoId: number; produtoVersaoId: number; nome: string; custoTotal: number; precoBase: number } | null = null
    if (atendimentoEstoque) {
      if (!Number.isSafeInteger(produto_versao_estoque_id) || Number(produto_versao_estoque_id) <= 0) {
        return { success: false, message: 'Selecione um produto acabado disponível.' }
      }
      produtoEstoque = buscarReferenciaProdutoAcabado(tenantId, Number(produto_versao_estoque_id), quantidade)
      if (!produtoEstoque) {
        return { success: false, message: `Estoque acabado insuficiente para ${quantidade} unidade(s).` }
      }
      tempoImpressaoValidado = 0
      materiaisInformados = []
      platesValidadas = []
    }

    if (typeof nome_da_peca !== 'string' || !nome_da_peca.trim())
      return { success: false, message: 'Informe o nome da peça.' }
    if (nome_da_peca.trim().length > 160)
      return { success: false, message: 'O nome da peça deve ter até 160 caracteres.' }
    if (!Number.isSafeInteger(cliente_id) || cliente_id <= 0)
      return { success: false, message: 'Selecione um cliente válido.' }
    if (!Number.isFinite(tempoImpressaoValidado) || tempoImpressaoValidado < 0 || (!atendimentoEstoque && tempoImpressaoValidado <= 0) || tempoImpressaoValidado > 10_000)
      return { success: false, message: 'Tempo de impressão inválido.' }
    if (!Number.isSafeInteger(quantidade) || quantidade < 1 || quantidade > 100_000)
      return { success: false, message: 'Quantidade de peças inválida.' }
    if (!TIPOS_PEDIDO.includes(tipo_pedido))
      return { success: false, message: 'Tipo de pedido inválido.' }
    if (impressora_id !== null && (!Number.isSafeInteger(impressora_id) || impressora_id <= 0))
      return { success: false, message: 'Impressora inválida.' }
    if (preco_unitario !== undefined && (!Number.isFinite(preco_unitario) || preco_unitario <= 0 || preco_unitario > 1_000_000))
      return { success: false, message: 'Preço de venda unitário inválido.' }
    if (!Array.isArray(materiaisInformados) || (!atendimentoEstoque && materiaisInformados.length === 0) || materiaisInformados.length > 100)
      return { success: false, message: 'Adicione materiais válidos ao orçamento.' }
    if (!Array.isArray(insumos) || insumos.length > 20)
      return { success: false, message: 'Lista de insumos inválida.' }
    const insumosInformados = atendimentoEstoque ? [] : insumos

    for (const valor of [
      custo_embalagem, desconto, frete_cobrado, frete_pago,
      materiais_avulsos_por_unidade, horas_trabalho_ativo, setup_projeto,
    ]) {
      if (!Number.isFinite(valor) || valor < 0 || valor > 1_000_000) {
        return { success: false, message: 'Custos, desconto ou frete inválidos.' }
      }
    }
    if (!Number.isFinite(margem_perdas) || margem_perdas < 0 || margem_perdas > 1) {
      return { success: false, message: 'A margem para perdas deve ficar entre 0% e 100%.' }
    }
    if (data_entrega && !/^\d{4}-\d{2}-\d{2}$/.test(data_entrega)) {
      return { success: false, message: 'Data de entrega inválida.' }
    }
    for (const dataOpcional of [validade_orcamento, vencimento_em]) {
      if (dataOpcional && !/^\d{4}-\d{2}-\d{2}$/.test(dataOpcional)) {
        return { success: false, message: 'Data financeira ou validade inválida.' }
      }
    }
    if (!Number.isSafeInteger(parcelas) || parcelas < 1 || parcelas > 120) {
      return { success: false, message: 'Quantidade de parcelas inválida.' }
    }
    if (!Number.isFinite(sinal_percentual) || sinal_percentual < 0 || sinal_percentual > 100) {
      return { success: false, message: 'O sinal deve ficar entre 0% e 100%.' }
    }
    let origemNumero: string | null = null
    if (pedido_origem_id !== undefined) {
      if (!Number.isSafeInteger(pedido_origem_id) || pedido_origem_id <= 0) {
        return { success: false, message: 'Pedido de origem inválido.' }
      }
      const origem = db.prepare(`SELECT COALESCE(numero_orcamento, '#' || id) AS numero
        FROM pedidos WHERE id = ? AND tenant_id = ?`).get(pedido_origem_id, tenantId) as { numero: string } | undefined
      if (!origem) return { success: false, message: 'Pedido de origem não encontrado.' }
      origemNumero = origem.numero
    }

    const pesosPorFilamento = new Map<number, number>()
    for (const material of materiaisInformados) {
      if (
        !Number.isSafeInteger(material.filamento_id) ||
        material.filamento_id <= 0 ||
        !Number.isFinite(material.peso_gasto_gramas) ||
        material.peso_gasto_gramas <= 0 ||
        material.peso_gasto_gramas > 100_000
      ) {
        return { success: false, message: 'Material ou peso inválido.' }
      }
      pesosPorFilamento.set(
        material.filamento_id,
        (pesosPorFilamento.get(material.filamento_id) ?? 0) + material.peso_gasto_gramas,
      )
    }
    const materialsValidos = Array.from(pesosPorFilamento, ([filamento_id, peso_gasto_gramas]) => ({
      filamento_id,
      peso_gasto_gramas,
    }))

    const quantidadesPorInsumo = new Map<number, number>()
    for (const insumo of insumosInformados) {
      if (
        !Number.isSafeInteger(insumo.insumo_id) ||
        insumo.insumo_id <= 0 ||
        !Number.isFinite(insumo.quantidade) ||
        insumo.quantidade <= 0 ||
        insumo.quantidade > 100_000
      ) {
        return { success: false, message: 'Insumo ou quantidade inválida.' }
      }
      quantidadesPorInsumo.set(
        insumo.insumo_id,
        (quantidadesPorInsumo.get(insumo.insumo_id) ?? 0) + insumo.quantidade,
      )
    }
    const insumosValidos = Array.from(quantidadesPorInsumo, ([insumo_id, quantidade]) => ({
      insumo_id,
      quantidade,
    }))

    const clienteOk = db
      .prepare('SELECT id FROM clientes WHERE id = ? AND tenant_id = ? AND ativo = 1')
      .get(cliente_id, tenantId)
    if (!clienteOk) return { success: false, message: 'Cliente inválido.' }

    const filamentosMap = new Map<number, Filamento>()
    for (const m of materialsValidos) {
      const fil = db
        .prepare(
          `SELECT id, material, cor, peso_rolo_gramas, preco_rolo
           FROM filamentos
           WHERE id = ? AND tenant_id = ? AND ativo = 1`,
        )
        .get(m.filamento_id, tenantId) as Filamento | undefined
      if (!fil) return { success: false, message: `Filamento ID ${m.filamento_id} inválido.` }
      filamentosMap.set(m.filamento_id, fil)
    }

    const insumosMap = new Map<number, { nome: string; custo_unitario: number }>()
    for (const i of insumosValidos) {
      const ins = db
        .prepare('SELECT nome, custo_unitario FROM insumos WHERE id = ? AND tenant_id = ? AND ativo = 1')
        .get(i.insumo_id, tenantId) as { nome: string; custo_unitario: number } | undefined
      if (!ins) return { success: false, message: `Insumo ID ${i.insumo_id} inválido.` }
      insumosMap.set(i.insumo_id, ins)
    }

    const configuracao = db
      .prepare(
        `SELECT custo_hora_maquina, tarifa_energia_kwh, potencia_impressora_w,
                taxa_venda_padrao, valor_hora_trabalho, fator_b2c_personalizado,
                fator_b2b_piloto, fator_b2b_recorrente, pedido_minimo_b2b
         FROM tenants WHERE id = ? AND ativo = 1`,
      )
      .get(tenantId) as {
        custo_hora_maquina: number
        tarifa_energia_kwh: number
        potencia_impressora_w: number
        taxa_venda_padrao: number
        valor_hora_trabalho: number
        fator_b2c_personalizado: number
        fator_b2b_piloto: number
        fator_b2b_recorrente: number
        pedido_minimo_b2b: number
      } | undefined
    if (!configuracao) return { success: false, message: 'Configuração da empresa não encontrada.' }

    const impressora = impressora_id === null ? null : db.prepare(`
      SELECT id, potencia_w, custo_hora FROM impressoras
      WHERE id = ? AND tenant_id = ? AND ativo = 1
    `).get(impressora_id, tenantId) as { id: number; potencia_w: number; custo_hora: number } | undefined
    if (impressora_id !== null && !impressora) {
      return { success: false, message: 'Impressora não encontrada.' }
    }

    const custoInsumosBruto = atendimentoEstoque ? produtoEstoque!.custoTotal : insumosValidos.reduce((total, item) => {
      return total + item.quantidade * insumosMap.get(item.insumo_id)!.custo_unitario
    }, 0)
    const calculo = calcularPrecoPlanilha({
      tipoPedido: tipo_pedido,
      quantidade,
      tempoImpressaoHoras: tempoImpressaoValidado,
      potenciaW: atendimentoEstoque ? 0 : impressora?.potencia_w ?? configuracao.potencia_impressora_w,
      tarifaEnergiaKwh: configuracao.tarifa_energia_kwh,
      custoHoraMaquina: atendimentoEstoque ? 0 : impressora && impressora.custo_hora > 0
        ? impressora.custo_hora
        : configuracao.custo_hora_maquina,
      materiais: materialsValidos.map((m) => {
        const filamento = filamentosMap.get(m.filamento_id)!
        return {
          pesoGramas: m.peso_gasto_gramas,
          custoPorGrama: filamento.preco_rolo / filamento.peso_rolo_gramas,
        }
      }),
      custoInsumos: custoInsumosBruto,
      materiaisAvulsosPorUnidade: materiais_avulsos_por_unidade,
      horasTrabalhoAtivo: horas_trabalho_ativo,
      valorHoraTrabalho: configuracao.valor_hora_trabalho,
      custoEmbalagem: custo_embalagem,
      fretePago: frete_pago,
      setupProjeto: setup_projeto,
      margemPerdas: margem_perdas,
      taxaVenda: configuracao.taxa_venda_padrao,
      fatorB2CPersonalizado: configuracao.fator_b2c_personalizado,
      fatorB2BPiloto: configuracao.fator_b2b_piloto,
      fatorB2BRecorrente: configuracao.fator_b2b_recorrente,
      pedidoMinimoB2B: configuracao.pedido_minimo_b2b,
    })
    const custoInsumos = atendimentoEstoque ? 0 : arredondarMoeda(custoInsumosBruto)
    const embalagem = arredondarMoeda(custo_embalagem)
    const descontoValidado = arredondarMoeda(desconto)
    const freteCobrado = arredondarMoeda(frete_cobrado)
    const fretePago = arredondarMoeda(frete_pago)
    const precoHistorico = buscarPrecoHistorico(tenantId, cliente_id, nome_da_peca)
    const precoUnitarioAplicado = kit.preco ?? preco_unitario ?? aplicarPisoHistorico(
      calculo.precoUnitarioArredondado,
      precoHistorico,
    )
    let valorTotal: number
    try {
      valorTotal = calcularValorVenda({
        custoCalculado: calculo.totalArredondado,
        quantidade,
        precoUnitario: precoUnitarioAplicado,
        desconto: descontoValidado,
        freteCobrado,
      })
    } catch {
      return { success: false, message: 'O desconto não pode ser maior que o valor do orçamento.' }
    }
    const custosAdicionais = arredondarMoeda(
      calculo.reservaPerdas + calculo.materiaisAvulsos + calculo.maoObraAtiva + calculo.setupProjeto,
    )
    const taxasComissoes = arredondarMoeda(valorTotal * configuracao.taxa_venda_padrao)
    const produtoCatalogo = produtoEstoque
      ? { produtoId: produtoEstoque.produtoId, produtoVersaoId: produtoEstoque.produtoVersaoId }
      : buscarProdutoCatalogo(tenantId, nome_da_peca)

    const inserir = db.transaction(() => {
      // 1. Insere o pedido
      const pedidoResult = db
        .prepare(
          `INSERT INTO pedidos (
            tenant_id, usuario_id, cliente_id, produto_id, produto_versao_id,
            nome_da_peca, tempo_impressao_horas,
            custo_filamento, custo_insumos, custo_energia,
            valor_reserva_maquina, taxa_operacional, custo_embalagem,
            desconto, frete_cobrado, frete_pago,
            valor_total_cobrado, data_entrega, validade_orcamento, vencimento_em,
            parcelas, sinal_percentual, condicao_pagamento, quantidade, preco_unitario, tipo_venda, taxas_comissoes, impressora_id,
            materiais_avulsos_por_unidade, horas_trabalho_ativo, setup_projeto, margem_perdas, modo_calculo,
            plates_dimensionamento, atendimento_tipo, custo_produto_acabado_estimado,
            orcamento_status, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Rascunho', 'Fila')`
        )
        .run(
          tenantId,
          usuarioId,
          cliente_id,
          produtoCatalogo?.produtoId ?? null,
          produtoCatalogo?.produtoVersaoId ?? null,
          nome_da_peca.trim(),
          atendimentoEstoque ? 0.000001 : tempoImpressaoValidado,
          calculo.filamentoSemPerdas,
          custoInsumos,
          calculo.energia,
          calculo.reservaMaquina,
          custosAdicionais,
          embalagem,
          descontoValidado,
          freteCobrado,
          fretePago,
          valorTotal,
          data_entrega ?? null,
          validade_orcamento ?? null,
          vencimento_em ?? null,
          parcelas,
          sinal_percentual,
          condicao_pagamento?.trim() || null,
          quantidade,
          precoUnitarioAplicado,
          tipo_pedido,
          taxasComissoes,
          impressora_id,
          materiais_avulsos_por_unidade,
          horas_trabalho_ativo,
          setup_projeto,
          margem_perdas,
          modo_calculo,
          plates_dimensionamento,
          atendimento_tipo,
          produtoEstoque?.custoTotal ?? 0,
        )

      const pedidoId = pedidoResult.lastInsertRowid as number
      substituirMiniaturasKit(db, tenantId, pedidoId, miniaturas)

      db.prepare(`
        UPDATE pedidos
        SET numero_orcamento = 'ORC-' || strftime('%Y', data_pedido) || '-' || printf('%06d', id),
            composicao_kit = ?, impressao_por_peca = ?
        WHERE id = ? AND tenant_id = ?
      `).run(kit.composicao, data.impressao_por_peca ? 1 : 0, pedidoId, tenantId)

      db.prepare(`
        INSERT INTO historico_pedidos (tenant_id, pedido_id, usuario_id, evento, descricao)
        VALUES (?, ?, ?, 'Orcamento criado', ?)
      `).run(tenantId, pedidoId, usuarioId, origemNumero ? `Orçamento duplicado de ${origemNumero} como rascunho` : 'Orçamento salvo como rascunho')

      // 2. Insere cada filamento
      const stmtPF = db.prepare(
        `INSERT INTO pedido_filamentos (pedido_id, filamento_id, peso_gasto_gramas, custo_calculado)
         VALUES (?, ?, ?, ?)`
      )

      for (const m of materialsValidos) {
        const fil = filamentosMap.get(m.filamento_id)!
        const custoItem = arredondarMoeda(m.peso_gasto_gramas * (fil.preco_rolo / fil.peso_rolo_gramas))
        stmtPF.run(pedidoId, m.filamento_id, m.peso_gasto_gramas, custoItem)
      }

      // 3. Insere cada insumo com snapshot do custo unitario
      const stmtPI = db.prepare(
        `INSERT INTO pedido_insumos (pedido_id, insumo_id, quantidade, custo_unitario_snap, custo_calculado)
         VALUES (?, ?, ?, ?, ?)`
      )

      for (const i of insumosValidos) {
        const ins = insumosMap.get(i.insumo_id)!
        const custoCalc = arredondarMoeda(i.quantidade * ins.custo_unitario)
        stmtPI.run(pedidoId, i.insumo_id, i.quantidade, ins.custo_unitario, custoCalc)
      }

      substituirPlatesPedidoNoBanco(db, sessao, pedidoId, platesValidadas)

      if (atendimentoEstoque) reservarProdutosAcabadosParaPedidoNoBanco(db, sessao, Number(pedidoId))

      registrarAuditoria(db, {
        tenantId, usuarioId,
        entidade: 'Pedido', entidadeId: Number(pedidoId), acao: origemNumero ? 'DUPLICAR' : 'CRIAR',
        descricao: origemNumero ? `Duplicado de ${origemNumero}` : `Orçamento ${nome_da_peca.trim()} criado`,
        detalhes: pedido_origem_id ? { pedidoOrigemId: pedido_origem_id } : undefined,
      })

      return pedidoId
    })

    const pedidoId = inserir.immediate()

    revalidatePath('/')
    revalidatePath('/orcamentos')
    revalidatePath('/producao')

    return {
      success: true,
      message: `Orçamento "${nome_da_peca.trim()}" salvo como rascunho!`,
      pedidoId,
      valorTotal,
    }
  } catch (err) {
    if (err instanceof Error && err.message === 'UNAUTHORIZED') return { success: false, message: 'Faça login para criar orçamentos.' }
    if (err instanceof Error && err.message === 'FORBIDDEN') return { success: false, message: 'Seu perfil não pode criar orçamentos.' }
    if (err instanceof Error && err.message.startsWith('INSUFFICIENT_FINISHED_STOCK'))
      return { success: false, message: 'O estoque acabado mudou durante a reserva. Atualize e tente novamente.' }
    console.error('[criarPedido]', err)
    return { success: false, message: 'Erro interno ao salvar. Tente novamente.' }
  }
}

// Edita somente orçamentos que ainda não viraram compromisso de produção ou financeiro.
export async function atualizarOrcamento(pedidoId: number, data: CriarPedidoInput): Promise<ActionResult> {
  try {
    const sessao = await exigirPerfil(['admin', 'operador'])
    const tenantId = sessao.tenantId
    const usuarioId = sessao.usuarioId
    if (!Number.isSafeInteger(pedidoId) || pedidoId <= 0) {
      return { success: false, message: 'Orçamento inválido.' }
    }

    const {
      nome_da_peca, cliente_id, quantidade = 1, tipo_pedido,
      insumos, custo_embalagem, desconto, frete_cobrado, frete_pago,
      data_entrega, validade_orcamento, vencimento_em, parcelas = 1, sinal_percentual = 0, condicao_pagamento,
      preco_unitario, materiais_avulsos_por_unidade, horas_trabalho_ativo,
      setup_projeto, margem_perdas, impressora_id = null,
      modo_calculo = MODO_CALCULO_TRADICIONAL,
      plates_dimensionamento = DIMENSIONAMENTO_PLATES_MANUAL,
      atendimento_tipo = 'Encomenda', produto_versao_estoque_id,
    } = data

    const kit = calcularKit(data.composicao_kit)
    if (kit.erro) return { success: false, message: kit.erro }
    const miniaturas = await validarMiniaturasKit(data.composicao_kit)
    if (!miniaturas) return { success: false, message: 'Miniatura inválida. Remova ou importe novamente a imagem do modelo.' }
    if (![MODO_CALCULO_TRADICIONAL, MODO_CALCULO_PLATES].includes(modo_calculo))
      return { success: false, message: 'Modo de cálculo inválido.' }
    if (![DIMENSIONAMENTO_PLATES_MANUAL, DIMENSIONAMENTO_PLATES_AUTOMATICO].includes(plates_dimensionamento))
      return { success: false, message: 'Dimensionamento de plates inválido.' }
    const producao = calcularProducaoOrcamento(data)
    if ('erro' in producao) return { success: false, message: producao.erro }
    let { tempoImpressaoValidado, materiaisInformados, platesValidadas } = producao

    if (!['Encomenda', 'Estoque'].includes(atendimento_tipo))
      return { success: false, message: 'Tipo de atendimento inválido.' }
    if (!Number.isSafeInteger(quantidade) || quantidade < 1 || quantidade > 100_000)
      return { success: false, message: 'Quantidade de peças inválida.' }
    const atendimentoEstoque = atendimento_tipo === 'Estoque'
    let produtoEstoque: { produtoId: number; produtoVersaoId: number; nome: string; custoTotal: number; precoBase: number } | null = null
    if (atendimentoEstoque) {
      if (!Number.isSafeInteger(produto_versao_estoque_id) || Number(produto_versao_estoque_id) <= 0)
        return { success: false, message: 'Selecione um produto acabado disponível.' }
      produtoEstoque = buscarReferenciaProdutoAcabado(
        tenantId, Number(produto_versao_estoque_id), quantidade, pedidoId,
      )
      if (!produtoEstoque)
        return { success: false, message: `Estoque acabado insuficiente para ${quantidade} unidade(s).` }
      tempoImpressaoValidado = 0
      materiaisInformados = []
      platesValidadas = []
    }

    if (typeof nome_da_peca !== 'string' || !nome_da_peca.trim() || nome_da_peca.trim().length > 160)
      return { success: false, message: 'Informe um nome de peça válido, com até 160 caracteres.' }
    if (!Number.isSafeInteger(cliente_id) || cliente_id <= 0)
      return { success: false, message: 'Selecione um cliente válido.' }
    if (!Number.isFinite(tempoImpressaoValidado) || tempoImpressaoValidado < 0 || (!atendimentoEstoque && tempoImpressaoValidado <= 0) || tempoImpressaoValidado > 10_000)
      return { success: false, message: 'Tempo de impressão inválido.' }
    if (!TIPOS_PEDIDO.includes(tipo_pedido))
      return { success: false, message: 'Tipo de pedido inválido.' }
    if (impressora_id !== null && (!Number.isSafeInteger(impressora_id) || impressora_id <= 0))
      return { success: false, message: 'Impressora inválida.' }
    if (preco_unitario !== undefined && (!Number.isFinite(preco_unitario) || preco_unitario <= 0 || preco_unitario > 1_000_000))
      return { success: false, message: 'Preço de venda unitário inválido.' }
    if (!Array.isArray(materiaisInformados) || (!atendimentoEstoque && materiaisInformados.length === 0) || materiaisInformados.length > 100)
      return { success: false, message: 'Adicione materiais válidos ao orçamento.' }
    if (!Array.isArray(insumos) || insumos.length > 20)
      return { success: false, message: 'Lista de insumos inválida.' }
    const insumosInformados = atendimentoEstoque ? [] : insumos
    for (const valor of [
      custo_embalagem, desconto, frete_cobrado, frete_pago,
      materiais_avulsos_por_unidade, horas_trabalho_ativo, setup_projeto,
    ]) {
      if (!Number.isFinite(valor) || valor < 0 || valor > 1_000_000)
        return { success: false, message: 'Custos, desconto ou frete inválidos.' }
    }
    if (!Number.isFinite(margem_perdas) || margem_perdas < 0 || margem_perdas > 1)
      return { success: false, message: 'A margem para perdas deve ficar entre 0% e 100%.' }
    for (const dataOpcional of [data_entrega, validade_orcamento, vencimento_em]) {
      if (dataOpcional && !/^\d{4}-\d{2}-\d{2}$/.test(dataOpcional))
        return { success: false, message: 'Data informada inválida.' }
    }
    if (!Number.isSafeInteger(parcelas) || parcelas < 1 || parcelas > 120)
      return { success: false, message: 'Quantidade de parcelas inválida.' }
    if (!Number.isFinite(sinal_percentual) || sinal_percentual < 0 || sinal_percentual > 100)
      return { success: false, message: 'O sinal deve ficar entre 0% e 100%.' }

    const pesosPorFilamento = new Map<number, number>()
    for (const material of materiaisInformados) {
      if (!Number.isSafeInteger(material.filamento_id) || material.filamento_id <= 0 ||
          !Number.isFinite(material.peso_gasto_gramas) || material.peso_gasto_gramas <= 0 || material.peso_gasto_gramas > 100_000) {
        return { success: false, message: 'Material ou peso inválido.' }
      }
      pesosPorFilamento.set(material.filamento_id, (pesosPorFilamento.get(material.filamento_id) ?? 0) + material.peso_gasto_gramas)
    }
    const materialsValidos = Array.from(pesosPorFilamento, ([filamento_id, peso_gasto_gramas]) => ({ filamento_id, peso_gasto_gramas }))

    const quantidadesPorInsumo = new Map<number, number>()
    for (const insumo of insumosInformados) {
      if (!Number.isSafeInteger(insumo.insumo_id) || insumo.insumo_id <= 0 ||
          !Number.isFinite(insumo.quantidade) || insumo.quantidade <= 0 || insumo.quantidade > 100_000) {
        return { success: false, message: 'Insumo ou quantidade inválida.' }
      }
      quantidadesPorInsumo.set(insumo.insumo_id, (quantidadesPorInsumo.get(insumo.insumo_id) ?? 0) + insumo.quantidade)
    }
    const insumosValidos = Array.from(quantidadesPorInsumo, ([insumo_id, quantidade]) => ({ insumo_id, quantidade }))

    const clienteOk = db.prepare('SELECT id FROM clientes WHERE id = ? AND tenant_id = ? AND ativo = 1').get(cliente_id, tenantId)
    if (!clienteOk) return { success: false, message: 'Cliente inválido.' }

    const filamentosMap = new Map<number, Filamento>()
    for (const material of materialsValidos) {
      const filamento = db.prepare(`SELECT id, material, cor, peso_rolo_gramas, preco_rolo
        FROM filamentos WHERE id = ? AND tenant_id = ? AND ativo = 1`).get(material.filamento_id, tenantId) as Filamento | undefined
      if (!filamento) return { success: false, message: `Filamento ID ${material.filamento_id} inválido.` }
      filamentosMap.set(material.filamento_id, filamento)
    }
    const insumosMap = new Map<number, { nome: string; custo_unitario: number }>()
    for (const item of insumosValidos) {
      const insumo = db.prepare('SELECT nome, custo_unitario FROM insumos WHERE id = ? AND tenant_id = ? AND ativo = 1')
        .get(item.insumo_id, tenantId) as { nome: string; custo_unitario: number } | undefined
      if (!insumo) return { success: false, message: `Insumo ID ${item.insumo_id} inválido.` }
      insumosMap.set(item.insumo_id, insumo)
    }

    const configuracao = db.prepare(`SELECT custo_hora_maquina, tarifa_energia_kwh, potencia_impressora_w,
      taxa_venda_padrao, valor_hora_trabalho, fator_b2c_personalizado, fator_b2b_piloto,
      fator_b2b_recorrente, pedido_minimo_b2b FROM tenants WHERE id = ? AND ativo = 1`).get(tenantId) as {
        custo_hora_maquina: number; tarifa_energia_kwh: number; potencia_impressora_w: number
        taxa_venda_padrao: number; valor_hora_trabalho: number; fator_b2c_personalizado: number
        fator_b2b_piloto: number; fator_b2b_recorrente: number; pedido_minimo_b2b: number
      } | undefined
    if (!configuracao) return { success: false, message: 'Configuração da empresa não encontrada.' }
    const impressora = impressora_id === null ? null : db.prepare(`SELECT id, potencia_w, custo_hora FROM impressoras
      WHERE id = ? AND tenant_id = ? AND ativo = 1`).get(impressora_id, tenantId) as { id: number; potencia_w: number; custo_hora: number } | undefined
    if (impressora_id !== null && !impressora) return { success: false, message: 'Impressora não encontrada.' }

    const custoInsumosBruto = atendimentoEstoque ? produtoEstoque!.custoTotal : insumosValidos.reduce(
      (total, item) => total + item.quantidade * insumosMap.get(item.insumo_id)!.custo_unitario, 0,
    )
    const calculo = calcularPrecoPlanilha({
      tipoPedido: tipo_pedido, quantidade, tempoImpressaoHoras: tempoImpressaoValidado,
      potenciaW: atendimentoEstoque ? 0 : impressora?.potencia_w ?? configuracao.potencia_impressora_w,
      tarifaEnergiaKwh: configuracao.tarifa_energia_kwh,
      custoHoraMaquina: atendimentoEstoque ? 0 : impressora && impressora.custo_hora > 0
        ? impressora.custo_hora : configuracao.custo_hora_maquina,
      materiais: materialsValidos.map((material) => {
        const filamento = filamentosMap.get(material.filamento_id)!
        return { pesoGramas: material.peso_gasto_gramas, custoPorGrama: filamento.preco_rolo / filamento.peso_rolo_gramas }
      }),
      custoInsumos: custoInsumosBruto, materiaisAvulsosPorUnidade: materiais_avulsos_por_unidade,
      horasTrabalhoAtivo: horas_trabalho_ativo, valorHoraTrabalho: configuracao.valor_hora_trabalho,
      custoEmbalagem: custo_embalagem, fretePago: frete_pago, setupProjeto: setup_projeto,
      margemPerdas: margem_perdas, taxaVenda: configuracao.taxa_venda_padrao,
      fatorB2CPersonalizado: configuracao.fator_b2c_personalizado,
      fatorB2BPiloto: configuracao.fator_b2b_piloto, fatorB2BRecorrente: configuracao.fator_b2b_recorrente,
      pedidoMinimoB2B: configuracao.pedido_minimo_b2b,
    })
    const precoUnitarioAplicado = kit.preco ?? preco_unitario ?? aplicarPisoHistorico(
      calculo.precoUnitarioArredondado, buscarPrecoHistorico(tenantId, cliente_id, nome_da_peca),
    )
    let valorTotal: number
    try {
      valorTotal = calcularValorVenda({
        custoCalculado: calculo.totalArredondado, quantidade, precoUnitario: precoUnitarioAplicado,
        desconto: arredondarMoeda(desconto), freteCobrado: arredondarMoeda(frete_cobrado),
      })
    } catch {
      return { success: false, message: 'O desconto não pode ser maior que o valor do orçamento.' }
    }
    const custosAdicionais = arredondarMoeda(calculo.reservaPerdas + calculo.materiaisAvulsos + calculo.maoObraAtiva + calculo.setupProjeto)
    const taxasComissoes = arredondarMoeda(valorTotal * configuracao.taxa_venda_padrao)
    const produtoCatalogo = produtoEstoque
      ? { produtoId: produtoEstoque.produtoId, produtoVersaoId: produtoEstoque.produtoVersaoId }
      : buscarProdutoCatalogo(tenantId, nome_da_peca)

    const atualizar = db.transaction(() => {
      const atual = db.prepare(`SELECT numero_orcamento, orcamento_status, status, atendimento_tipo,
        (SELECT COUNT(*) FROM recebimentos r WHERE r.pedido_id = pedidos.id AND r.estornado_em IS NULL) AS recebimentos
        FROM pedidos WHERE id = ? AND tenant_id = ?`).get(pedidoId, tenantId) as {
          numero_orcamento: string | null; orcamento_status: string; status: string; atendimento_tipo: string; recebimentos: number
        } | undefined
      if (!atual) throw new Error('NOT_FOUND')
      if (!['Rascunho', 'Enviado'].includes(atual.orcamento_status) || atual.status !== 'Fila' || atual.recebimentos > 0) {
        throw new Error('NOT_EDITABLE')
      }
      const quantidadeSaida = (db.prepare(`SELECT COALESCE(SUM(quantidade_saida), 0) AS total
        FROM reservas_produtos_acabados WHERE pedido_id = ? AND tenant_id = ?`).get(pedidoId, tenantId) as { total: number }).total
      if (quantidadeSaida > 0) throw new Error('NOT_EDITABLE')
      db.prepare(`UPDATE reservas_produtos_acabados
        SET liberada_em = COALESCE(liberada_em, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
        WHERE pedido_id = ? AND tenant_id = ?`).run(pedidoId, tenantId)

      db.prepare(`UPDATE pedidos SET
        cliente_id = ?, produto_id = ?, produto_versao_id = ?, nome_da_peca = ?, tempo_impressao_horas = ?, custo_filamento = ?,
        custo_insumos = ?, custo_energia = ?, valor_reserva_maquina = ?, taxa_operacional = ?,
        custo_embalagem = ?, desconto = ?, frete_cobrado = ?, frete_pago = ?, valor_total_cobrado = ?,
        data_entrega = ?, validade_orcamento = ?, vencimento_em = ?, parcelas = ?, sinal_percentual = ?, condicao_pagamento = ?,
        quantidade = ?, preco_unitario = ?, tipo_venda = ?, taxas_comissoes = ?, impressora_id = ?,
        materiais_avulsos_por_unidade = ?, horas_trabalho_ativo = ?, setup_projeto = ?, margem_perdas = ?, modo_calculo = ?,
        plates_dimensionamento = ?, atendimento_tipo = ?, custo_produto_acabado_estimado = ?,
        custo_produto_acabado_real = 0, composicao_kit = ?, impressao_por_peca = ?
        WHERE id = ? AND tenant_id = ?`).run(
          cliente_id, produtoCatalogo?.produtoId ?? null, produtoCatalogo?.produtoVersaoId ?? null,
          nome_da_peca.trim(), atendimentoEstoque ? 0.000001 : tempoImpressaoValidado, calculo.filamentoSemPerdas,
          atendimentoEstoque ? 0 : arredondarMoeda(custoInsumosBruto), calculo.energia, calculo.reservaMaquina, custosAdicionais,
          arredondarMoeda(custo_embalagem), arredondarMoeda(desconto), arredondarMoeda(frete_cobrado),
          arredondarMoeda(frete_pago), valorTotal, data_entrega ?? null, validade_orcamento ?? null,
          vencimento_em ?? null, parcelas, sinal_percentual, condicao_pagamento?.trim() || null, quantidade,
          precoUnitarioAplicado, tipo_pedido, taxasComissoes, impressora_id,
          materiais_avulsos_por_unidade, horas_trabalho_ativo, setup_projeto, margem_perdas, modo_calculo,
          plates_dimensionamento, atendimento_tipo, produtoEstoque?.custoTotal ?? 0,
          kit.composicao, data.impressao_por_peca ? 1 : 0,
          pedidoId, tenantId,
        )

      substituirMiniaturasKit(db, tenantId, pedidoId, miniaturas)
      db.prepare('DELETE FROM pedido_filamentos WHERE pedido_id = ?').run(pedidoId)
      const inserirMaterial = db.prepare(`INSERT INTO pedido_filamentos
        (pedido_id, filamento_id, peso_gasto_gramas, custo_calculado) VALUES (?, ?, ?, ?)`)
      for (const material of materialsValidos) {
        const filamento = filamentosMap.get(material.filamento_id)!
        inserirMaterial.run(pedidoId, material.filamento_id, material.peso_gasto_gramas,
          arredondarMoeda(material.peso_gasto_gramas * filamento.preco_rolo / filamento.peso_rolo_gramas))
      }
      db.prepare('DELETE FROM pedido_insumos WHERE pedido_id = ?').run(pedidoId)
      const inserirInsumo = db.prepare(`INSERT INTO pedido_insumos
        (pedido_id, insumo_id, quantidade, custo_unitario_snap, custo_calculado) VALUES (?, ?, ?, ?, ?)`)
      for (const item of insumosValidos) {
        const insumo = insumosMap.get(item.insumo_id)!
        inserirInsumo.run(pedidoId, item.insumo_id, item.quantidade, insumo.custo_unitario,
          arredondarMoeda(item.quantidade * insumo.custo_unitario))
      }
      substituirPlatesPedidoNoBanco(db, sessao, pedidoId, platesValidadas)
      if (atendimentoEstoque) reservarProdutosAcabadosParaPedidoNoBanco(db, sessao, pedidoId)
      db.prepare(`INSERT INTO historico_pedidos (tenant_id, pedido_id, usuario_id, evento, descricao)
        VALUES (?, ?, ?, 'Orcamento editado', 'Dados comerciais e custos do orçamento atualizados')`).run(tenantId, pedidoId, usuarioId)
      registrarAuditoria(db, {
        tenantId, usuarioId,
        entidade: 'Pedido', entidadeId: pedidoId, acao: 'EDITAR',
        descricao: `Orçamento ${atual.numero_orcamento ?? `#${pedidoId}`} editado`,
      })
    })
    atualizar.immediate()

    revalidatePath('/')
    revalidatePath('/orcamentos')
    revalidatePath(`/pedidos/${pedidoId}`)
    return { success: true, message: 'Orçamento atualizado com segurança!', pedidoId, valorTotal }
  } catch (err) {
    if (err instanceof Error && err.message === 'UNAUTHORIZED') return { success: false, message: 'Faça login para editar orçamentos.' }
    if (err instanceof Error && err.message === 'FORBIDDEN') return { success: false, message: 'Seu perfil não pode editar orçamentos.' }
    if (err instanceof Error && err.message === 'NOT_FOUND') return { success: false, message: 'Orçamento não encontrado.' }
    if (err instanceof Error && err.message === 'NOT_EDITABLE') {
      return { success: false, message: 'Somente orçamentos em rascunho ou enviados, sem pagamentos e sem produção iniciada, podem ser editados.' }
    }
    if (err instanceof Error && err.message.startsWith('INSUFFICIENT_FINISHED_STOCK'))
      return { success: false, message: 'O estoque acabado mudou durante a reserva. Atualize e tente novamente.' }
    console.error('[atualizarOrcamento]', err)
    return { success: false, message: 'Erro interno ao atualizar. Tente novamente.' }
  }
}

// --- Kanban (Producao) ---

export type PedidoKanban = Omit<PedidoResumo, 'materiais'> & {
  materiais: Array<{ nome: string; cor: string; peso_gasto_gramas: number; estoque: number }>
}

export async function getPedidosKanban(): Promise<PedidoKanban[]> {
  const sessao = await exigirSessao()
  const TENANT_ID = sessao.tenantId

  const pedidos = db
    .prepare(
      `SELECT
         p.id, p.impressora_id, capas.capa_id, capas.capa_produto_id,
         (SELECT fc.arquivo_id FROM pedido_fotos_capa fc WHERE fc.pedido_id=p.id AND fc.tenant_id=p.tenant_id) AS foto_capa_id,
         (SELECT a.id FROM arquivos_producao a
          WHERE a.tenant_id = p.tenant_id AND a.ativo = 1 AND a.extensao = '.3mf'
            AND (a.pedido_id = p.id OR (a.produto_id = p.produto_id AND a.produto_versao_id = p.produto_versao_id))
          ORDER BY a.id DESC LIMIT 1) AS arquivo_3mf_id,
         p.nome_da_peca,
         c.nome  AS cliente_nome,
         c.telefone AS cliente_telefone,
         (SELECT json_group_array(json_object(
            'nome', f.material || ' ' || f.cor,
            'cor', f.cor,
            'peso_gasto_gramas', pf.peso_gasto_gramas,
            'estoque', COALESCE(f.estoque_gramas, f.peso_rolo_gramas)
          ) ORDER BY pf.id)
          FROM pedido_filamentos pf
          JOIN filamentos f ON f.id = pf.filamento_id AND f.tenant_id = p.tenant_id
          WHERE pf.pedido_id = p.id) AS materiais,
         COALESCE(
           (SELECT SUM(pf.peso_gasto_gramas)
            FROM pedido_filamentos pf
            WHERE pf.pedido_id = p.id), 0
         ) AS peso_total_gramas,
         p.tempo_impressao_horas,
         p.custo_filamento,
         p.custo_insumos,
         p.custo_energia,
         p.custo_embalagem,
         p.valor_reserva_maquina,
         p.taxa_operacional,
         p.desconto,
         p.frete_cobrado,
         p.frete_pago,
         p.valor_total_cobrado,
         p.status,
         p.data_pedido,
         p.data_entrega,
         p.numero_orcamento,
         p.orcamento_status,
         p.validade_orcamento,
         p.vencimento_em,
         p.parcelas,
         p.quantidade,
         p.quantidade_produzida,
         p.prioridade_producao,
         p.ordem_fila,
         COALESCE((SELECT SUM(e.quantidade) FROM entregas_pedido e
           WHERE e.pedido_id = p.id AND e.cancelada_em IS NULL), 0) AS quantidade_entregue,
         imp.nome AS impressora_nome,
         p.inicio_previsto,
         p.fim_previsto,
         p.valor_total_cobrado - p.custo_gerencial AS lucro_liquido,
         CASE WHEN p.valor_total_cobrado > 0 THEN
           (p.valor_total_cobrado - p.custo_gerencial) / p.valor_total_cobrado * 100 ELSE 0 END AS margem_percentual,
         COALESCE(
           (SELECT SUM(r.valor) FROM recebimentos r
            WHERE r.pedido_id = p.id AND r.estornado_em IS NULL), 0
         ) AS total_recebido
       FROM vw_pedidos_custeados p
       JOIN vw_capas_pedidos capas ON capas.tenant_id=p.tenant_id AND capas.pedido_id=p.id
       JOIN clientes c ON c.id = p.cliente_id
       LEFT JOIN impressoras imp ON imp.id = p.impressora_id
       WHERE p.tenant_id = ?
         AND p.orcamento_status = 'Aprovado'
         AND p.status IN ('Fila', 'Imprimindo', 'Acabamento', 'Finalizado')
         AND (p.status <> 'Finalizado' OR p.id IN (
           SELECT finalizado.id FROM pedidos finalizado
           WHERE finalizado.tenant_id = ?
             AND finalizado.orcamento_status = 'Aprovado'
             AND finalizado.status = 'Finalizado'
           ORDER BY datetime(COALESCE(NULLIF(finalizado.data_conclusao, ''), finalizado.data_pedido)) DESC,
             finalizado.id DESC
           LIMIT 5
         ))
       ORDER BY CASE p.status WHEN 'Imprimindo' THEN 0 WHEN 'Fila' THEN 1 WHEN 'Acabamento' THEN 2 ELSE 3 END,
         CASE WHEN p.status = 'Finalizado' THEN datetime(COALESCE(NULLIF(p.data_conclusao, ''), p.data_pedido)) END DESC,
         CASE WHEN p.status = 'Finalizado' THEN p.id END DESC,
         CASE p.prioridade_producao WHEN 'Urgente' THEN 0 WHEN 'Alta' THEN 1 ELSE 2 END,
         COALESCE(p.ordem_fila, p.id), p.data_pedido ASC`
    )
    .all(TENANT_ID, TENANT_ID) as PedidoResumo[]
  return pedidos.map(pedido => ({ ...pedido, materiais: JSON.parse(pedido.materiais) }))
}

export async function atualizarStatusPedido(pedidoId: number, novoStatus: string): Promise<ActionResult> {
  try {
    if (novoStatus === 'Finalizado') {
      const sessao = await exigirPerfil(['admin', 'operador'])
      finalizarPedidoNoBanco(db, sessao, pedidoId)
      for (const caminho of ['/producao', '/', '/orcamentos', '/estoque', `/pedidos/${pedidoId}`]) revalidatePath(caminho)
      return { success: true, message: 'Pedido finalizado com a baixa de estoque confirmada.' }
    }
    const transicoesPermitidas: Record<string, string[]> = {
      Fila: ['Imprimindo', 'Cancelado'],
      Imprimindo: ['Acabamento', 'Cancelado'],
      Acabamento: ['Finalizado', 'Cancelado'],
      Finalizado: ['Cancelado'],
      Cancelado: [],
    }
    if (!Number.isSafeInteger(pedidoId) || pedidoId <= 0) {
      return { success: false, message: 'Pedido inválido.' }
    }
    if (!(novoStatus in transicoesPermitidas)) {
      return { success: false, message: 'Status inválido.' }
    }

    const sessao = await exigirPerfil(['admin', 'operador'])
    if (novoStatus === 'Imprimindo') {
      const resultado = iniciarProducaoPedidoNoBanco(db, sessao, pedidoId)
      if (resultado === 'UNCHANGED') {
        return { success: true, message: 'O pedido já está em Imprimindo.' }
      }
      for (const caminho of ['/producao', '/', '/orcamentos', '/estoque', `/pedidos/${pedidoId}`]) {
        revalidatePath(caminho)
      }
      return { success: true, message: 'Status alterado para Imprimindo' }
    }

    const atualizar = db.transaction(() => {
      const pedido = db
        .prepare(`SELECT status, orcamento_status, quantidade, quantidade_produzida, atendimento_tipo
          FROM pedidos WHERE id = ? AND tenant_id = ?`)
        .get(pedidoId, sessao.tenantId) as {
          status: string; orcamento_status: string; quantidade: number; quantidade_produzida: number; atendimento_tipo: string
        } | undefined

      if (!pedido) throw new Error('NOT_FOUND')
      if (pedido.orcamento_status !== 'Aprovado') throw new Error('NOT_APPROVED')
      if (pedido.status === novoStatus) return 'UNCHANGED'
      if (!transicoesPermitidas[pedido.status]?.includes(novoStatus)) {
        throw new Error('INVALID_TRANSITION')
      }
      if (pedido.status === 'Finalizado' && novoStatus === 'Cancelado') {
        const movimentos = db.prepare(`
          SELECT tipo_item, item_id, lote_filamento_id, SUM(quantidade) AS quantidade
          FROM movimentos_estoque
          WHERE pedido_id = ? AND tenant_id = ? AND tipo = 'Saida'
          GROUP BY tipo_item, item_id, lote_filamento_id
        `).all(pedidoId, sessao.tenantId) as {
          tipo_item: 'Filamento' | 'Insumo'
          item_id: number
          lote_filamento_id: number | null
          quantidade: number
        }[]

        for (const movimento of movimentos) {
          const tabela = movimento.tipo_item === 'Filamento' ? 'filamentos' : 'insumos'
          const campo = movimento.tipo_item === 'Filamento' ? 'estoque_gramas' : 'estoque_atual'
          const fallback = movimento.tipo_item === 'Filamento'
            ? 'COALESCE(estoque_gramas, peso_rolo_gramas)'
            : 'estoque_atual'
          const row = db.prepare(`SELECT ${fallback} AS saldo FROM ${tabela} WHERE id = ? AND tenant_id = ?`)
            .get(movimento.item_id, sessao.tenantId) as { saldo: number } | undefined
          if (!row) throw new Error('STOCK_CHANGED')
          const saldoPosterior = row.saldo + movimento.quantidade
          if (movimento.tipo_item === 'Filamento' && movimento.lote_filamento_id) {
            const loteAtualizado = db.prepare(`
              UPDATE lotes_filamento SET saldo_gramas = saldo_gramas + ?
              WHERE id = ? AND tenant_id = ? AND filamento_id = ?
            `).run(
              movimento.quantidade, movimento.lote_filamento_id,
              sessao.tenantId, movimento.item_id,
            )
            if (loteAtualizado.changes !== 1) throw new Error('STOCK_CHANGED')
          }
          db.prepare(`UPDATE ${tabela} SET ${campo} = ? WHERE id = ? AND tenant_id = ?`)
            .run(saldoPosterior, movimento.item_id, sessao.tenantId)
          db.prepare(`
            INSERT INTO movimentos_estoque (
              tenant_id, usuario_id, tipo_item, item_id, lote_filamento_id,
              pedido_id, tipo, quantidade,
              saldo_anterior, saldo_posterior, motivo
            ) VALUES (?, ?, ?, ?, ?, ?, 'Reversao', ?, ?, ?, 'Estorno por cancelamento do pedido')
          `).run(
            sessao.tenantId, sessao.usuarioId, movimento.tipo_item, movimento.item_id,
            movimento.lote_filamento_id, pedidoId,
            movimento.quantidade, row.saldo, saldoPosterior,
          )
        }
      }

      if (novoStatus === 'Cancelado' && pedido.atendimento_tipo === 'Estoque') {
        liberarOuDevolverPedidoEstoqueNoBanco(db, sessao, pedidoId, `cancelamento-pedido-${pedidoId}`)
      }

      const res = db
        .prepare(
          `UPDATE pedidos
           SET status = ?,
               quantidade_produzida = CASE
                 WHEN ? = 'Finalizado' THEN quantidade
                 ELSE quantidade_produzida
               END,
               data_conclusao = CASE
                 WHEN ? = 'Finalizado' THEN strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                 ELSE data_conclusao
               END
           WHERE id = ? AND tenant_id = ? AND status = ?`,
        )
        .run(novoStatus, novoStatus, novoStatus, pedidoId, sessao.tenantId, pedido.status)

      if (res.changes !== 1) throw new Error('STATUS_CHANGED')
      db.prepare(`
        INSERT INTO historico_pedidos (tenant_id, pedido_id, usuario_id, evento, descricao)
        VALUES (?, ?, ?, 'Status de produção', ?)
      `).run(sessao.tenantId, pedidoId, sessao.usuarioId, `${pedido.status} → ${novoStatus}`)
      registrarAuditoria(db, {
        tenantId: sessao.tenantId, usuarioId: sessao.usuarioId,
        entidade: 'Pedido', entidadeId: pedidoId, acao: 'STATUS_PRODUCAO',
        descricao: `${pedido.status} → ${novoStatus}`,
      })
      return 'UPDATED'
    })

    try {
      const resultado = atualizar()
      if (resultado === 'UNCHANGED') {
        return { success: true, message: `O pedido já está em ${novoStatus}.` }
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : ''
      if (message === 'NOT_FOUND') {
        return { success: false, message: 'Pedido não encontrado.' }
      }
      if (message === 'INVALID_TRANSITION') {
        return { success: false, message: 'Essa mudança de status não é permitida.' }
      }
      if (message === 'NOT_APPROVED') {
        return { success: false, message: 'Aprove o orçamento antes de iniciar a produção.' }
      }
      if (message.startsWith('INCOMPLETE_PRODUCTION:')) {
        const [, produzida, total] = message.split(':')
        return { success: false, message: `Ainda existem ${Number(total) - Number(produzida)} unidade(s) para produzir. Atualize o progresso antes de finalizar.` }
      }
      if (message.startsWith('INSUFFICIENT_STOCK:')) {
        return {
          success: false,
          message: `Estoque insuficiente de ${message.slice('INSUFFICIENT_STOCK:'.length)}.`,
        }
      }
      if (message === 'STOCK_CHANGED' || message === 'STATUS_CHANGED') {
        return { success: false, message: 'Os dados mudaram durante a operação. Tente novamente.' }
      }
      throw err
    }

    revalidatePath('/producao')
    revalidatePath('/')
    revalidatePath('/orcamentos')
    revalidatePath('/estoque')
    revalidatePath(`/pedidos/${pedidoId}`)
    return { success: true, message: `Status alterado para ${novoStatus}` }
  } catch (err) {
    const mensagem = mensagemErroInicioProducao(err) ?? mensagemErroFechamento(err)
    if (mensagem) return { success: false, message: mensagem }
    console.error('[atualizarStatusPedido]', err)
    return { success: false, message: 'Erro interno ao atualizar status.' }
  }
}

export async function excluirPedido(pedidoId: number): Promise<ActionResult> {
  try {
    const sessao = await exigirPerfil(['admin', 'operador'])
    const tenantId = sessao.tenantId
    const usuarioId = sessao.usuarioId
    if (!Number.isSafeInteger(pedidoId) || pedidoId <= 0) {
      return { success: false, message: 'Pedido inválido.' }
    }

    const excluir = db.transaction(() => {
      const pedido = db.prepare(`
        SELECT id, numero_orcamento, nome_da_peca, status, atendimento_tipo
        FROM pedidos
        WHERE id = ? AND tenant_id = ?
      `).get(pedidoId, tenantId) as {
        id: number
        numero_orcamento: string | null
        nome_da_peca: string
        status: string
        atendimento_tipo: string
      } | undefined

      if (!pedido) throw new Error('NOT_FOUND')

      // Restaura somente o saldo de estoque que ainda estiver efetivamente
      // baixado por este pedido. Se ele já foi cancelado/revertido, o saldo
      // líquido é zero e nada é devolvido novamente.
      const movimentos = db.prepare(`
        SELECT
          tipo_item,
          item_id,
          lote_filamento_id,
          SUM(
            CASE
              WHEN tipo = 'Saida' THEN quantidade
              WHEN tipo = 'Reversao' THEN -quantidade
              ELSE 0
            END
          ) AS quantidade
        FROM movimentos_estoque
        WHERE pedido_id = ? AND tenant_id = ?
        GROUP BY tipo_item, item_id, lote_filamento_id
        HAVING SUM(
          CASE
            WHEN tipo = 'Saida' THEN quantidade
            WHEN tipo = 'Reversao' THEN -quantidade
            ELSE 0
          END
        ) > 0.0005
      `).all(pedidoId, tenantId) as {
        tipo_item: 'Filamento' | 'Insumo'
        item_id: number
        lote_filamento_id: number | null
        quantidade: number
      }[]

      const referencia = pedido.numero_orcamento || `#${pedido.id}`
      for (const movimento of movimentos) {
        if (movimento.tipo_item === 'Filamento') {
          const atual = db.prepare(`
            SELECT COALESCE(estoque_gramas, peso_rolo_gramas) AS saldo
            FROM filamentos WHERE id = ? AND tenant_id = ?
          `).get(movimento.item_id, tenantId) as { saldo: number } | undefined
          if (!atual) throw new Error('STOCK_CHANGED')

          if (movimento.lote_filamento_id) {
            const lote = db.prepare(`
              UPDATE lotes_filamento
              SET saldo_gramas = saldo_gramas + ?
              WHERE id = ? AND tenant_id = ? AND filamento_id = ?
            `).run(
              movimento.quantidade,
              movimento.lote_filamento_id,
              tenantId,
              movimento.item_id,
            )
            if (lote.changes !== 1) throw new Error('STOCK_CHANGED')
          }

          const saldoPosterior = atual.saldo + movimento.quantidade
          db.prepare(`
            UPDATE filamentos
            SET estoque_gramas = ?
            WHERE id = ? AND tenant_id = ?
          `).run(saldoPosterior, movimento.item_id, tenantId)

          db.prepare(`
            INSERT INTO movimentos_estoque (
              tenant_id, usuario_id, tipo_item, item_id, lote_filamento_id,
              pedido_id, tipo, quantidade, saldo_anterior, saldo_posterior, motivo
            ) VALUES (?, ?, 'Filamento', ?, ?, NULL, 'Reversao', ?, ?, ?, ?)
          `).run(
            tenantId,
            usuarioId,
            movimento.item_id,
            movimento.lote_filamento_id,
            movimento.quantidade,
            atual.saldo,
            saldoPosterior,
            `Estorno por exclusão do pedido ${referencia}`,
          )
        } else {
          const atual = db.prepare(`
            SELECT estoque_atual AS saldo
            FROM insumos WHERE id = ? AND tenant_id = ?
          `).get(movimento.item_id, tenantId) as { saldo: number } | undefined
          if (!atual) throw new Error('STOCK_CHANGED')

          const saldoPosterior = atual.saldo + movimento.quantidade
          db.prepare(`
            UPDATE insumos SET estoque_atual = ?
            WHERE id = ? AND tenant_id = ?
          `).run(saldoPosterior, movimento.item_id, tenantId)

          db.prepare(`
            INSERT INTO movimentos_estoque (
              tenant_id, usuario_id, tipo_item, item_id, pedido_id,
              tipo, quantidade, saldo_anterior, saldo_posterior, motivo
            ) VALUES (?, ?, 'Insumo', ?, NULL, 'Reversao', ?, ?, ?, ?)
          `).run(
            tenantId,
            usuarioId,
            movimento.item_id,
            movimento.quantidade,
            atual.saldo,
            saldoPosterior,
            `Estorno por exclusão do pedido ${referencia}`,
          )
        }
      }

      if (pedido.atendimento_tipo === 'Estoque') {
        liberarOuDevolverPedidoEstoqueNoBanco(db, sessao, pedidoId, `excluir-pedido-${pedidoId}`)
        db.prepare('DELETE FROM reservas_produtos_acabados WHERE pedido_id = ? AND tenant_id = ?')
          .run(pedidoId, tenantId)
      }

      // Modelos usam RESTRICT para proteger o pedido de origem; ao excluir o
      // pedido, o modelo correspondente também precisa ser removido.
      db.prepare('DELETE FROM modelos_orcamento WHERE pedido_id = ? AND tenant_id = ?')
        .run(pedidoId, tenantId)

      // Mantém o livro de movimentos de estoque, mas sem apontar para um pedido
      // que deixará de existir.
      db.prepare('UPDATE movimentos_estoque SET pedido_id = NULL WHERE pedido_id = ?')
        .run(pedidoId)

      const resultado = db.prepare('DELETE FROM pedidos WHERE id = ? AND tenant_id = ?')
        .run(pedidoId, tenantId)
      if (resultado.changes !== 1) throw new Error('NOT_FOUND')

      registrarAuditoria(db, {
        tenantId,
        usuarioId,
        entidade: 'Pedido',
        entidadeId: pedidoId,
        acao: 'EXCLUIR',
        descricao: `Pedido ${referencia} excluído permanentemente`,
        detalhes: {
          nomeDaPeca: pedido.nome_da_peca,
          statusAnterior: pedido.status,
          movimentosEstornados: movimentos.length,
        },
      })
    })

    try {
      excluir.immediate()
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : ''
      if (message === 'NOT_FOUND') {
        return { success: false, message: 'Pedido não encontrado.' }
      }
      if (message === 'STOCK_CHANGED') {
        return {
          success: false,
          message: 'Não foi possível reconciliar o estoque deste pedido. Atualize a página e tente novamente.',
        }
      }
      throw error
    }

    revalidatePath('/')
    revalidatePath('/orcamentos')
    revalidatePath('/producao')
    revalidatePath('/financeiro')
    revalidatePath('/estoque')
    revalidatePath(`/pedidos/${pedidoId}`)
    return { success: true, message: 'Pedido excluído permanentemente.' }
  } catch (error) {
    if (error instanceof Error && error.message === 'UNAUTHORIZED') return { success: false, message: 'Faça login para excluir pedidos.' }
    if (error instanceof Error && error.message === 'FORBIDDEN') return { success: false, message: 'Seu perfil não pode excluir pedidos.' }
    console.error('[excluirPedido]', error)
    return { success: false, message: 'Erro interno ao excluir o pedido.' }
  }
}
