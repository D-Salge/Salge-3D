import { FileUp, Plus, Trash2 } from 'lucide-react'
import type { FilamentoCompleto } from '@/app/actions/filamentos'
import type { PlateInput } from '@/app/actions/pedidos'
import { gerarIdentificadorOperacao } from '@/lib/identificador-operacao'

type Cor = { id: string; filamento: string; gramas: number | ''; origem?: string; hex?: string }
export type FichaPeca = { minutos: number; cores: Cor[]; arquivo?: string; placa?: number | null }
export type LeituraKit = { destino: string; progresso: string; erros: string[]; resumo?: string; aviso?: string }
export type ImportacaoKit = {
  leitura: LeituraKit
  importar: (arquivos: File[], destino: string) => Promise<void>
}

export function SeletorFatiado({ destino, rotulo, leitura, importar, arquivo, soModelos }: ImportacaoKit & {
  destino: string; rotulo: string; arquivo?: string; soModelos?: boolean
}) {
  const local = leitura.destino === destino
  return (
    <div className="min-w-0 space-y-1 text-xs">
      <label className="relative inline-flex cursor-pointer items-center gap-1.5 overflow-hidden rounded-lg border border-border bg-background px-3 py-2 font-medium hover:border-accent focus-within:ring-2 focus-within:ring-accent">
        <FileUp size={15} /> {rotulo}
        <input type="file" accept={soModelos ? '.3mf' : '.3mf,.gcode'} multiple={['lote', 'tradicional', 'plates', 'mesa', 'referencia'].includes(destino)}
          className="absolute inset-0 w-full cursor-pointer opacity-0" aria-label={rotulo}
          disabled={Boolean(leitura.progresso)}
          onChange={e => {
            const arquivos = Array.from(e.target.files ?? [])
            e.target.value = ''
            return importar(arquivos, destino)
          }} />
      </label>
      {local && leitura.progresso && <p role="status" className="break-all text-accent">{leitura.progresso}</p>}
      {local && leitura.resumo && <p role="status" className="text-success">{leitura.resumo}</p>}
      {local && leitura.aviso && <p role="status" className="leading-5 text-warning">{leitura.aviso}</p>}
      {local && leitura.erros.map((erro, i) => <p key={i} role="alert" className="break-words text-destructive">{erro}</p>)}
      {arquivo && <p className="break-all text-muted-foreground">{arquivo}</p>}
    </div>
  )
}

export function CorDoArquivo({ origem, hex, selecionado }: { origem: string; hex?: string; selecionado: boolean }) {
  return <span className={`flex items-center gap-1.5 text-[11px] ${selecionado ? 'text-muted-foreground' : 'text-warning'}`}>
    {hex && <span className="size-3 shrink-0 rounded-full border border-border" style={{ backgroundColor: hex }} />}
    <span className="break-words">{origem} · {selecionado ? 'Confira o filamento' : 'Escolha o filamento'}</span>
  </span>
}

export function fichaInicial(id: string, placa?: PlateInput): FichaPeca {
  return {
    minutos: placa?.tempo_execucao_minutos ?? 0,
    cores: placa?.filamentos.map((cor, i) => ({
      id: id + '-' + i, filamento: String(cor.filamento_id), gramas: cor.gramas_por_execucao,
    })) ?? [{ id, filamento: '', gramas: '' }],
  }
}

const campo = 'h-10 min-w-0 rounded-lg border border-border bg-background px-2 text-sm text-foreground'

