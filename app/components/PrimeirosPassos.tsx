'use client'

import { useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, Box, Calculator, Check, ChevronDown, CircleHelp, Disc3, X } from 'lucide-react'
import { salvarBasePreco, type BasePreco } from '@/app/actions/configuracoes'
import type { FilamentoCompleto } from '@/app/actions/filamentos'
import { MateriaisGuiados } from './MateriaisGuiados'
import { ImportarPecas } from './ImportarPecas'
import './primeiros-passos.css'

export type ControleEtapa = {
  ocupado: boolean
  executar: (acao: () => Promise<{ success: boolean; message: string }>) => void
}

type Props = {
  filamentos: FilamentoCompleto[]
  base: BasePreco | null
  temPecas: boolean
  precoPendente: boolean
}

export function PrimeirosPassos({ filamentos, base, temPecas, precoPendente }: Props) {
  const dialogo = useRef<HTMLDialogElement>(null)
  const [indice, selecionar] = useState(0)
  const [aberto, abrir] = useState(false)
  const [ocupado, bloquear] = useState(false)
  const [erro, avisar] = useState('')
  const [sucesso, concluir] = useState('')
  const semCusto = filamentos.filter(f => !f.preco_rolo).length
  const etapas = [
    { titulo: 'Materiais', acao: 'Preencher com IA', Icone: Disc3, link: '/filamentos',
      pendente: !filamentos.length || !!semCusto,
      detalhe: !filamentos.length ? 'Cadastre seus primeiros rolos' : semCusto ? `Materiais sem custo definido · ${semCusto}` : 'Registre uma nova compra' },
    ...(base ? [{ titulo: 'Precificação', acao: 'Configurar precificação', Icone: Calculator, link: '/configuracoes',
      pendente: precoPendente, detalhe: precoPendente ? 'Confira sua base de preço' : 'Revise os custos por hora' }] : []),
    { titulo: 'Peças', acao: 'Importar arquivos', Icone: Box, link: '/produtos',
      pendente: !temPecas, detalhe: temPecas ? 'Adicione peças ao catálogo' : 'Crie suas primeiras peças' },
  ]
  const atual = etapas[indice]
  const pendentes = etapas.filter(e => e.pendente).length
  const [expandido, expandir] = useState(!!pendentes)

  function mostrar(i: number) {
    selecionar(i)
    avisar('')
    concluir('')
    abrir(true)
    if (!dialogo.current?.open) dialogo.current?.showModal()
  }

  const controle: ControleEtapa = {
    ocupado,
    async executar(acao) {
      if (ocupado) return
      avisar('')
      bloquear(true)
      try {
        const resultado = await acao()
        if (resultado.success) concluir(resultado.message)
        else avisar(resultado.message)
      } catch {
        avisar('Não foi possível confirmar a operação. Confira os dados atualizados antes de repetir.')
      } finally {
        bloquear(false)
      }
    },
  }

  return <section className="sg-panel inicio">
    <button className="inicio-cab" aria-expanded={expandido} onClick={() => expandir(!expandido)}>
      <span>{pendentes ? 'Primeiros passos' : 'Materiais, precificação e peças'}</span>
      {pendentes > 0 && <small>{etapas.length - pendentes} de {etapas.length} concluídos</small>}
      <ChevronDown size={17} />
    </button>
    {expandido && <div className="inicio-lista">
      {etapas.map(({ Icone, titulo, acao, detalhe, pendente }, i) =>
        <button key={titulo} onClick={() => mostrar(i)}>
          <span className="inicio-icone">{pendente ? <Icone size={19}/> : <Check size={18}/>}</span>
          <span><strong>{titulo}</strong><small>{detalhe}</small><b>{acao} <ArrowRight size={13}/></b></span>
        </button>)}
    </div>}
    <dialog ref={dialogo} className="guia" aria-labelledby="etapa-titulo"
      onCancel={e => { if (ocupado) e.preventDefault() }} onClose={() => abrir(false)}>
      {aberto && <>
        <header>
          <div><small>Passo {indice + 1} de {etapas.length}</small><h2 id="etapa-titulo">{atual.titulo}</h2></div>
          <button aria-label="Fechar" disabled={ocupado} onClick={() => dialogo.current?.close()}><X size={20}/></button>
        </header>
        {sucesso ? <div className="guia-conteudo">
          <p role="status" className="guia-ok"><Check size={20}/> {sucesso}</p>
          <div className="guia-acoes">
            <Link href={atual.link}>Ver {atual.titulo.toLowerCase()}</Link>
            {etapas[indice + 1] ? <button className="sg-cta" onClick={() => mostrar(indice + 1)}>
              Ir para {etapas[indice + 1].titulo} <ArrowRight size={15}/></button>
              : <Link className="sg-cta" href="/orcamentos">Simular orçamento <ArrowRight size={15}/></Link>}
          </div>
        </div> : <>
          {indice === 0 ? <MateriaisGuiados {...controle} filamentos={filamentos}/>
            : indice === 1 && base ? <PrecoGuiado {...controle} base={base}/>
              : <ImportarPecas {...controle} filamentos={filamentos}/>}
          {erro && <p className="guia-erro" role="alert">{erro}</p>}
        </>}
      </>}
    </dialog>
  </section>
}

