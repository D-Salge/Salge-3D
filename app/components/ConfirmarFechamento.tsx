'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { confirmarFechamento } from '@/app/actions/fechamento-mensal'

export function ConfirmarFechamento({ mes, versao, previa }: { mes: string; versao: number; previa: string }) {
  const [mensagem, setMensagem] = useState('')
  const [ocupado, iniciar] = useTransition()
  const router = useRouter()
  return <form className="mt-5 grid gap-3" onSubmit={event => {
    event.preventDefault()
    const motivo = String(new FormData(event.currentTarget).get('motivo') ?? '')
    iniciar(async () => {
      try {
        const resultado = await confirmarFechamento(mes, versao, previa, motivo)
        setMensagem(resultado.mensagem)
        if (resultado.ok) router.refresh()
      } catch {
        setMensagem('Não foi possível confirmar. Atualize a prévia antes de tentar novamente.')
      }
    })
  }}>
    {versao > 0 && <label>Motivo da retificação
      <textarea required name="motivo" maxLength={500} className="mt-1 block w-full rounded-lg border border-border bg-background p-2" />
    </label>}
    <label className="flex items-start gap-2"><input type="checkbox" required className="mt-1" /> Conferi os lançamentos e os extratos deste mês.</label>
    <div className="flex flex-wrap gap-3">
      <button disabled={ocupado} className="rounded-lg bg-accent px-4 py-2 font-medium text-accent-foreground disabled:opacity-50">{versao ? 'Salvar retificação' : 'Fechar mês'}</button>
      <button type="button" onClick={() => router.refresh()} className="rounded-lg border border-border px-4 py-2">Atualizar prévia</button>
    </div>
    {mensagem && <p role="status">{mensagem}</p>}
  </form>
}
