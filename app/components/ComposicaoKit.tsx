import type { ItemKitInterno } from '@/lib/miniaturas-kit.mjs'
import { MiniaturaKit } from './MiniaturaKit'

const moeda = (preco: number) => preco.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

export function ComposicaoKit({ composicao, quantidade }: { composicao: ItemKitInterno[]; quantidade: number }) {
  const total = composicao.reduce((soma, item) => soma + item.quantidade, 0) * quantidade
  return (
    <section className="mb-6 rounded-xl border border-border p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{quantidade === 1 ? 'Peças do kit' : 'Composição de cada kit'}</h2>
        <span className="text-xs text-muted-foreground">
          {quantidade} {quantidade === 1 ? 'kit' : 'kits'} · {total} {total === 1 ? 'peça' : 'peças'} no total
        </span>
      </div>
      <ul className="mt-3 divide-y divide-border text-sm text-secondary-foreground">
        {composicao.map((item, indice) => (
          <li key={indice} className="flex items-center justify-between gap-3 py-2">
            {item.miniatura && <MiniaturaKit src={item.miniatura} nome={item.nome} />}
            <span className="min-w-0 flex-1 break-words">{item.quantidade} × {item.nome}</span>
            {item.preco_unitario !== null && (
              <span className="shrink-0 text-right tabular-nums">
                {item.quantidade > 1 && <small className="mr-2 block text-muted-foreground sm:inline">{moeda(item.preco_unitario)} cada</small>}
                {moeda(item.quantidade * item.preco_unitario)}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
