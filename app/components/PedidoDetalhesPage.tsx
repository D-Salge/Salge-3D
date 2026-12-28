'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { AlertTriangle, ArrowLeft, BookmarkPlus, Copy, ExternalLink, FileDown, Link2, MessageCircle, PackageCheck, Pencil, Printer, Save, ShieldAlert, Trash2, X } from 'lucide-react'
import {
  atualizarStatusOrcamento,
  removerAnexoPedido,
  salvarAnexoPedido,
  salvarOperacaoPedido,
  finalizarPedidoComRevisao,
  type FilamentoParaConsumo,
  type Impressora,
  type PedidoDetalhes,
} from '@/app/actions/operacao'
import { RecebimentoModal } from './RecebimentoModal'
import { ComposicaoKit } from './ComposicaoKit'
import { atualizarStatusPedido, excluirPedido } from '@/app/actions/pedidos'
import { salvarModeloOrcamento } from '@/app/actions/modelos-orcamento'
import { WhatsAppModal } from './WhatsAppModal'
import { EntregasPedido } from './EntregasPedido'
import type { ContaDeEntrada } from '@/app/actions/contas-financeiras'
import { PortalPedido } from './PortalPedido'
import { AnaliseDesviosPedido } from './AnaliseDesviosPedido'
import { ArquivosProducaoPedido } from './ArquivosProducaoPedido'
import { CapaProduto } from './CapaProduto'
import { ChecklistPedido } from './ChecklistPedido'
import { DIMENSIONAMENTO_PLATES_AUTOMATICO, validarEDimensionarPlatesAutomaticamente } from '@/lib/orcamento-plates.mjs'
import { MercadoPagoCobranca } from './MercadoPagoCobranca'