const campos = [
  { chave: 'tarifa_energia_kwh', nome: 'Tarifa de energia (R$/kWh)', passo: '0.0001',
    ajuda: 'Divida o valor da conta de luz pelo consumo do mês em kWh.',
    exemplo: 'R$ 225 ÷ 200 kWh = R$ 1,125 por kWh.' },
  { chave: 'potencia_impressora_w', nome: 'Potência média da impressora (W)', passo: '1',
    ajuda: 'Meça o consumo de uma impressão em kWh, divida pelas horas de impressão e multiplique por 1.000.',
    exemplo: '0,6 kWh em 3 horas equivale a 200 W.' },
  { chave: 'custo_hora_maquina', nome: 'Custo da máquina (R$/h)', passo: '0.01',
    ajuda: 'Some o valor da máquina e a manutenção prevista e divida pelas horas de uso esperadas. A energia é calculada separadamente.',
    exemplo: 'R$ 3.000 em 2.000 horas de uso equivale a R$ 1,50 por hora.' },
  { chave: 'valor_hora_trabalho', nome: 'Valor do seu trabalho (R$/h)', passo: '0.01',
    ajuda: 'Divida sua remuneração mensal desejada pelas horas dedicadas ao trabalho manual, como montagem e acabamento.',
    exemplo: 'R$ 3.200 ÷ 160 horas = R$ 20 por hora.' },
] as const

function PrecoGuiado({ base, ocupado, executar }: ControleEtapa & { base: BasePreco }) {
  const [indice, mudar] = useState(0)
  const [valores, editar] = useState(campos.map(c => String(base[c.chave])))
  const campo = campos[indice]
  const resumo = Object.fromEntries(campos.map((c, i) => [c.chave, Number(valores[i])])) as BasePreco
  const custo = resumo.tarifa_energia_kwh * resumo.potencia_impressora_w / 1000 + resumo.custo_hora_maquina
  return <form className="guia-conteudo" key={indice} onSubmit={e => {
    e.preventDefault()
    if (campo) mudar(indice + 1)
    else executar(() => salvarBasePreco(resumo))
  }}>
    <progress aria-label="Progresso da precificação" max={campos.length} value={campo ? indice + 1 : campos.length}/>
    {campo ? <>
      <small>Campo {indice + 1} de {campos.length}</small>
      <label>{campo.nome}
        <input autoFocus type="number" required min={indice === 1 ? 1 : 0} max={1000000} step={campo.passo}
          value={valores[indice]} onChange={e => editar(valores.map((v, i) => i === indice ? e.target.value : v))}/>
      </label>
      <div className="guia-caixa">
        <strong><CircleHelp size={16}/> Como descobrir</strong>
        <p>{campo.ajuda}</p><p>Exemplo — {campo.exemplo}</p>
      </div>
    </> : <>
      <h3>Confira a base de preço</h3>
      {campos.map((c, i) => <button className="guia-resumo" key={c.chave} type="button" disabled={ocupado} onClick={() => mudar(i)}>
        {c.nome} <b>{resumo[c.chave].toLocaleString('pt-BR', { maximumFractionDigits: 4 })} · Editar</b>
      </button>)}
      <p className="guia-caixa">Uma hora de impressão custa {custo.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} em energia e máquina, antes de material e trabalho manual. Impressoras com custos próprios usam os valores do cadastro.</p>
    </>}
    <div className="guia-acoes">
      {indice > 0 && <button type="button" disabled={ocupado} onClick={e => {
        if (campo && !e.currentTarget.form?.checkValidity()) {
          editar(valores.map((v, i) => i === indice ? String(base[campo.chave]) : v))
        }
        mudar(indice - 1)
      }}>Voltar</button>}
      <button className="sg-cta" disabled={ocupado}>{campo ? indice === campos.length - 1 ? 'Ver resumo' : 'Próximo' : 'Salvar precificação'}</button>
    </div>
  </form>
}
