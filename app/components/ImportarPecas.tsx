'use client'

import { useRef, useState } from 'react'
import Link from 'next/link'
import { FileUp, Trash2 } from 'lucide-react'
import { importarPecas, type PecaImportada } from '@/app/actions/catalogo'
import type { FilamentoCompleto } from '@/app/actions/filamentos'
import type { ControleEtapa } from './PrimeirosPassos'

type Peca = Omit<PecaImportada, 'cores'> & {
  arquivo: string
  incluir: boolean
  cores: { itemId: number; gramas: number; hex: string; material: string }[]
}

function duracao(valor: number) {
  const s = Math.round(valor)
  return [Math.floor(s / 3600) + 'h', Math.floor(s / 60) % 60 + 'min', s % 60 + 's'].join(' ')
}

export function ImportarPecas({ filamentos, ocupado, executar }: ControleEtapa & { filamentos: FilamentoCompleto[] }) {
  const seletor = useRef<HTMLInputElement>(null)
  const [pecas, editar] = useState<Peca[]>([])
  const [erros, avisar] = useState<string[]>([])
  const [lendo, ler] = useState('')
  const [arrastando, arrastar] = useState(false)
  const selecionadas = pecas.filter(p => p.incluir)

  async function carregar(arquivos: File[]) {
    if (ocupado || lendo || !arquivos.length) return
    if (arquivos.length + pecas.length > 30) return avisar(['Escolha até 30 arquivos por vez.'])
    const novas: Peca[] = []
    const falhas: string[] = []
    try {
      ler('Abrindo arquivos…')
      const { lerFatiado, sugerirMaterial } = await import('@/lib/arquivos-fatiados.mjs')
      for (const arquivo of arquivos) {
        ler(arquivo.name)
        try {
          const dados = await lerFatiado(arquivo)
          if (dados.cores.length > 100) throw new Error('O arquivo excede 100 entradas de cor.')
          novas.push({
            arquivo: arquivo.name, incluir: true, categoria: '', segundos: dados.segundos,
            nome: arquivo.name.replace(/(?:\.gcode)?\.3mf$|\.gcode$/i, '').replace(/_/g, ' ').trim(),
            cores: dados.cores.map(c => ({ ...c, itemId: sugerirMaterial(c, filamentos) })),
          })
        } catch (e) {
          falhas.push(arquivo.name + ' — ' + (e instanceof Error ? e.message : 'Não foi possível ler este arquivo.'))
        }
      }
      editar([...pecas, ...novas])
      avisar(falhas)
    } catch {
      avisar(['Não foi possível abrir o leitor. Recarregue a página e tente novamente.'])
    } finally {
      ler('')
    }
  }
  function alterar(i: number, dados: Partial<Peca>) {
    editar(pecas.map((p, j) => j === i ? { ...p, ...dados } : p))
  }

  return <form className="guia-conteudo" onSubmit={e => {
    e.preventDefault()
    executar(() => importarPecas(selecionadas))
  }}>
    <p>Cada arquivo vira uma peça com o tempo e o consumo de todas as placas e objetos. Você define o preço depois, em Orçamentos.</p>
    {!filamentos.length && <p className="guia-erro">Para associar as cores, primeiro <Link href="/filamentos">cadastre os filamentos</Link>.</p>}
    <input ref={seletor} hidden type="file" multiple accept=".gcode,.3mf" onChange={e => {
      carregar(Array.from(e.target.files ?? []))
      e.target.value = ''
    }}/>
    <button className="guia-soltar" type="button" data-ativo={arrastando} disabled={!!lendo || ocupado}
      onClick={() => seletor.current?.click()} onDragOver={e => { e.preventDefault(); arrastar(true) }}
      onDragLeave={() => arrastar(false)} onDrop={e => {
        e.preventDefault()
        arrastar(false)
        carregar(Array.from(e.dataTransfer.files))
      }}>
      <FileUp size={24}/><strong>{lendo ? 'Lendo ' + lendo : 'Solte aqui ou selecione os arquivos'}</strong>
      <small>Até 30 arquivos · G-code ou 3MF fatiado (até 96 MB por 3MF)</small>
    </button>
    {erros.map((erro, i) => <p role="alert" key={i} className="guia-erro">{erro}</p>)}
    {pecas.map((p, i) => <fieldset className="guia-caixa" key={i} disabled={ocupado || !!lendo}>
      <div className="guia-resumo">
        <label className="guia-marcar"><input type="checkbox" checked={p.incluir}
          onChange={e => alterar(i, { incluir: e.target.checked })}/>{p.arquivo}</label>
        <button type="button" aria-label={'Remover ' + p.arquivo} onClick={() => editar(pecas.filter(q => q !== p))}><Trash2 size={16}/></button>
      </div>
      <strong>{duracao(p.segundos)} · {p.cores.reduce((s, c) => s + c.gramas, 0).toLocaleString('pt-BR')} g</strong>
      <div className="guia-dupla">
        <label>Nome da peça<input disabled={!p.incluir} required maxLength={160} value={p.nome}
          onChange={e => alterar(i, { nome: e.target.value })}/></label>
        <label>Categoria<input disabled={!p.incluir} maxLength={80} placeholder="Opcional" value={p.categoria}
          onChange={e => alterar(i, { categoria: e.target.value })}/></label>
      </div>
      {p.cores.map((c, j) => <label className="guia-material" key={j}>
        <span><i className="guia-cor" style={{ background: c.hex }}/> {c.material} {c.hex || 'Cor ' + (j + 1)} · {c.gramas.toLocaleString('pt-BR')} g</span>
        <select disabled={!p.incluir} required value={c.itemId || ''} onChange={e => alterar(i, {
          cores: p.cores.map((cor, k) => k === j ? { ...cor, itemId: Number(e.target.value) } : cor),
        })}>
          <option value="">Escolha um filamento</option>
          {filamentos.map(f => <option key={f.id} value={f.id}>{f.material} {f.cor} {f.marca} · {f.peso_rolo_gramas} g</option>)}
        </select>
      </label>)}
      {p.incluir && p.cores.some(c => !c.itemId) && <small className="guia-erro">Escolha o material de cada cor para incluir esta peça.</small>}
    </fieldset>)}
    {pecas.length > 0 && <div className="guia-acoes">
      <small>Confira os materiais sugeridos antes de criar as fichas.</small>
      <button className="sg-cta" disabled={!!lendo || ocupado || !selecionadas.length || selecionadas.some(p => p.cores.some(c => !c.itemId))}>
        Criar peças ({selecionadas.length})</button>
    </div>}
  </form>
}