export function TempoImpressao({ minutos, alterar, rotulo }: {
  minutos: number; alterar: (minutos: number) => void; rotulo: string
}) {
  const horas = Math.floor(minutos / 60)
  const resto = minutos % 60
  return (
    <div className="flex gap-2">
      <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted-foreground">
        Horas
        <input className={campo} type="number" min={0} max={10000} step={1} placeholder="0"
          aria-label={`Horas ${rotulo}`} value={horas || ''}
          onChange={e => {
            const n = Number(e.target.value)
            if (Number.isInteger(n) && n >= 0 && n <= 10000) alterar(n * 60 + resto)
          }} />
      </label>
      <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted-foreground">
        Minutos
        <input className={campo} type="number" min={0} max={59} step={1} placeholder="0"
          aria-label={`Minutos ${rotulo}`} value={resto || ''}
          onChange={e => {
            const n = Number(e.target.value)
            if (Number.isInteger(n) && n >= 0 && n < 60) alterar(horas * 60 + n)
          }} />
      </label>
    </div>
  )
}

export function ImpressaoPecaKit({ ficha, alterar, filamentos, numero, custo, lucro, destino, leitura, importar }: ImportacaoKit & {
  ficha: FichaPeca; alterar: (ficha: FichaPeca) => void; filamentos: FilamentoCompleto[]
  numero: number; custo: string | null; lucro: string | null; destino: string
}) {
  const rotulo = `do modelo ${numero}`
  function atualizarCor(id: string, valores: Partial<Cor>) {
    alterar({ ...ficha, cores: ficha.cores.map(cor => cor.id === id ? { ...cor, ...valores } : cor) })
  }
  return (
    <div className="basis-full space-y-3 rounded-lg bg-subtle p-3">
      <SeletorFatiado destino={destino} rotulo={`Importar 3MF do modelo ${numero}`}
        leitura={leitura} importar={importar} arquivo={ficha.arquivo} />
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-40">
          <TempoImpressao minutos={ficha.minutos} rotulo={rotulo} alterar={minutos => alterar({ ...ficha, minutos })} />
        </div>
        <div className="min-w-0 flex-[1_1_16rem] space-y-2">
          {ficha.cores.map((cor, i) => (
            <div key={cor.id} className="flex flex-wrap items-end gap-2">
              <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted-foreground">
                Filamento
                <select className={campo} required value={cor.filamento} aria-label={`Filamento ${i + 1} ${rotulo}`}
                  onChange={e => atualizarCor(cor.id, { filamento: e.target.value })}>
                  <option value="" disabled>Selecione...</option>
                  {filamentos.map(f => (
                    <option key={f.id} value={f.id} disabled={ficha.cores.some(c => c.id !== cor.id && Number(c.filamento) === f.id)}>
                      {f.material} {f.cor}{f.marca ? ' · ' + f.marca : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex w-20 flex-col gap-1 text-xs text-muted-foreground">
                Gramas
                <input className={campo} required type="number" min="0.001" max="100000" step="0.001" inputMode="decimal"
                  aria-label={`Gramas ${i + 1} ${rotulo}`} value={cor.gramas}
                  onChange={e => atualizarCor(cor.id, { gramas: e.target.value === '' ? '' : Number(e.target.value) })} />
              </label>
              {ficha.cores.length > 1 && (
                <button type="button" aria-label={`Remover filamento ${i + 1} ${rotulo}`}
                  className="py-3 text-muted-foreground hover:text-destructive"
                  onClick={() => alterar({ ...ficha, cores: ficha.cores.filter(c => c.id !== cor.id) })}>
                  <Trash2 size={15} />
                </button>
              )}
              {cor.origem && <div className="basis-full"><CorDoArquivo origem={cor.origem} hex={cor.hex} selecionado={!!cor.filamento} /></div>}
            </div>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <button type="button" aria-label={`Adicionar filamento ${rotulo}`}
          className="inline-flex items-center gap-1 text-muted-foreground hover:text-accent disabled:opacity-40"
          disabled={ficha.cores.length >= Math.min(16, filamentos.length)}
          onClick={() => alterar({ ...ficha, cores: [...ficha.cores, { id: gerarIdentificadorOperacao('cor'), filamento: '', gramas: '' }] })}>
          <Plus size={14} /> Outra cor
        </button>
        {custo && <span className="tabular-nums">Custo por peça {custo}{lucro && ` · Lucro estimado ${lucro}`}</span>}
      </div>
    </div>
  )
}
