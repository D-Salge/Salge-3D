'use client'

import Image from 'next/image'
import { useRef } from 'react'
import { X } from 'lucide-react'

export function MiniaturaKit({ src, nome }: { src: string; nome: string }) {
  const janela = useRef<HTMLDialogElement>(null)
  return (
    <>
      <button type="button" onClick={() => janela.current?.showModal()} aria-label={`Ampliar imagem de ${nome}`}
        className="size-12 shrink-0 rounded-lg border border-border bg-zinc-200 p-1 hover:border-accent focus-visible:ring-2 focus-visible:ring-accent">
        <Image unoptimized src={src} alt="" width={40} height={40} className="size-full object-contain" />
      </button>
      <dialog ref={janela} aria-label={nome}
        className="m-auto w-72 max-w-[90vw] rounded-2xl border border-border bg-card p-4 text-foreground backdrop:bg-black/70"
        onClick={e => { if (e.target === e.currentTarget) janela.current?.close() }}>
        <div className="mb-3 flex items-center justify-between gap-3">
          <strong className="min-w-0 break-words text-sm">{nome}</strong>
          <button type="button" aria-label="Fechar imagem" className="rounded-lg p-2 hover:bg-subtle" onClick={() => janela.current?.close()}>
            <X size={16} />
          </button>
        </div>
        <Image unoptimized src={src} alt={nome} width={256} height={256} className="aspect-square w-full rounded-xl bg-zinc-200 object-contain p-5" />
      </dialog>
    </>
  )
}