function fmtBRL(valor: number) {
  return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export function PedidoDetalhesPage({ pedido, impressoras, filamentos, contasDeEntrada, mercadoPagoTeste }: {
  pedido: PedidoDetalhes
  impressoras: Impressora[]
  filamentos: FilamentoParaConsumo[]
  contasDeEntrada: ContaDeEntrada[]
  mercadoPagoTeste: boolean
}) {
  const custoHistorico = pedido.status === 'Finalizado' && !pedido.custo_congelado_em
  const [isPending, startTransition] = useTransition()
  const router = useRouter()
  const [mensagem, setMensagem] = useState('')
  const [resultadoFechamento, setResultadoFechamento] = useState<{ success: boolean; message: string } | null>(null)
  const [receber, setReceber] = useState(false)
  const [whatsApp, setWhatsApp] = useState(false)
  const [salvarModelo, setSalvarModelo] = useState(false)
  const [nomeModelo, setNomeModelo] = useState(pedido.nome_da_peca)
  const [anexoNome, setAnexoNome] = useState('')
  const [anexoUrl, setAnexoUrl] = useState('')
  const [impressoraId, setImpressoraId] = useState(pedido.impressora_id ? String(pedido.impressora_id) : '')
  const [inicioPrevisto, setInicioPrevisto] = useState(pedido.inicio_previsto?.slice(0, 16) ?? '')
  const [fimPrevisto, setFimPrevisto] = useState(pedido.fim_previsto?.slice(0, 16) ?? '')
  const [tempoReal, setTempoReal] = useState(pedido.tempo_real_horas?.toString() ?? '')
  const [custoExtra, setCustoExtra] = useState(String(pedido.custo_extra_real))
  const [falhas, setFalhas] = useState(String(pedido.falhas_impressao))
  const [materiais, setMateriais] = useState(pedido.materiais.map((item) => ({ id: item.id, consumoReal: item.consumo_real_gramas?.toString() ?? '', filamentoIdReal: item.filamento_id })))
  const [insumos, setInsumos] = useState(pedido.insumos.map((item) => ({ id: item.id, consumoReal: item.consumo_real?.toString() ?? '' })))
  const dimensionamentoAutomatico = pedido.modo_calculo === 'Plates' && pedido.plates_dimensionamento === DIMENSIONAMENTO_PLATES_AUTOMATICO
    ? validarEDimensionarPlatesAutomaticamente(pedido.plates, pedido.quantidade)
    : null

  function mudarOrcamento(status: string) {
    startTransition(async () => {
      const result = await atualizarStatusOrcamento(pedido.id, status)
      setMensagem(result.message)
    })
  }

  function mudarProducao(status: string) {
    if (status === 'Cancelado' && !confirm('Cancelar este pedido? Se já foi finalizado, o estoque consumido será estornado.')) return
    startTransition(async () => {
      const result = await atualizarStatusPedido(pedido.id, status)
      setMensagem(result.message)
    })
  }

  function salvarOperacao(event: React.FormEvent) {
    event.preventDefault()
    startTransition(async () => {
      const result = await salvarOperacaoPedido(montarPayloadOperacao(false))
      setMensagem(result.message)
      setResultadoFechamento(result)
      if (result.success) router.refresh()
    })
  }

  function montarPayloadOperacao(usarEstimativas: boolean) {
    return {
        pedidoId: pedido.id,
        impressoraId: impressoraId ? Number(impressoraId) : null,
        inicioPrevisto,
        fimPrevisto,
        tempoRealHoras: tempoReal === ''
          ? (usarEstimativas ? pedido.tempo_impressao_horas : null)
          : Number(tempoReal),
        custoExtraReal: Number(custoExtra) || 0,
        falhasImpressao: Number(falhas) || 0,
        materiais: materiais.map((item, index) => ({
          id: item.id,
          filamentoIdReal: item.filamentoIdReal,
          consumoReal: item.consumoReal === ''
            ? (usarEstimativas ? pedido.materiais[index].peso_gasto_gramas : null)
            : Number(item.consumoReal),
        })),
        insumos: insumos.map((item, index) => ({
          id: item.id,
          consumoReal: item.consumoReal === ''
            ? (usarEstimativas ? pedido.insumos[index].quantidade : null)
            : Number(item.consumoReal),
        })),
      }
  }

  function finalizarComRevisao() {
    const checklistPendente = pedido.checklist.filter((item) => !item.concluido).length
    const camposEstimados = [
      tempoReal === '',
      ...materiais.map((item) => item.consumoReal === ''),
      ...insumos.map((item) => item.consumoReal === ''),
    ].filter(Boolean).length
    const avisoBase = camposEstimados > 0
      ? `${camposEstimados} campo(s) sem valor real serão preenchidos com a estimativa do orçamento. Depois da baixa de estoque, os consumos ficarão bloqueados. Finalizar?`
      : 'Os consumos reais informados serão usados na baixa de estoque e ficarão bloqueados. Finalizar o pedido?'
    const aviso = checklistPendente > 0
      ? `Ainda existem ${checklistPendente} item(ns) de checklist pendentes. ${avisoBase}`
      : avisoBase
    if (!confirm(aviso)) return

    setResultadoFechamento(null)
    startTransition(async () => {
      try {
        const result = await finalizarPedidoComRevisao(montarPayloadOperacao(true))
        setResultadoFechamento(result)
        setMensagem(result.message)
        if (result.success) router.refresh()
      } catch {
        setResultadoFechamento({ success: false, message: 'Não foi possível confirmar o resultado da finalização. Atualize o pedido antes de tentar novamente.' })
      }
    })
  }

  function adicionarAnexo(event: React.FormEvent) {
    event.preventDefault()
    startTransition(async () => {
      const result = await salvarAnexoPedido({ pedidoId: pedido.id, nome: anexoNome, url: anexoUrl })
      setMensagem(result.message)
      if (result.success) { setAnexoNome(''); setAnexoUrl('') }
    })
  }

  function criarModelo(event: React.FormEvent) {
    event.preventDefault()
    startTransition(async () => {
      const result = await salvarModeloOrcamento(pedido.id, nomeModelo)
      setMensagem(result.message)
      if (result.success) setSalvarModelo(false)
    })
  }

  function excluirPedidoAtual() {
    const referencia = pedido.numero_orcamento || `#${pedido.id}`
    const aviso = pedido.status === 'Finalizado'
      ? `Excluir permanentemente ${referencia}? Pagamentos, parcelas, anexos e histórico serão removidos. A baixa de estoque deste pedido será estornada.`
      : `Excluir permanentemente ${referencia}? Pagamentos, parcelas, anexos e histórico também serão removidos.`
    if (!confirm(aviso)) return

    startTransition(async () => {
      const result = await excluirPedido(pedido.id)
      if (!result.success) {
        setMensagem(result.message)
        return
      }
      router.push('/orcamentos')
      router.refresh()
    })
  }

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-6 sm:px-6 sm:py-9 lg:px-10">
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div><Link href="/" className="mb-4 inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft size={13} /> Voltar</Link><p className="text-xs text-accent">{pedido.numero_orcamento}</p><h1 className="mt-2 text-3xl font-semibold">{pedido.nome_da_peca}</h1><p className="mt-1 text-sm text-muted-foreground">{pedido.cliente_nome} · {pedido.orcamento_status} · {pedido.status}</p></div>
        <div className="flex flex-wrap gap-2"><button type="button" onClick={() => setSalvarModelo(true)} className="flex items-center gap-2 rounded-lg bg-subtle px-4 py-2.5 text-xs text-secondary-foreground"><BookmarkPlus size={14} /> Salvar como modelo</button>{['Rascunho', 'Enviado'].includes(pedido.orcamento_status) && <Link href={`/orcamentos/editar/${pedido.id}`} className="flex items-center gap-2 rounded-lg bg-blue-500/10 px-4 py-2.5 text-xs font-medium text-info"><Pencil size={14} /> Editar orçamento</Link>}<PortalPedido pedidoId={pedido.id} /><Link href={`/orcamentos/duplicar/${pedido.id}`} className="flex items-center gap-2 rounded-lg bg-accent/10 px-4 py-2.5 text-xs font-medium text-accent"><Copy size={14} /> Duplicar pedido</Link>{pedido.orcamento_status === 'Aprovado' && <Link href={`/atendimento?pedido=${pedido.id}`} className="flex items-center gap-2 rounded-lg bg-amber-500/10 px-4 py-2.5 text-xs text-warning"><ShieldAlert size={14} /> Qualidade/entrega</Link>}<a href={`/api/orcamentos/${pedido.id}/pdf`} target="_blank" className="flex items-center gap-2 rounded-lg bg-subtle px-4 py-2.5 text-xs"><FileDown size={14} /> PDF do cliente</a>{pedido.orcamento_status === 'Aprovado' && pedido.atendimento_tipo === 'Encomenda' && <a href={`/api/pedidos/${pedido.id}/ordem-producao`} target="_blank" className="flex items-center gap-2 rounded-lg bg-blue-500/10 px-4 py-2.5 text-xs text-info"><Printer size={14} /> Ordem de produção</a>}{pedido.cliente_telefone && <button type="button" onClick={() => setWhatsApp(true)} className="flex items-center gap-2 rounded-lg bg-emerald-500/15 px-4 py-2.5 text-xs font-medium text-success"><MessageCircle size={14} /> WhatsApp</button>}{pedido.saldo_pendente > 0 && <button onClick={() => setReceber(true)} className="rounded-lg bg-emerald-500/15 px-4 py-2.5 text-xs font-medium text-success">Registrar pagamento</button>}<button type="button" disabled={isPending} onClick={excluirPedidoAtual} className="flex items-center gap-2 rounded-lg bg-red-500/10 px-4 py-2.5 text-xs font-medium text-destructive hover:bg-red-500/20 disabled:opacity-40"><Trash2 size={14} /> Excluir pedido</button></div>
      </div>

      {mensagem && <div className="mb-5 rounded-xl border border-border bg-subtle p-3 text-sm text-secondary-foreground">{mensagem}</div>}
      {pedido.composicao_kit && <ComposicaoKit composicao={pedido.composicao_kit} quantidade={pedido.quantidade} />}

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[['Venda', fmtBRL(pedido.valor_total_cobrado)], [custoHistorico ? 'Custo histórico' : 'Custo real', fmtBRL(pedido.custo_real)], ['Lucro líquido', fmtBRL(pedido.lucro_liquido)], ['Margem', `${pedido.margem_percentual.toFixed(1)}%`]].map(([label, value], index) => <div key={label} className="rounded-2xl border border-border bg-card p-5"><p className="text-xs text-muted-foreground">{label}</p><p className={`mt-2 text-2xl font-semibold ${index >= 2 ? (pedido.lucro_liquido >= 0 ? 'text-accent' : 'text-destructive') : ''}`}>{value}</p></div>)}
      </div>

      {pedido.status === 'Finalizado' && <p className="mb-4 text-xs text-muted-foreground">
        {custoHistorico
          ? 'O custo de produção usa os valores históricos gravados no pedido.'
          : 'Custo de produção fixado na finalização em ' + new Date(pedido.custo_congelado_em!).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) + '.'}
      </p>}
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-border bg-card p-5"><p className="text-xs text-muted-foreground">Custo orçado</p><p className="mt-2 text-xl font-semibold">{fmtBRL(pedido.custo_estimado)}</p></div>
        <div className="rounded-2xl border border-border bg-card p-5"><p className="text-xs text-muted-foreground">{custoHistorico ? 'Custo registrado no pedido' : 'Custo após revisão'}</p><p className="mt-2 text-xl font-semibold">{fmtBRL(pedido.custo_real)}</p></div>
        <div className="rounded-2xl border border-border bg-card p-5"><p className="text-xs text-muted-foreground">Variação do custo</p><p className={`mt-2 text-xl font-semibold ${pedido.custo_real > pedido.custo_estimado ? 'text-destructive' : 'text-success'}`}>{pedido.custo_real > pedido.custo_estimado ? '+' : ''}{fmtBRL(pedido.custo_real - pedido.custo_estimado)}</p></div>
      </div>

      <AnaliseDesviosPedido desvios={pedido.desvios} />

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-6">
          <section className="rounded-2xl border border-border bg-card p-6"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Ciclo do orçamento</h2><p className="mt-1 text-xs text-muted-foreground">Validade: {pedido.validade_orcamento ? new Date(`${pedido.validade_orcamento}T12:00:00`).toLocaleDateString('pt-BR') : 'não definida'}</p></div><div className="flex flex-wrap gap-2">{pedido.orcamento_status === 'Rascunho' && <><button onClick={() => mudarOrcamento('Enviado')} className="rounded-lg bg-blue-500/15 px-3 py-2 text-xs text-info">Marcar enviado</button><button onClick={() => mudarOrcamento('Aprovado')} className="rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-accent-foreground">Aprovar</button></>}{pedido.orcamento_status === 'Enviado' && <><button onClick={() => mudarOrcamento('Aprovado')} className="rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-accent-foreground">Aprovar</button><button onClick={() => mudarOrcamento('Recusado')} className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-destructive">Recusado</button></>}{pedido.orcamento_status === 'Expirado' && <><button onClick={() => mudarOrcamento('Enviado')} className="rounded-lg bg-blue-500/15 px-3 py-2 text-xs text-info">Reenviar</button><button onClick={() => mudarOrcamento('Aprovado')} className="rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-accent-foreground">Aprovar mesmo assim</button></>}</div></div></section>

          {pedido.orcamento_status === 'Aprovado' && pedido.status !== 'Cancelado' && <section className="rounded-2xl border border-border bg-card p-6"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">{pedido.atendimento_tipo === 'Estoque' ? 'Atendimento com estoque' : 'Andamento da produção'}</h2><p className="mt-1 text-xs text-muted-foreground">{pedido.atendimento_tipo === 'Estoque' ? 'Unidades prontas reservadas; confirme a saída ao registrar a entrega.' : `Status atual: ${pedido.status}`}</p></div><div className="flex flex-wrap gap-2">{pedido.atendimento_tipo === 'Encomenda' && pedido.status === 'Fila' && <button onClick={() => mudarProducao('Imprimindo')} className="rounded-lg bg-blue-500/15 px-3 py-2 text-xs text-info">Iniciar impressão</button>}{pedido.atendimento_tipo === 'Encomenda' && pedido.status === 'Imprimindo' && <button onClick={() => mudarProducao('Acabamento')} className="rounded-lg bg-accent/15 px-3 py-2 text-xs text-accent">Enviar ao acabamento</button>}{pedido.atendimento_tipo === 'Encomenda' && pedido.status === 'Acabamento' && <a href="#fechamento" className="rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-accent-foreground">Revisar e finalizar</a>}<button onClick={() => mudarProducao('Cancelado')} className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-destructive">Cancelar pedido</button></div></div></section>}

          {pedido.orcamento_status === 'Aprovado' && <EntregasPedido pedido={pedido} contasDeEntrada={contasDeEntrada} />}

          {pedido.orcamento_status === 'Aprovado' && <ChecklistPedido pedidoId={pedido.id} itens={pedido.checklist} />}

          {pedido.modo_calculo === 'Plates' && <section className="rounded-2xl border border-accent/15 bg-card p-6">
            <h2 className="font-semibold">{pedido.impressao_por_peca ? 'Impressão por peça do kit' : 'Composição técnica por plates'}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{pedido.quantidade} unidades comerciais · {dimensionamentoAutomatico?.totalExecucoes ?? pedido.plates.reduce((total, plate) => total + plate.repeticoes, 0)} execuções físicas · {pedido.tempo_impressao_horas.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} h no total · {dimensionamentoAutomatico ? 'dimensionamento automático' : 'composição manual'}</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {pedido.plates.map((plate, index) => <article key={plate.id} className="rounded-xl bg-subtle p-4 text-sm">
                <div className="flex items-start justify-between gap-3"><strong>{plate.nome}</strong><span className="rounded-full bg-accent/10 px-2 py-1 text-[10px] text-accent">{dimensionamentoAutomatico ? `${dimensionamentoAutomatico.execucoes[index].totalExecucoes}×` : `${plate.repeticoes}×`}</span></div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {!pedido.impressao_por_peca && `${plate.quantidade_pecas} peças físicas/plate · `}
                  {Math.floor(plate.tempo_execucao_minutos / 60)}h {plate.tempo_execucao_minutos % 60}min por {pedido.impressao_por_peca ? 'peça' : 'execução'}
                  {plate.capacidade_comercial ? ` · atende ${plate.capacidade_comercial} unidades comerciais` : ''}
                </p>
                {dimensionamentoAutomatico?.execucoes[index].parcial && <p className={`mt-2 text-xs ${dimensionamentoAutomatico.execucoes[index].parcial.estimada ? 'text-warning' : 'text-success'}`}>{dimensionamentoAutomatico.execucoes[index].parcial.estimada ? 'Plate parcial estimada proporcionalmente' : 'Plate parcial com valores reais'} · {dimensionamentoAutomatico.execucoes[index].quantidadeParcial} unidade(s)</p>}
                <div className="mt-3 space-y-1 border-t border-border pt-3 text-xs text-muted-foreground">{plate.filamentos.map((material) => {
                  const agregado = pedido.materiais.find((item) => item.filamento_id === material.filamento_id)
                  return <p key={material.filamento_id} className="flex justify-between gap-3"><span>{agregado?.nome ?? `Filamento #${material.filamento_id}`}</span><span>{material.gramas_por_execucao.toLocaleString('pt-BR')} g/{pedido.impressao_por_peca ? 'peça' : 'execução'}</span></p>
                })}</div>
              </article>)}
            </div>
          </section>}

          {pedido.atendimento_tipo === 'Encomenda' && <form id="fechamento" onSubmit={salvarOperacao} className="scroll-mt-6 rounded-2xl border border-border bg-card p-6"><div className="mb-5"><h2 className="font-semibold">Planejamento e consumo real</h2><p className="mt-1 text-xs leading-5 text-muted-foreground">Antes de finalizar, informe o que realmente foi usado. Campos vazios serão preenchidos com a estimativa após sua confirmação.</p></div><div className="grid gap-4 sm:grid-cols-2">
            <label className="text-xs text-muted-foreground">Impressora<select value={impressoraId} onChange={(e) => setImpressoraId(e.target.value)} className="mt-2 h-11 w-full rounded-lg border border-border bg-background px-3"><option value="">Não atribuída</option>{impressoras.map((item) => <option key={item.id} value={item.id}>{item.nome}</option>)}</select></label>
            <label className="text-xs text-muted-foreground">Tempo real (horas)<input type="number" min="0" step="0.1" value={tempoReal} onChange={(e) => setTempoReal(e.target.value)} className="mt-2 h-11 w-full rounded-lg border border-border bg-background px-3" /></label>
            <label className="text-xs text-muted-foreground">Início previsto<input type="datetime-local" value={inicioPrevisto} onChange={(e) => setInicioPrevisto(e.target.value)} className="mt-2 h-11 w-full rounded-lg border border-border bg-background px-3" /></label>
            <label className="text-xs text-muted-foreground">Fim previsto<input type="datetime-local" value={fimPrevisto} onChange={(e) => setFimPrevisto(e.target.value)} className="mt-2 h-11 w-full rounded-lg border border-border bg-background px-3" /></label>
            <label className="text-xs text-muted-foreground">Custos extras reais<input type="number" min="0" step="0.01" value={custoExtra} onChange={(e) => setCustoExtra(e.target.value)} className="mt-2 h-11 w-full rounded-lg border border-border bg-background px-3" /></label>
            <label className="text-xs text-muted-foreground">Falhas/reimpressões<input type="number" min="0" step="1" value={falhas} onChange={(e) => setFalhas(e.target.value)} className="mt-2 h-11 w-full rounded-lg border border-border bg-background px-3" /></label>
          </div>
          <div className="mt-6 space-y-3"><p className="text-xs font-medium uppercase text-muted-foreground">Filamentos</p>{pedido.materiais.map((item, index) => <div key={item.id} className="space-y-3 rounded-lg bg-subtle p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3"><span>{item.nome}{item.filamento_ativo === 0 && <small className="ml-2 text-warning">Arquivado</small>}<small className="ml-2 text-muted-foreground">estimado {item.peso_gasto_gramas}g</small></span><label className="text-xs text-muted-foreground">Consumo real (g)<input type="number" min="0" step="0.1" disabled={isPending || ['Finalizado', 'Cancelado'].includes(pedido.status)} placeholder="real (g)" value={materiais[index]?.consumoReal ?? ''} onChange={(e) => setMateriais((lista) => lista.map((valor, i) => i === index ? { ...valor, consumoReal: e.target.value } : valor))} className="ml-2 h-9 w-28 rounded-lg border border-border bg-background px-2" /></label></div>
            {!['Finalizado', 'Cancelado'].includes(pedido.status) && <label className="block text-xs text-muted-foreground">Filamento realmente utilizado<select disabled={isPending} value={materiais[index]?.filamentoIdReal ?? item.filamento_id} onChange={(event) => setMateriais((lista) => lista.map((valor, i) => i === index ? { ...valor, filamentoIdReal: Number(event.target.value) } : valor))} className="mt-2 h-10 w-full rounded-lg border border-border bg-background px-2"><option value={item.filamento_id}>Manter {item.nome} (#{item.filamento_id}){item.filamento_ativo === 0 ? ' · arquivado' : ''}</option>{filamentos.filter((filamento) => filamento.id !== item.filamento_id).map((filamento) => <option key={filamento.id} value={filamento.id}>{filamento.nome} (#{filamento.id}) · {filamento.estoque_gramas.toLocaleString('pt-BR')} g disponíveis</option>)}</select>{item.filamento_ativo === 0 && <span className="mt-2 block leading-5 text-warning">Este cadastro foi arquivado. Se usou outro filamento, selecione-o aqui para dar baixa no estoque correto. O preço do pedido será preservado.</span>}</label>}
          </div>)}</div>
          <div className="mt-6 space-y-3"><p className="text-xs font-medium uppercase text-muted-foreground">Insumos</p>{pedido.insumos.length === 0 && <p className="text-xs text-muted-foreground">Nenhum insumo.</p>}{pedido.insumos.map((item, index) => <label key={item.id} className="flex items-center justify-between gap-4 rounded-lg bg-subtle p-3 text-sm"><span>{item.nome}<small className="ml-2 text-muted-foreground">estimado {item.quantidade} {item.unidade}</small></span><input type="number" min="0" step="0.1" placeholder="real" value={insumos[index]?.consumoReal ?? ''} onChange={(e) => setInsumos((lista) => lista.map((valor, i) => i === index ? { ...valor, consumoReal: e.target.value } : valor))} className="h-9 w-28 rounded-lg border border-border bg-background px-2" /></label>)}</div>
          {pedido.status === 'Finalizado' && <p className="mt-5 text-xs text-warning">O consumo foi fechado junto com a baixa de estoque e não pode mais ser alterado.</p>}
          {pedido.status === 'Acabamento' && <div className="mt-5 flex items-start gap-2 rounded-xl border border-amber-400/20 bg-amber-400/[0.05] p-3 text-xs leading-5 text-warning"><AlertTriangle size={15} className="mt-0.5 shrink-0 text-warning" /> A finalização dará baixa definitiva no estoque. Confira os consumos antes de continuar.</div>}
          {resultadoFechamento && <p role={resultadoFechamento.success ? 'status' : 'alert'} aria-live="polite" className={`mt-5 rounded-xl border p-4 text-sm leading-6 ${resultadoFechamento.success ? 'border-emerald-400/25 bg-emerald-400/10 text-success' : 'border-red-400/30 bg-red-400/10 text-destructive'}`}>{resultadoFechamento.message}</p>}
          <div className="mt-6 flex flex-wrap gap-2"><button disabled={isPending || ['Finalizado', 'Cancelado'].includes(pedido.status)} className="flex items-center gap-2 rounded-lg bg-subtle px-4 py-2.5 text-xs text-secondary-foreground disabled:opacity-50"><Save size={14} /> Salvar operação</button>{pedido.status === 'Acabamento' && <button type="button" onClick={finalizarComRevisao} disabled={isPending} className="flex items-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-xs font-semibold text-accent-foreground disabled:opacity-50"><PackageCheck size={14} /> {isPending ? 'Finalizando...' : 'Revisar e finalizar'}</button>}</div></form>}
        </div>

        <div className="space-y-6">
          {pedido.avaliacao_nota !== null && <section className="rounded-2xl border border-accent/15 bg-accent/[0.05] p-6"><h2 className="font-semibold">Avaliação do cliente</h2><p className="mt-3 text-2xl font-semibold text-accent">{'★'.repeat(pedido.avaliacao_nota)}<span className="ml-2 text-sm text-muted-foreground">{pedido.avaliacao_nota}/5</span></p>{pedido.avaliacao_comentario && <p className="mt-3 text-sm leading-6 text-secondary-foreground">{pedido.avaliacao_comentario}</p>}</section>}
          {pedido.perfil_tecnico && <section className="rounded-2xl border border-blue-400/15 bg-blue-500/[0.04] p-6"><h2 className="flex items-center gap-2 font-semibold"><Printer size={15} className="text-info" /> Perfil técnico fixado · v{pedido.perfil_tecnico.versao}</h2><p className="mt-1 text-xs leading-5 text-muted-foreground">Este pedido continuará usando esta versão mesmo que a ficha do produto seja atualizada.</p><div className="mt-4 grid grid-cols-2 gap-3 text-xs"><p><span className="block text-[9px] uppercase text-muted-foreground">Impressora</span>{pedido.perfil_tecnico.impressora_nome || 'A definir'}</p><p><span className="block text-[9px] uppercase text-muted-foreground">Bico / camada</span>{pedido.perfil_tecnico.diametro_bico_mm ? `${pedido.perfil_tecnico.diametro_bico_mm.toLocaleString('pt-BR')} mm` : '—'} / {pedido.perfil_tecnico.altura_camada_mm ? `${pedido.perfil_tecnico.altura_camada_mm.toLocaleString('pt-BR')} mm` : '—'}</p><p><span className="block text-[9px] uppercase text-muted-foreground">Capacidade</span>{pedido.perfil_tecnico.unidades_por_placa ? `${pedido.perfil_tecnico.unidades_por_placa} un./placa` : '—'}</p><p><span className="block text-[9px] uppercase text-muted-foreground">Perfil</span>{pedido.perfil_tecnico.perfil_fatiamento || '—'}</p></div></section>}
          {(pedido.foto_capa_id || pedido.capa_id) && <figure className="rounded-2xl border border-border bg-card p-4">
            <div className="sg-job-picture" style={pedido.foto_capa_id ? { height: 260 } : undefined}>
              <CapaProduto fotoId={pedido.foto_capa_id} capaId={pedido.capa_id}/>
            </div>
            <figcaption className="text-center text-xs text-muted-foreground">{pedido.foto_capa_id ? 'Capa do pedido e da Produção' : 'Prévia salva na produção'}</figcaption>
          </figure>}
          <ArquivosProducaoPedido pedidoId={pedido.id} arquivos={pedido.arquivos_producao} materiais={pedido.materiais} fotoId={pedido.foto_capa_id} />
          <section className="rounded-2xl border border-border bg-card p-6"><h2 className="mb-4 font-semibold">Financeiro</h2><div className="space-y-2 text-sm">{pedido.sinal_percentual > 0 && <><p className="flex justify-between text-muted-foreground"><span>Sinal combinado ({pedido.sinal_percentual.toLocaleString('pt-BR')}%)</span><b className="text-accent">{fmtBRL(Math.round(pedido.valor_total_cobrado * pedido.sinal_percentual) / 100)}</b></p><p className="flex justify-between text-muted-foreground"><span>Sinal recebido</span><b className="text-success">{fmtBRL(pedido.sinal_recebido)}</b></p></>}<p className="flex justify-between text-muted-foreground"><span>Total recebido</span><b className="text-success">{fmtBRL(pedido.total_recebido)}</b></p><p className="flex justify-between text-muted-foreground"><span>Pendente</span><b className="text-warning">{fmtBRL(pedido.saldo_pendente)}</b></p></div><MercadoPagoCobranca pedidoId={pedido.id} saldo={pedido.saldo_pendente} sinalPercentual={pedido.sinal_percentual} sinalPendente={Math.max(0, Math.round((pedido.valor_total_cobrado * pedido.sinal_percentual / 100 - pedido.sinal_recebido) * 100) / 100)} parcelas={pedido.parcelas_receber} cobranca={pedido.cobranca_mercado_pago} modoTeste={mercadoPagoTeste} /><div className="mt-5 space-y-2">{pedido.parcelas_receber.map((parcela) => <div key={parcela.id} className="rounded-lg bg-subtle p-3 text-xs"><div className="flex justify-between"><span>Parcela {parcela.numero}/{pedido.parcelas}</span><b>{fmtBRL(parcela.valor)}</b></div><div className="mt-1 flex justify-between text-muted-foreground"><span>{new Date(`${parcela.vencimento_em}T12:00:00`).toLocaleDateString('pt-BR')}</span><span className={parcela.situacao === 'Pago' ? 'text-success' : parcela.situacao === 'Atrasado' ? 'text-destructive' : 'text-warning'}>{parcela.situacao}{parcela.saldo > 0 ? ` · ${fmtBRL(parcela.saldo)}` : ''}</span></div></div>)}</div></section>

          <section className="rounded-2xl border border-border bg-card p-6"><h2 className="mb-4 flex items-center gap-2 font-semibold"><Link2 size={15} /> Arquivos e links</h2><form onSubmit={adicionarAnexo} className="space-y-3"><input required placeholder="Nome: Projeto 3MF" value={anexoNome} onChange={(e) => setAnexoNome(e.target.value)} className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" /><input required type="url" placeholder="https://..." value={anexoUrl} onChange={(e) => setAnexoUrl(e.target.value)} className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" /><button className="rounded-lg bg-subtle px-3 py-2 text-xs">Adicionar link</button></form><div className="mt-4 space-y-2">{pedido.anexos.map((anexo) => <div key={anexo.id} className="flex items-center justify-between rounded-lg bg-subtle p-3"><a href={anexo.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 text-xs text-info">{anexo.nome}<ExternalLink size={11} /></a><button onClick={() => startTransition(async () => setMensagem((await removerAnexoPedido(anexo.id, pedido.id)).message))} className="text-destructive"><Trash2 size={13} /></button></div>)}</div></section>

          <section className="rounded-2xl border border-border bg-card p-6"><h2 className="mb-4 font-semibold">Histórico</h2><div className="space-y-4">{pedido.historico.map((item) => <div key={item.id} className="border-l border-border pl-3"><p className="text-xs font-medium">{item.evento}</p><p className="mt-1 text-xs text-muted-foreground">{item.descricao}</p><p className="mt-1 text-[10px] text-muted-foreground">{new Date(item.criado_em).toLocaleString('pt-BR')}</p></div>)}</div></section>
        </div>
      </div>
      {salvarModelo && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
        <form onSubmit={criarModelo} className="max-h-[calc(100dvh-2rem)] overflow-y-auto w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl">
          <div className="mb-5 flex items-center justify-between"><div><h2 className="font-semibold">Salvar como modelo</h2><p className="mt-1 text-xs text-muted-foreground">Depois ele aparecerá no início da tela Novo Orçamento.</p></div><button type="button" onClick={() => setSalvarModelo(false)} className="text-muted-foreground hover:text-foreground"><X size={18} /></button></div>
          <label className="text-xs text-secondary-foreground">Nome do modelo<input autoFocus required maxLength={100} value={nomeModelo} onChange={(event) => setNomeModelo(event.target.value)} className="mt-2 h-11 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-accent/60" /></label>
          <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setSalvarModelo(false)} className="rounded-lg bg-subtle px-4 py-2.5 text-xs text-secondary-foreground">Cancelar</button><button disabled={isPending} className="rounded-lg bg-accent px-4 py-2.5 text-xs font-semibold text-accent-foreground disabled:opacity-50">{isPending ? 'Salvando...' : 'Salvar modelo'}</button></div>
          </form>
      </div>}
      {receber && <RecebimentoModal pedidoId={pedido.id} onClose={() => setReceber(false)} />}
      {whatsApp && <WhatsAppModal pedido={pedido} onClose={() => setWhatsApp(false)} />}
    </div>
  )
}
