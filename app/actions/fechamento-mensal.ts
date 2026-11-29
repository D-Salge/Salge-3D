'use server'

import { revalidatePath } from 'next/cache'
import db from '@/lib/db'
import { exigirPerfil } from '@/lib/session'
import { fecharMes, ErroFechamentoMensal } from '@/lib/fechamento-mensal.mjs'

export async function confirmarFechamento(mes: string, versao: number, previa: string, motivo: string) {
  const sessao = await exigirPerfil(['admin'])
  try {
    fecharMes(db, sessao, mes, versao, previa, motivo)
  } catch (erro) {
    if (erro instanceof ErroFechamentoMensal) {
      return { ok: false, mensagem: erro.message }
    }
    return { ok: false, mensagem: 'Falha ao salvar o fechamento. Atualize a página e confira o período.' }
  }
  revalidatePath('/financeiro/fechamento')
  return { ok: true, mensagem: 'Fechamento registrado.' }
}
