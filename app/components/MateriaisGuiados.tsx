'use client'

import { useState } from 'react'
import { Plus, Sparkles } from 'lucide-react'
import { confirmarFilamentos, interpretarCompra, type EntradaFilamento, type FilamentoCompleto } from '@/app/actions/filamentos'
import { chaveFilamento, corFilamento } from '@/lib/cores-filamento.mjs'
import type { ControleEtapa } from './PrimeirosPassos'

type Linha = Omit<EntradaFilamento, 'id'> & { incluir: boolean }
const vazia: Linha = { material: '', marca: '', cor: '', gramas: 1000, rolos: 1, preco: 0, incluir: true }
const exemplo = '3 rolos de PLA preto da 3DFila a R$ 90 cada.\n1 rolo de PETG branco gelo da Voolt3D de 750 g por R$ 85.'

export function MateriaisGuiados({ filamentos, ocupado, executar }: ControleEtapa & { filamentos: FilamentoCompleto[] }) {
  const [texto, escrever] = useState('')
  const [linhas, editar] = useState<Linha[]>([])
  const [lendo, ler] = useState(false)
  const [erro, avisar] = useState('')
  const semCusto = filamentos.filter(f => !f.preco_rolo)

  async function interpretar() {
    ler(true)
    avisar('')
    try {
      const resposta = await interpretarCompra(texto)
      avisar(resposta.erro)
      editar(resposta.itens.map(item => ({ ...item, incluir: true })))
    } catch {
      avisar('Não foi possível ler sua compra. Tente novamente ou use o cadastro manual.')
    } finally {
      ler(false)
    }
  }

  if (!linhas.length) return <div className="guia-conteudo">
    <label>O que você comprou?
      <textarea rows={5} value={texto} maxLength={3000} disabled={lendo} placeholder={exemplo}
        onChange={e => escrever(e.target.value)}/>
    </label>
    <small>A IA local prepara a tabela. Você pode corrigir cada linha antes de dar entrada no estoque.</small>
    {erro && <p role="alert" className="guia-erro">{erro}</p>}
    <div className="guia-acoes">
      <button disabled={lendo} onClick={() => editar([vazia])}>Cadastrar manualmente</button>
      <button disabled={!texto.trim() || lendo} className="sg-cta" onClick={interpretar}>
        <Sparkles size={16}/>{lendo ? 'Lendo sua compra…' : 'Preencher com IA'}
      </button>
    </div>
    {semCusto.length > 0 && <button className="guia-resumo" disabled={lendo}
      onClick={() => editar(semCusto.slice(0, 40).map(f => ({
        ...vazia, material: f.material, cor: f.cor, marca: f.marca ?? '', rolos: 0, gramas: f.peso_rolo_gramas,
      })))}>
      Já estão no estoque? <b>Preencher custos pendentes ({Math.min(40, semCusto.length)})</b>
    </button>}
  </div>

  const revisao = linhas.map(l => {
    const chave = chaveFilamento(l, l.gramas)
    const opcoes = filamentos.filter(f => chaveFilamento(f, f.peso_rolo_gramas) === chave)
    const atual = opcoes[0]
    const precoAtual = atual?.preco_rolo.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
    let aviso = 'Novo filamento'
    if (opcoes.length > 1) aviso = 'Há cadastros idênticos. Revise em Filamentos.'
    else if (atual) aviso = (l.rolos ? `Adicionar ${l.rolos * l.gramas} g` : 'Só atualizar preço') + ` · Preço atual ${precoAtual}`
    return { ...l, id: atual?.id ?? null, ambiguo: opcoes.length > 1, aviso }
  })
  const entradas = revisao.filter(l => l.incluir)
  const total = entradas.reduce((s, l) => s + l.rolos * l.preco, 0)
  function alterar(i: number, dados: Partial<Linha>) {
    editar(linhas.map((l, j) => j === i ? { ...l, ...dados } : l))
  }
  return <form className="guia-conteudo" onSubmit={e => {
    e.preventDefault()
    executar(() => confirmarFilamentos(entradas))
  }}>
    <p>Confira os itens marcados. O peso padrão é 1.000 g por rolo. Para atualizar só o preço de um material existente, use zero rolos.</p>
    {texto && <details><summary>Consultar texto da compra</summary><p className="whitespace-pre-wrap">{texto}</p></details>}
    {revisao.map((l, i) => <fieldset key={i} className="guia-caixa" disabled={ocupado}>
      <label className="guia-marcar">
        <input type="checkbox" checked={l.incluir} onChange={e => alterar(i, { incluir: e.target.checked })}/>
        Item {i + 1}
        <small>{l.aviso}</small>
      </label>
      <div className="guia-grade">
        {(['material', 'marca', 'cor'] as const).map((chave, j) => <label key={chave}>
          <span>{['Material', 'Marca', 'Cor'][j]} {j === 2 && <i className="guia-cor" style={{ background: corFilamento(l.cor) }}/>}</span>
          <input maxLength={80} disabled={!l.incluir} required={j !== 1} value={l[chave]}
            onChange={e => alterar(i, { [chave]: e.target.value })}/>
        </label>)}
        {(['rolos', 'gramas', 'preco'] as const).map((chave, j) => <label key={chave}>
          {['Rolos', 'g/rolo', 'R$/rolo'][j]}
          <input type="number" disabled={!l.incluir} required min={j === 2 ? 0.01 : !j && l.id ? 0 : 1}
            step={j === 2 ? '0.01' : '1'} max={[1000, 100000, 1000000][j]}
            value={l[chave] || (j === 0 && l.id ? 0 : '')} onChange={e => alterar(i, { [chave]: Number(e.target.value) })}/>
        </label>)}
      </div>
      {l.incluir && (!l.preco || l.preco < 20 || l.preco > 500) && <small className="guia-erro">
        {l.preco ? 'Confira se este é mesmo o valor por rolo.' : 'Preencha o preço por rolo.'}</small>}
    </fieldset>)}
    <div className="guia-resumo">
      <button type="button" disabled={ocupado || linhas.length >= 40} onClick={() => editar([...linhas, vazia])}>
        <Plus size={15}/> Adicionar linha</button>
      <strong>Entrada de {total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</strong>
    </div>
    <div className="guia-acoes">
      <button type="button" disabled={ocupado} onClick={() => { editar([]); avisar('') }}>Voltar ao texto</button>
      <button className="sg-cta" disabled={ocupado || !entradas.length || entradas.some(l => l.ambiguo)}>
        Confirmar e salvar ({entradas.length})</button>
    </div>
  </form>
}
