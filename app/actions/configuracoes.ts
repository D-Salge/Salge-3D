'use server'

import db from '@/lib/db'
import { revalidatePath } from 'next/cache'
import { exigirPerfil, exigirSessao } from '@/lib/session'
import { registrarAuditoria } from '@/lib/auditoria'

export interface ConfiguracoesTenant {
  nome: string
  meta_mensal: number
  meta_lucro_mensal: number
  meta_pedidos_mensal: number
  dias_cliente_inativo: number
  dias_followup_orcamento: number
  dias_pos_venda: number
  taxa_operacional: number
  custo_hora_maquina: number
  tarifa_energia_kwh: number
  potencia_impressora_w: number
  saldo_inicial_caixa: number
  margem_perdas_padrao: number
  taxa_venda_padrao: number
  valor_hora_trabalho: number
  fator_b2c_personalizado: number
  fator_b2c_lote: number
  fator_b2b_piloto: number
  fator_b2b_recorrente: number
  pedido_minimo_b2b: number
}

export interface ActionResult {
  success: boolean
  message: string
}

export type BasePreco = Pick<ConfiguracoesTenant,
  'tarifa_energia_kwh' | 'potencia_impressora_w' | 'custo_hora_maquina' | 'valor_hora_trabalho'>

export async function salvarBasePreco(base: BasePreco): Promise<ActionResult> {
  const { tenantId, usuarioId } = await exigirPerfil(['admin'])
  const valores = [base.tarifa_energia_kwh, base.potencia_impressora_w, base.custo_hora_maquina, base.valor_hora_trabalho]
  if (valores.some(n => !Number.isFinite(n) || n < 0 || n > 1000000) || base.potencia_impressora_w <= 0) {
    return { success: false, message: 'Verifique os custos e a potência da impressora.' }
  }
  db.transaction(() => {
    db.prepare(`UPDATE tenants SET tarifa_energia_kwh = ?, potencia_impressora_w = ?,
      custo_hora_maquina = ?, valor_hora_trabalho = ? WHERE id = ?`).run(...valores, tenantId)
    registrarAuditoria(db, { tenantId, usuarioId, entidade: 'Tenant', entidadeId: tenantId,
      acao: 'BASE_PRECO', descricao: 'Base de precificação conferida no painel' })
  }).immediate()
  for (const rota of ['/', '/configuracoes', '/orcamentos', '/relatorios', '/agenda']) revalidatePath(rota)
  return { success: true, message: 'Base de precificação salva.' }
}

export async function getConfiguracoes(): Promise<ConfiguracoesTenant> {
  const sessao = await exigirSessao()
  const TENANT_ID = sessao.tenantId

  return db
    .prepare(
      `SELECT nome, meta_mensal, meta_lucro_mensal, meta_pedidos_mensal,
              dias_cliente_inativo, dias_followup_orcamento, dias_pos_venda,
              taxa_operacional, custo_hora_maquina,
              tarifa_energia_kwh, potencia_impressora_w, saldo_inicial_caixa,
              margem_perdas_padrao, taxa_venda_padrao, valor_hora_trabalho,
              fator_b2c_personalizado, fator_b2c_lote, fator_b2b_piloto,
              fator_b2b_recorrente, pedido_minimo_b2b
       FROM tenants
       WHERE id = ?`
    )
    .get(TENANT_ID) as ConfiguracoesTenant
}

export async function salvarConfiguracoes(data: ConfiguracoesTenant): Promise<ActionResult> {
  const sessao = await exigirPerfil(['admin'])
  const TENANT_ID = sessao.tenantId

  try {
    const nonNegative = [
      data.meta_mensal, data.meta_lucro_mensal, data.meta_pedidos_mensal,
      data.dias_cliente_inativo, data.dias_followup_orcamento, data.dias_pos_venda,
      data.taxa_operacional, data.custo_hora_maquina,
      data.tarifa_energia_kwh, data.potencia_impressora_w, data.saldo_inicial_caixa,
      data.margem_perdas_padrao, data.taxa_venda_padrao, data.valor_hora_trabalho,
      data.pedido_minimo_b2b,
    ]
    const factors = [data.fator_b2c_personalizado, data.fator_b2c_lote, data.fator_b2b_piloto, data.fator_b2b_recorrente]
    if (!data.nome.trim() || nonNegative.some((value) => !Number.isFinite(value) || value < 0) || factors.some((value) => !Number.isFinite(value) || value <= 0)) {
      return { success: false, message: 'Os valores nao podem ser negativos.' }
    }
    if (data.margem_perdas_padrao > 1 || data.taxa_venda_padrao > 1) {
      return { success: false, message: 'Margem de perdas e taxa de venda devem ficar entre 0 e 1.' }
    }
    if (!Number.isSafeInteger(data.meta_pedidos_mensal) ||
        !Number.isSafeInteger(data.dias_cliente_inativo) ||
        !Number.isSafeInteger(data.dias_followup_orcamento) ||
        !Number.isSafeInteger(data.dias_pos_venda) ||
        data.dias_cliente_inativo < 1 || data.dias_cliente_inativo > 3650 ||
        data.dias_followup_orcamento < 1 || data.dias_followup_orcamento > 30 ||
        data.dias_pos_venda < 1 || data.dias_pos_venda > 90) {
      return { success: false, message: 'Metas ou períodos de relacionamento inválidos.' }
    }

    db.prepare(`
      UPDATE tenants
      SET nome                  = ?,
          meta_mensal           = ?,
          meta_lucro_mensal     = ?,
          meta_pedidos_mensal   = ?,
          dias_cliente_inativo  = ?,
          dias_followup_orcamento = ?,
          dias_pos_venda        = ?,
          taxa_operacional      = ?,
          custo_hora_maquina    = ?,
          tarifa_energia_kwh    = ?,
          potencia_impressora_w = ?,
          saldo_inicial_caixa   = ?,
          margem_perdas_padrao  = ?,
          taxa_venda_padrao     = ?,
          valor_hora_trabalho   = ?,
          fator_b2c_personalizado = ?,
          fator_b2c_lote        = ?,
          fator_b2b_piloto      = ?,
          fator_b2b_recorrente  = ?,
          pedido_minimo_b2b     = ?
      WHERE id = ?
    `).run(
      data.nome.trim(),
      data.meta_mensal,
      data.meta_lucro_mensal,
      data.meta_pedidos_mensal,
      data.dias_cliente_inativo,
      data.dias_followup_orcamento,
      data.dias_pos_venda,
      data.taxa_operacional,
      data.custo_hora_maquina,
      data.tarifa_energia_kwh,
      data.potencia_impressora_w,
      data.saldo_inicial_caixa,
      data.margem_perdas_padrao,
      data.taxa_venda_padrao,
      data.valor_hora_trabalho,
      data.fator_b2c_personalizado,
      data.fator_b2c_lote,
      data.fator_b2b_piloto,
      data.fator_b2b_recorrente,
      data.pedido_minimo_b2b,
      TENANT_ID,
    )

    revalidatePath('/')
    revalidatePath('/configuracoes')
    revalidatePath('/orcamentos')
    revalidatePath('/relatorios')
    revalidatePath('/agenda')

    return { success: true, message: 'Configuracoes salvas com sucesso!' }
  } catch (error) {
    console.error('[salvarConfiguracoes]', error)
    return { success: false, message: 'Erro interno ao salvar configuracoes.' }
  }
}
