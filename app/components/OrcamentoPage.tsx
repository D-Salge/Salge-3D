'use client'

import { useMemo, useState, useTransition } from 'react'
import { ImagePlus, X } from 'lucide-react'
import { MiniaturaKit } from './MiniaturaKit'
import type { ModeloFatiado } from '@/lib/arquivos-fatiados.mjs'
import { Plus, Trash2, CheckCircle2, ChevronRight, Copy, Zap, Box, Boxes, Layers3, ReceiptText, Truck, Calculator, Printer as PrinterOption } from 'lucide-react'
import { atualizarOrcamento, criarPedido, type PedidoParaDuplicar, type PlateInput, type ReferenciaPreco } from '@/app/actions/pedidos'
import { useRouter } from 'next/navigation'
import type { Cliente } from '@/app/actions/clientes'
import type { FilamentoCompleto } from '@/app/actions/filamentos'
import type { Insumo } from '@/app/actions/insumos'
import type { Impressora } from '@/app/actions/operacao'
import {
  aplicarPisoHistorico,
  arredondarMoeda,
  calcularPrecoPlanilha,
  calcularValorVenda,
  calcularKit,
  sugerirPrecosKit,
  normalizarChaveTexto,
  TIPOS_PEDIDO,
} from '@/lib/orcamento.mjs'
import { calcularValorSinal } from '@/lib/sinal.mjs'
import { gerarIdentificadorOperacao } from '@/lib/identificador-operacao'
import { CorDoArquivo, fichaInicial, ImpressaoPecaKit, SeletorFatiado, TempoImpressao, type FichaPeca, type LeituraKit } from './ImpressaoPecaKit'
import {
  agruparImpressaoPorPeca,
  DIMENSIONAMENTO_PLATES_AUTOMATICO,
  DIMENSIONAMENTO_PLATES_MANUAL,
  MODO_CALCULO_PLATES,
  MODO_CALCULO_TRADICIONAL,
  validarEDimensionarPlatesAutomaticamente,
  validarEAgruparPlates,
} from '@/lib/orcamento-plates.mjs'
import {
  aplicarAlteracaoQuantidade,
  converterPlatesParaTradicional,
  estadoParcialRealFormulario,
  invalidarParciaisIncompativeis,
  resolverAtivacaoModoPlates,
  resolverRetornoModoTradicional,
  resolverTrocaParaDimensionamentoManual,
} from '@/lib/orcamento-formulario.mjs'

type LinhaKit = { id: string; nome: string; quantidade: number | ''; preco: number | ''; ficha: FichaPeca; miniatura?: string | null }
type MaterialPedido = { id: string; filamentoId: string; pesoGasto: number | ''; origem?: string; hex?: string }

function novaLinhaKit(nome = ''): LinhaKit {
  const id = gerarIdentificadorOperacao('peca')
  return { id, nome, quantidade: 1, preco: '', ficha: fichaInicial(id) }
}

function inserirModelo(linhas: LinhaKit[], destino: string, nome: string, ficha: FichaPeca | null, miniatura: string | null) {
  const lote = destino === 'lote'
  const semFicha = (linha: LinhaKit) => !linha.ficha.minutos &&
    linha.ficha.cores.every(cor => !cor.filamento && !cor.gramas)
  const chave = normalizarChaveTexto(nome)
  let posicao = lote
    ? linhas.findIndex(linha => (!ficha || semFicha(linha)) && normalizarChaveTexto(linha.nome) === chave)
    : linhas.findIndex(linha => linha.id === destino)
  if (lote && posicao < 0) {
    if (linhas.some(linha => normalizarChaveTexto(linha.nome) === chave)) {
      throw new Error('Já existe um modelo com esse nome e dados de impressão. Use o botão do modelo para substituí-los.')
    }
    posicao = linhas.findIndex(linha => semFicha(linha) && !linha.miniatura && !linha.nome.trim() && linha.preco === '' && linha.quantidade === 1)
  }
  if (posicao < 0) {
    if (!lote) throw new Error('Modelo não encontrado.')
    if (linhas.length >= 100) throw new Error('O kit aceita até 100 modelos. Nenhuma placa deste arquivo foi adicionada.')
    posicao = linhas.push(novaLinhaKit(nome)) - 1
  }
  const anterior = linhas[posicao]
  linhas[posicao] = {
    ...anterior, nome: anterior.nome.trim() || nome, ficha: ficha ?? anterior.ficha,
    miniatura: lote ? anterior.miniatura ?? miniatura : miniatura ?? anterior.miniatura,
  }
}

type PlateFormulario = {
  id: string
  nome: string
  modelo?: ModeloFatiado
  quantidadePecas: number | ''
  repeticoes: number | ''
  tempoMinutos: number | ''
  capacidadeComercial: number | ''
  parcialQuantidadeComercial: number | null
  tempoParcialSegundos: number | ''
  filamentos: Array<{
    id: string
    filamentoId: string
    gramasPorExecucao: number | ''
    gramasParcial: number | ''
    origem?: string
    hex?: string
  }>
}

type InsumoFormulario = {
  id: string
  insumoId: string
  quantidade: number | ''
  quantidadeReferencia: number | ''
  quantidadeComercialReferencia: number
}

type ProdutoAcabadoVenda = {
  produto_id: number
  produto_versao_id: number
  nome: string
  versao: number
  disponivel: number
  custo_unitario_referencia: number
  preco_base_unitario: number
}

function plateParaEntrada(plate: PlateFormulario): PlateInput {
  return {
    nome: plate.nome,
    quantidade_pecas: Number(plate.quantidadePecas),
    repeticoes: Number(plate.repeticoes),
    tempo_execucao_minutos: Number(plate.tempoMinutos),
    capacidade_comercial: Number(plate.capacidadeComercial),
    parcial_quantidade_comercial: plate.parcialQuantidadeComercial,
    parcial_tempo_segundos: plate.tempoParcialSegundos === '' ? null : Number(plate.tempoParcialSegundos),
    filamentos: plate.filamentos.map((item) => ({
      filamento_id: Number(item.filamentoId),
      gramas_por_execucao: Number(item.gramasPorExecucao),
      gramas_parcial: item.gramasParcial === '' ? null : Number(item.gramasParcial),
    })),
  }
}

function formaPagamentoInicial(valor?: string | null) {
  const mapa: Record<string, string> = {
    'Cartao Credito': 'Cartão de Crédito',
    'Cartao Debito': 'Cartão de Débito',
    Transferencia: 'Transferência',
  }
  return valor ? (mapa[valor] ?? valor) : 'Pix'
}

function formatarDuracao(segundos: number) {
  const total = Math.max(0, Math.round(segundos))
  const horas = Math.floor(total / 3600)
  const minutos = Math.floor((total % 3600) / 60)
  const resto = total % 60
  return `${horas}h ${minutos}min${resto ? ` ${resto}s` : ''}`
}

function ResumoFatiado({ modelo }: { modelo: ModeloFatiado }) {
  const gramas = modelo.cores.reduce((s, c) => s + c.gramas, 0)
  return (
    <div className="flex min-w-0 items-center gap-3 text-xs">
      {modelo.miniatura && <MiniaturaKit src={modelo.miniatura} nome={modelo.nome} />}
      <div className="min-w-0 break-words">
        <strong>{modelo.nome}</strong>
        <p className="mt-1 text-muted-foreground">
          {modelo.segundos ? `${formatarDuracao(modelo.segundos)} · ${gramas.toLocaleString('pt-BR')} g no fatiador` : 'Sem dados de fatiamento'}
        </p>
      </div>
    </div>
  )
}

export function OrcamentoPage({ 
  clientes, 
  filamentos, 
  insumosList,
  impressoras,
  custoHoraMaquina,
  tarifaEnergia,
  potenciaW,
  margemPerdasPadrao,
  taxaVenda,
  valorHoraTrabalho,
  fatorB2CPersonalizado,
  fatorB2BPiloto,
  fatorB2BRecorrente,
  pedidoMinimoB2B,
  produtosAcabados,
  referenciasPrecos,
  clienteInicialId,
  pedidoInicial,
  pedidoEdicaoId,
}: { 
  clientes: Cliente[]
  filamentos: FilamentoCompleto[]
  insumosList: Insumo[]
  impressoras: Impressora[]
  custoHoraMaquina: number
  tarifaEnergia: number
  potenciaW: number
  margemPerdasPadrao: number
  taxaVenda: number
  valorHoraTrabalho: number
  fatorB2CPersonalizado: number
  fatorB2BPiloto: number
  fatorB2BRecorrente: number
  pedidoMinimoB2B: number
  produtosAcabados: ProdutoAcabadoVenda[]
  referenciasPrecos: ReferenciaPreco[]
  clienteInicialId?: number | null
  pedidoInicial?: PedidoParaDuplicar | null
  pedidoEdicaoId?: number | null
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  
  // Basic info
  const [nomeDaPeca, setNomeDaPeca] = useState(pedidoInicial?.nome_da_peca ?? '')
  const [vendaKit, setVendaKit] = useState(Boolean(pedidoInicial?.composicao_kit))
  const iniciouPorPeca = Boolean(pedidoInicial?.impressao_por_peca)
  const [impressaoIndividual, setImpressaoIndividual] = useState(iniciouPorPeca || !pedidoInicial)
  const [porPeca, setPorPeca] = useState(pedidoInicial?.composicao_kit?.[0]?.preco_unitario !== null)
  const [linhasKit, setLinhasKit] = useState<LinhaKit[]>(() =>
    pedidoInicial?.composicao_kit?.map((item, indice) => ({
      id: `kit-${indice}`, nome: item.nome, quantidade: item.quantidade, preco: item.preco_unitario ?? '',
      miniatura: item.miniatura,
      ficha: fichaInicial(`kit-${indice}`, iniciouPorPeca ? pedidoInicial?.plates[indice] : undefined),
    })) ?? [{ id: 'kit-0', nome: '', quantidade: 1, preco: '', ficha: fichaInicial('kit-0') }],
  )
  const precoPorPeca = vendaKit && porPeca
  const [precoEmEdicao, setPrecoEmEdicao] = useState<string | null>(null)
  function alterarLinhaKit(id: string, valores: Partial<LinhaKit>) {
    setLinhasKit(atuais => atuais.map(item => item.id === id ? { ...item, ...valores } : item))
  }
  const [atendimentoTipo, setAtendimentoTipo] = useState<'Encomenda' | 'Estoque'>(pedidoInicial?.atendimento_tipo ?? 'Encomenda')
  const [produtoVersaoEstoqueId, setProdutoVersaoEstoqueId] = useState<number | null>(pedidoInicial?.atendimento_tipo === 'Estoque' ? pedidoInicial.produto_versao_id : null)
  const [clienteId, setClienteId] = useState(
    clienteInicialId && clientes.some((cliente) => cliente.id === clienteInicialId)
      ? String(clienteInicialId)
      : '',
  )
  const [tempoHoras, setTempoHoras] = useState<number | ''>(pedidoInicial?.tempo_impressao_horas ?? '')
  const [quantidade, setQuantidade] = useState(Math.max(1, Math.round(pedidoInicial?.quantidade ?? 1)))
  const [modoCalculo, setModoCalculo] = useState<'Tradicional' | 'Plates'>(iniciouPorPeca ? MODO_CALCULO_TRADICIONAL : pedidoInicial?.modo_calculo ?? MODO_CALCULO_TRADICIONAL)
  const kitEncomenda = vendaKit && atendimentoTipo === 'Encomenda'
  const porModelo = kitEncomenda && modoCalculo === MODO_CALCULO_TRADICIONAL && impressaoIndividual
  const juntos = kitEncomenda && modoCalculo === MODO_CALCULO_TRADICIONAL && !impressaoIndividual
  const [dimensionamentoPlates, setDimensionamentoPlates] = useState<'Manual' | 'Automatico'>(pedidoInicial?.plates_dimensionamento ?? DIMENSIONAMENTO_PLATES_MANUAL)
  const [quantidadePlatesRevisada, setQuantidadePlatesRevisada] = useState<number | null>(Math.max(1, Math.round(pedidoInicial?.quantidade ?? 1)))
  const [assinaturaUltimaConversao, setAssinaturaUltimaConversao] = useState<string | null>(null)
  const [tipoPedido, setTipoPedido] = useState(
    pedidoInicial?.tipo_venda && TIPOS_PEDIDO.includes(pedidoInicial.tipo_venda)
      ? pedidoInicial.tipo_venda
      : (pedidoInicial?.quantidade ?? 1) >= 4 ? 'B2C lote (4+)' : 'B2C personalizado (1-3)',
  )
  const [impressoraId, setImpressoraId] = useState(
    pedidoInicial?.impressora_id ? String(pedidoInicial.impressora_id) : '',
  )
  
  // Arrays
  const [materiais, setMateriais] = useState<MaterialPedido[]>(
    pedidoInicial?.materiais.map((item, index) => ({ id: `duplicado-filamento-${index}`, filamentoId: String(item.filamento_id), pesoGasto: item.peso_gasto_gramas })) ?? [],
  )
  const [plates, setPlates] = useState<PlateFormulario[]>(
    iniciouPorPeca ? [] : pedidoInicial?.plates.map((plate, index) => ({
      id: `plate-inicial-${index}`,
      nome: plate.nome,
      quantidadePecas: plate.quantidade_pecas,
      repeticoes: plate.repeticoes,
      tempoMinutos: plate.tempo_execucao_minutos,
      capacidadeComercial: plate.capacidade_comercial ?? plate.quantidade_pecas,
      parcialQuantidadeComercial: plate.parcial_quantidade_comercial ?? null,
      tempoParcialSegundos: plate.parcial_tempo_segundos ?? '',
      filamentos: plate.filamentos.map((item, materialIndex) => ({
        id: `plate-inicial-${index}-filamento-${materialIndex}`,
        filamentoId: String(item.filamento_id),
        gramasPorExecucao: item.gramas_por_execucao,
        gramasParcial: item.gramas_parcial ?? '',
      })),
    })) ?? [],
  )
  const [insumos, setInsumos] = useState<InsumoFormulario[]>(
    pedidoInicial?.insumos.map((item, index) => ({
      id: `duplicado-insumo-${index}`,
      insumoId: String(item.insumo_id),
      quantidade: item.quantidade,
      quantidadeReferencia: item.quantidade,
      quantidadeComercialReferencia: Math.max(1, Math.round(pedidoInicial?.quantidade ?? 1)),
    })) ?? [],
  )

  // Faturamento e Custos Extras
  const [desconto, setDesconto] = useState<number | ''>(pedidoInicial?.desconto || '')
  const [freteCobrado, setFreteCobrado] = useState<number | ''>(pedidoInicial?.frete_cobrado || '')
  const [fretePago, setFretePago] = useState<number | ''>(pedidoInicial?.frete_pago || '')
  const [custoEmbalagem, setCustoEmbalagem] = useState<number | ''>(pedidoInicial?.custo_embalagem || '')
  const [materiaisAvulsosPorUnidade, setMateriaisAvulsosPorUnidade] = useState<number | ''>(pedidoInicial?.materiais_avulsos_por_unidade || '')
  const [horasTrabalhoAtivo, setHorasTrabalhoAtivo] = useState<number | ''>(pedidoInicial?.horas_trabalho_ativo || '')
  const [setupProjeto, setSetupProjeto] = useState<number | ''>(pedidoInicial?.setup_projeto || '')
  const [margemPerdas, setMargemPerdas] = useState(pedidoInicial?.margem_perdas ?? margemPerdasPadrao)
  const [precoUnitarioVenda, setPrecoUnitarioVenda] = useState<number | ''>(pedidoInicial?.preco_unitario_original || '')
  const [dataEntrega, setDataEntrega] = useState(pedidoEdicaoId ? pedidoInicial?.data_entrega?.slice(0, 10) ?? '' : '')
  const [validadeOrcamento, setValidadeOrcamento] = useState(pedidoEdicaoId ? pedidoInicial?.validade_orcamento?.slice(0, 10) ?? '' : '')
  const [vencimentoEm, setVencimentoEm] = useState(pedidoEdicaoId ? pedidoInicial?.vencimento_em?.slice(0, 10) ?? '' : '')
  const [parcelas, setParcelas] = useState(pedidoInicial?.parcelas ?? 1)
  const [sinalPercentual, setSinalPercentual] = useState(pedidoInicial?.sinal_percentual ?? 0)
  const [condicaoPagamento, setCondicaoPagamento] = useState(formaPagamentoInicial(pedidoInicial?.condicao_pagamento))

  // UI state
  const [sucesso, setSucesso] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [avisoDimensionamento, setAvisoDimensionamento] = useState('')
  const [trocaManualPendente, setTrocaManualPendente] = useState(false)
  const [leitura, setLeitura] = useState<LeituraKit>({ destino: '', progresso: '', erros: [] })
  const [importacao, setImportacao] = useState<{
    modelos: ModeloFatiado[]; horas?: number; materiais?: MaterialPedido[]
  } | null>(null)
  const [referencias, setReferencias] = useState<ModeloFatiado[]>([])
  const [separarPlacas, setSepararPlacas] = useState(true)

  function preencherPlate(modelo: ModeloFatiado, atual = criarPlateBase()): PlateFormulario {
    if (modelo.cores.length > 16) throw new Error('Cada plate aceita até 16 filamentos.')
    return {
      ...atual, modelo, nome: modelo.nome, tempoMinutos: modelo.minutos ?? '',
      parcialQuantidadeComercial: null, tempoParcialSegundos: '',
      filamentos: modelo.cores.length ? modelo.cores.map(cor => ({
        id: gerarIdentificadorOperacao('plate-filamento'), filamentoId: cor.filamento,
        gramasPorExecucao: cor.gramas, gramasParcial: '', origem: cor.origem, hex: cor.hex,
      })) : atual.filamentos,
    }
  }

  async function importarProducao(arquivos: File[], destino: string) {
    if (leitura.progresso || isPending || !arquivos.length) return
    const individual = destino.startsWith('plate-') || destino.startsWith('parcial-')
    const referencia = destino === 'referencia'
    setErrorMsg('')
    setLeitura({ destino, progresso: 'Abrindo leitor…', erros: [] })
    try {
      if (arquivos.length > (individual ? 1 : 30)) throw new Error(individual ? 'Escolha um único arquivo.' : 'Escolha até 30 arquivos.')
      const { lerModelosKit, totaisFatiados } = await import('@/lib/arquivos-fatiados.mjs')
      const modelos: ModeloFatiado[] = []
      for (const [i, arquivo] of arquivos.entries()) {
        setLeitura({ destino, progresso: `Lendo ${i + 1} de ${arquivos.length} · ${arquivo.name}`, erros: [] })
        modelos.push(...await lerModelosKit(arquivo, filamentos, 'placas'))
        if (modelos.length > 100) throw new Error('Selecione até 100 placas por vez.')
      }
      const totais = totaisFatiados(modelos)
      const primeira = modelos[0]
      let aviso: string | undefined
      if (referencia) {
        setReferencias(modelos)
      } else if (individual) {
        const plate = plates.find(p => destino === 'plate-' + p.id || destino === 'parcial-' + p.id)
        if (!plate) throw new Error('Plate não encontrada.')
        const numero = plate.modelo?.placa ?? Number(plate.nome.match(/ · Placa (\d+)$/)?.[1])
        const modelo = modelos.length === 1 ? primeira : modelos.find(m => m.placa === numero)
        if (!modelo) throw new Error('Use um arquivo com uma placa ou importe todas em “Importar 3MF das plates”.')
        if (!modelo.segundos) throw new Error('Exporte a placa fatiada com tempo e consumo.')
        if (destino.startsWith('parcial-')) {
          const restante = quantidade % Number(plate.capacidadeComercial)
          const pesos = new Map(modelo.cores.map(c => [c.filamento, c.gramas]))
          if (!restante || pesos.has('') || pesos.size !== plate.filamentos.length ||
              plate.filamentos.some(m => !pesos.has(m.filamentoId))) {
            throw new Error('Confira os filamentos da plate cheia. A parcial precisa usar os mesmos filamentos. Você também pode informar os valores à mão.')
          }
          atualizarPlateFormulario(plate.id, {
            parcialQuantidadeComercial: restante, tempoParcialSegundos: Math.round(modelo.segundos),
            filamentos: plate.filamentos.map(m => ({ ...m, gramasParcial: pesos.get(m.filamentoId)! })),
          })
        } else {
          const nova = preencherPlate(modelo, plate)
          const nome = plate.nome.trim()
          atualizarPlateFormulario(plate.id, { ...nova, nome: nome && nome !== 'Plate 1' ? nome : nova.nome }, true)
        }
      } else if (destino === 'plates') {
        const novas = modelos.map(m => preencherPlate(m))
        const preenchidas = plates.length > 1 || plates.some(p => p.modelo || p.tempoMinutos !== '' || p.filamentos.some(f => f.filamentoId || f.gramasPorExecucao !== '') ||
          p.quantidadePecas !== quantidade * (kit.quantidade || 1) ||
          p.repeticoes !== 1 || p.capacidadeComercial !== quantidade || (p.nome && p.nome !== (nomeDaPeca || 'Plate 1')))
        if (preenchidas && !window.confirm('Substituir as plates preenchidas pelas do arquivo? Confira as capacidades e repetições após importar.')) {
          setLeitura({ destino, progresso: '', erros: [] })
          return
        }
        setPlates(novas)
        setQuantidadePlatesRevisada(quantidade)
        setAvisoDimensionamento('')
        if (!totais) aviso = 'Complete manualmente os tempos e consumos ausentes.'
      } else if (totais) {
        if (totais.cores.some(c => c.gramas > 100000)) throw new Error('Consumo acima de 100.000 g por filamento.')
        const horas = totais.minutos / 60
        const novosMateriais = totais.cores.map(cor => ({
          id: gerarIdentificadorOperacao('material'), filamentoId: cor.filamento, pesoGasto: cor.gramas, origem: cor.origem, hex: cor.hex,
        }))
        setTempoHoras(horas)
        setMateriais(novosMateriais)
        setImportacao({ modelos, horas, materiais: novosMateriais })
      } else {
        if (destino === 'mesa') throw new Error('Para preencher o tempo e o consumo, exporte o 3MF fatiado da mesa.')
        setImportacao({ modelos })
        aviso = 'Há arquivos sem fatiamento completo. Os totais foram preservados. Preencha à mão ou importe todos os arquivos fatiados.'
      }
      if (!individual && !referencia) {
        if (!nomeDaPeca.trim() && arquivos.length === 1) setNomeDaPeca(primeira.projeto)
        if (kitEncomenda && linhasKit.length === 1 && !linhasKit[0].nome.trim() && !linhasKit[0].miniatura &&
            !linhasKit[0].ficha.minutos && linhasKit[0].ficha.cores.every(cor => !cor.filamento && !cor.gramas) &&
            linhasKit[0].preco === '' && linhasKit[0].quantidade === 1) {
          setLinhasKit(modelos.map(m => ({ ...novaLinhaKit(m.nome), miniatura: m.miniatura })))
        }
      }
      const resumo = individual ? 'Dados importados.' : `${arquivos.length} ${arquivos.length === 1 ? 'arquivo' : 'arquivos'} · ${modelos.length} ${modelos.length === 1 ? 'placa' : 'placas'}` +
        (totais ? ` · ${formatarDuracao(totais.segundos)} no fatiador` : '')
      setLeitura({ destino, progresso: '', erros: [], resumo, aviso })
    } catch (erro) {
      setLeitura({ destino, progresso: '', erros: [erro instanceof Error ? erro.message : 'Não foi possível ler o arquivo.'] })
    }
  }

  async function importarFatiados(arquivos: File[], destino: string) {
    if (leitura.progresso || isPending || !arquivos.length) return
    const lote = destino === 'lote'
    const soModelos = lote && !porModelo
    const erros: string[] = []
    let importados = 0
    let modelos = 0
    let pendentes = 0
    let semConsumo = 0
    let imagens = 0
    if (arquivos.length > (lote ? 30 : 1)) {
      setLeitura({ destino, progresso: '', erros: [lote ? 'Escolha até 30 arquivos por vez.' : 'Escolha um único arquivo.'] })
      return
    }
    setErrorMsg('')
    setLeitura({ destino, progresso: 'Abrindo leitor…', erros: [] })
    try {
      const { lerModelosKit, lerMiniaturaKit } = await import('@/lib/arquivos-fatiados.mjs')
      let linhas = [...linhasKit]
      for (const [indice, arquivo] of arquivos.entries()) {
        setLeitura({ destino, progresso: `Lendo ${indice + 1} de ${arquivos.length} · ${arquivo.name}`, erros: [] })
        try {
          const idAlvo = destino.replace(/^imagem-/, '')
          const alvo = linhas.find(linha => linha.id === idAlvo)
          const placaAlvo = alvo?.ficha.placa ?? (Number(alvo?.nome.match(/ · Placa (\d+)$/)?.[1]) || 0)
          if (destino.startsWith('imagem-')) {
            const miniatura = await lerMiniaturaKit(arquivo, placaAlvo)
            if (!miniatura) throw new Error('Este 3MF não tem uma prévia de placa ou capa disponível.')
            alterarLinhaKit(idAlvo, { miniatura })
            return
          }
          const separar = lote ? separarPlacas : !!placaAlvo
          const modo = soModelos ? (separar ? 'modelosPorPlaca' : 'modelo') : separar ? 'placas' : 'peca'
          const resultados = await lerModelosKit(arquivo, filamentos, modo)
          const fichas = placaAlvo && resultados.length > 1 ? resultados.filter(p => p.placa === placaAlvo) : resultados
          if (!fichas.length) throw new Error(`Placa ${placaAlvo} ausente no arquivo.`)
          // Só efetiva o arquivo inteiro se todas as placas couberem e não houver duplicatas.
          const novas = [...linhas]
          if (lote && fichas.length > 1) {
            const chave = normalizarChaveTexto(fichas[0].projeto)
            const agrupado = novas.findIndex(linha => normalizarChaveTexto(linha.nome) === chave)
            if (agrupado >= 0) {
              const anterior = novas[agrupado]
              if (!window.confirm(`Substituir “${anterior.nome}” por ${fichas.length} placas? A quantidade, o preço e os filamentos dessa linha serão recalculados.`)) continue
              novas[agrupado] = novaLinhaKit()
            }
          }
          for (const dados of fichas) {
            if (dados.cores.length > 16) throw new Error('Cada modelo aceita até 16 filamentos.')
            const cores = dados.cores.map(cor => ({ ...cor, id: gerarIdentificadorOperacao('cor') }))
            const placa = dados.placa ? ` · Placa ${dados.placa}` : ''
            const origem = dados.segundos ? `${arquivo.name}${placa} · ${formatarDuracao(dados.segundos)} no fatiador` : ''
            const ficha = dados.minutos === null ? null : { minutos: dados.minutos, cores, arquivo: origem, placa: dados.placa }
            inserirModelo(novas, destino, dados.nome, ficha, dados.miniatura)
          }
          linhas = novas
          modelos += fichas.length
          imagens += fichas.filter(f => f.miniatura).length
          semConsumo += fichas.filter(f => f.minutos === null).length
          pendentes += fichas.flatMap(f => f.cores).filter(cor => !cor.filamento).length
          importados++
        } catch (erro) {
          erros.push(`${arquivo.name} — ${erro instanceof Error ? erro.message : 'Não foi possível ler o arquivo.'}`)
        }
      }
      setLinhasKit(linhas)
    } catch {
      erros.push('Não foi possível abrir o leitor. Recarregue a página e tente novamente.')
    } finally {
      let resumo
      if (lote && importados) {
        resumo = `Arquivos importados: ${importados} de ${arquivos.length}. Modelos: ${modelos}. Com prévia: ${imagens}.`
        if (soModelos) resumo += ' Os totais da mesa foram preservados.'
        else if (modelos > semConsumo) resumo += pendentes ? ' Escolha os filamentos em aberto.' : ' Confira as cores sugeridas.'
      }
      const aviso = semConsumo && !soModelos
        ? `Sem dados completos de impressão: ${semConsumo}. Preencha o tempo e o consumo que faltam ou importe o 3MF fatiado. Para uma única mesa, use “Todos juntos”.`
        : undefined
      setLeitura({ destino, progresso: '', erros, resumo, aviso })
    }
  }

  // ─── ADD ITEMS ──────────────────────────────────────────────────
  function addMaterial() {
    setMateriais([...materiais, { id: gerarIdentificadorOperacao('material'), filamentoId: '', pesoGasto: '' }])
  }
  function removeMaterial(id: string) {
    setMateriais(materiais.filter(m => m.id !== id))
  }
  function criarPlateBase(): PlateFormulario {
    return {
      id: gerarIdentificadorOperacao('plate'), nome: '', quantidadePecas: quantidade, repeticoes: 1,
      tempoMinutos: '', capacidadeComercial: quantidade, parcialQuantidadeComercial: null,
      tempoParcialSegundos: '',
      filamentos: [{ id: gerarIdentificadorOperacao('plate-filamento'), filamentoId: '', gramasPorExecucao: '', gramasParcial: '' }],
    }
  }
  function ativarModoPlates() {
    const transicao = resolverAtivacaoModoPlates({
      modoAtual: modoCalculo,
      possuiPlates: plates.length > 0,
      quantidade,
      quantidadeRevisada: quantidadePlatesRevisada,
    })
    if (!transicao.alterarModo) return
    // Qualquer edição dos materiais cria outra lista. Só reutilize as placas
    // originais se a conversão preservar os valores atuais do formulário.
    if (transicao.inicializarPlates && importacao?.materiais === materiais && importacao.horas === tempoHoras &&
        importacao.modelos.every(m => m.cores.length <= 16) &&
        importacao.modelos.reduce((s, m) => s + Number(m.minutos), 0) === Math.round(Number(tempoHoras) * 60)) {
      setPlates(importacao.modelos.map(m => preencherPlate(m)))
    } else if (transicao.inicializarPlates) {
      setPlates([{
        ...criarPlateBase(),
        nome: nomeDaPeca || 'Plate 1',
        quantidadePecas: quantidade * (kit.quantidade || 1),
        tempoMinutos: tempoHoras === '' ? '' : Math.max(1, Math.round(Number(tempoHoras) * 60)),
        filamentos: materiais.length > 0 ? materiais.map((material) => ({
          id: gerarIdentificadorOperacao('plate-filamento'), filamentoId: material.filamentoId,
          gramasPorExecucao: material.pesoGasto, gramasParcial: '',
        })) : [{ id: gerarIdentificadorOperacao('plate-filamento'), filamentoId: '', gramasPorExecucao: '', gramasParcial: '' }],
      }])
    }
    setQuantidadePlatesRevisada(transicao.quantidadeRevisada)
    setModoCalculo(MODO_CALCULO_PLATES)
  }
  function duplicarPlate(id: string) {
    const original = plates.find((plate) => plate.id === id)
    if (!original) return
    const copia = {
      ...original,
      id: gerarIdentificadorOperacao('plate'),
      nome: `${original.nome || 'Plate'} — cópia`,
      filamentos: original.filamentos.map((item) => ({ ...item, id: gerarIdentificadorOperacao('plate-filamento') })),
    }
    const indice = plates.findIndex((plate) => plate.id === id)
    setPlates([...plates.slice(0, indice + 1), copia, ...plates.slice(indice + 1)])
  }
  function atualizarPlateFormulario(id: string, parcial: Partial<PlateFormulario>, invalidaParcial = false) {
    const existente = plates.find((item) => item.id === id)
    const deveInvalidar = Boolean(existente && invalidaParcial &&
      (existente.parcialQuantidadeComercial != null || existente.tempoParcialSegundos !== '' ||
       existente.filamentos.some((material) => material.gramasParcial !== '')))
    if (deveInvalidar) {
      setAvisoDimensionamento('A referência mudou. Os valores reais da plate parcial foram removidos e a estimativa proporcional foi recalculada.')
    }
    setPlates((lista) => lista.map((item) => {
      if (item.id !== id) return item
      const atualizada = { ...item, ...parcial }
      if (!deveInvalidar) return atualizada
      return {
        ...atualizada,
        parcialQuantidadeComercial: null,
        tempoParcialSegundos: '',
        filamentos: atualizada.filamentos.map((material) => ({ ...material, gramasParcial: '' })),
      }
    }))
  }
  function addInsumo() {
    setInsumos([...insumos, {
      id: gerarIdentificadorOperacao('insumo'), insumoId: '', quantidade: '', quantidadeReferencia: '',
      quantidadeComercialReferencia: quantidade,
    }])
  }
  function removeInsumo(id: string) {
    setInsumos(insumos.filter(i => i.id !== id))
  }
  function alterarQuantidade(novaQuantidade: number) {
    if (!Number.isSafeInteger(novaQuantidade) || novaQuantidade < 1) return
    const proximo = aplicarAlteracaoQuantidade({
      modoCalculo, quantidadeAtual: quantidade, novaQuantidade, tempoHoras, materiais, insumos,
    })
    if (!kitEncomenda) {
      setTempoHoras(proximo.tempoHoras)
      setMateriais(proximo.materiais)
    }
    setInsumos(proximo.insumos)
    if (modoCalculo === MODO_CALCULO_PLATES && dimensionamentoPlates === DIMENSIONAMENTO_PLATES_AUTOMATICO) {
      const parciais = invalidarParciaisIncompativeis(plates, novaQuantidade)
      setPlates(parciais.plates)
      if (parciais.invalidou) {
        setAvisoDimensionamento('A quantidade mudou o restante das plates. Os valores reais das parciais foram removidos e as estimativas proporcionais foram recalculadas.')
      }
    }
    setQuantidade(proximo.quantidade)
  }

  function solicitarDimensionamentoManual(confirmar = false) {
    const transicao = resolverTrocaParaDimensionamentoManual({
      dimensionamentoAtual: dimensionamentoPlates,
      quantidadeRevisada: quantidadePlatesRevisada,
      confirmar,
    })
    if (transicao.solicitarConfirmacao) {
      setTrocaManualPendente(true)
      return
    }
    if (!transicao.alterar) return
    setDimensionamentoPlates(DIMENSIONAMENTO_PLATES_MANUAL)
    setQuantidadePlatesRevisada(transicao.quantidadeRevisada)
    setTrocaManualPendente(false)
    setAvisoDimensionamento('A composição automática foi preservada como referência. Revise as repetições manuais antes de salvar; elas não são inferidas silenciosamente.')
  }

  function ativarDimensionamentoAutomatico() {
    if (dimensionamentoPlates === DIMENSIONAMENTO_PLATES_AUTOMATICO) return
    setDimensionamentoPlates(DIMENSIONAMENTO_PLATES_AUTOMATICO)
    setTrocaManualPendente(false)
    setPlates((lista) => lista.map((plate) => ({
      ...plate,
      capacidadeComercial: plate.capacidadeComercial || plate.quantidadePecas || quantidade,
    })))
    setAvisoDimensionamento('O dimensionamento automático recalcula sempre a partir das referências cheias, sem alterar os dados originais do fatiador.')
  }

  // ─── CALCULATIONS ────────────────────────────────────────────────
  const producaoKit = useMemo(() => {
    if (!porModelo) return null
    const fichasKit = linhasKit.map(({ ficha }) => ({
      tempo_execucao_minutos: ficha.minutos,
      filamentos: ficha.cores.map(cor => ({
        filamento_id: Number(cor.filamento), gramas_por_execucao: Number(cor.gramas),
      })),
    }))
    try {
      const modelos = linhasKit.map(linha => ({ nome: linha.nome, quantidade: Number(linha.quantidade) }))
      return agruparImpressaoPorPeca(modelos, quantidade, fichasKit)
    } catch {
      return null
    }
  }, [porModelo, linhasKit, quantidade])
  const agregacaoPlates = useMemo(() => {
    if (modoCalculo !== MODO_CALCULO_PLATES) return null
    try {
      const referencias = plates.map(plateParaEntrada)
      return dimensionamentoPlates === DIMENSIONAMENTO_PLATES_AUTOMATICO
        ? validarEDimensionarPlatesAutomaticamente(referencias, quantidade)
        : validarEAgruparPlates(referencias)
    } catch {
      return null
    }
  }, [modoCalculo, dimensionamentoPlates, plates, quantidade])
  const agregacaoAutomatica = dimensionamentoPlates === DIMENSIONAMENTO_PLATES_AUTOMATICO
    ? agregacaoPlates as ReturnType<typeof validarEDimensionarPlatesAutomaticamente> | null
    : null
  const execucoesAutomaticas = agregacaoAutomatica?.execucoes ?? []
  const estadosParciaisReais = useMemo(
    () => plates.map((plate) => estadoParcialRealFormulario(plate, quantidade)),
    [plates, quantidade],
  )
  const execucoesAutomaticasFormulario = useMemo(() => {
    if (modoCalculo !== MODO_CALCULO_PLATES || dimensionamentoPlates !== DIMENSIONAMENTO_PLATES_AUTOMATICO) return []
    return plates.map((plate) => {
      try {
        return validarEDimensionarPlatesAutomaticamente([plateParaEntrada(plate)], quantidade).execucoes[0]
      } catch {
        return null
      }
    })
  }, [modoCalculo, dimensionamentoPlates, plates, quantidade])
  const produtoEstoqueSelecionado = produtosAcabados.find(item => item.produto_versao_id === produtoVersaoEstoqueId)
  const atendimentoEstoque = atendimentoTipo === 'Estoque'
  const usarFichas = porModelo || modoCalculo === MODO_CALCULO_PLATES
  const producao = porModelo ? producaoKit : agregacaoPlates
  const th = atendimentoEstoque ? 0 : usarFichas
    ? (producao?.tempoTotalHoras ?? 0)
    : Number(tempoHoras) || 0
  const materiaisCalculados = useMemo(() => atendimentoEstoque ? [] : usarFichas
    ? (producao?.materiais ?? [])
    : materiais.map((material) => ({ filamento_id: Number(material.filamentoId), peso_gasto_gramas: Number(material.pesoGasto) })),
  [atendimentoEstoque, usarFichas, producao, materiais])
  function ativarModoTradicional() {
    let transicao = resolverRetornoModoTradicional({ modoAtual: modoCalculo, agregacao: agregacaoPlates, plates })
    if (transicao.solicitarConfirmacao) {
      const confirmar = window.confirm('As plates estão incompletas e não podem ser convertidas. Voltar ao cálculo tradicional com os valores anteriores? O rascunho das plates será preservado para continuar depois.')
      transicao = resolverRetornoModoTradicional({ modoAtual: modoCalculo, agregacao: agregacaoPlates, plates, confirmar })
    }
    if (!transicao.alterarModo) return
    if (transicao.converter) {
      const conversao = converterPlatesParaTradicional({
        quantidade,
        agregacao: agregacaoPlates,
        assinaturaAnterior: assinaturaUltimaConversao,
        tempoHoras,
        materiais,
      })
      setTempoHoras(conversao.tempoHoras)
      if (conversao.sincronizou) setImportacao(null)
      setMateriais(conversao.materiais)
      setAssinaturaUltimaConversao(conversao.assinatura)
    }
    setErrorMsg('')
    setModoCalculo(MODO_CALCULO_TRADICIONAL)
  }
  const impressoraSelecionada = impressoras.find(item => item.id === Number(impressoraId))
  const potenciaAplicada = atendimentoEstoque ? 0 : impressoraSelecionada?.potencia_w ?? potenciaW
  const custoHoraAplicado = atendimentoEstoque ? 0 : impressoraSelecionada && impressoraSelecionada.custo_hora > 0
    ? impressoraSelecionada.custo_hora
    : custoHoraMaquina
  const calculo = useMemo(() => calcularPrecoPlanilha({
    tipoPedido,
    quantidade,
    tempoImpressaoHoras: th >= 0 ? th : 0,
    potenciaW: potenciaAplicada,
    tarifaEnergiaKwh: tarifaEnergia,
    custoHoraMaquina: custoHoraAplicado,
    materiais: materiaisCalculados.map((material) => {
      const filamento = filamentos.find(f => f.id === material.filamento_id)
      const peso = material.peso_gasto_gramas
      return {
        pesoGramas: Number.isFinite(peso) && peso >= 0 ? peso : 0,
        custoPorGrama: filamento ? filamento.preco_rolo / filamento.peso_rolo_gramas : 0,
      }
    }),
    custoInsumos: atendimentoEstoque ? (produtoEstoqueSelecionado?.custo_unitario_referencia ?? 0) * quantidade : insumos.reduce((acc, ins) => {
      if (!ins.insumoId || !ins.quantidade) return acc
      const item = insumosList.find(i => i.id === Number(ins.insumoId))
      return item ? acc + Number(ins.quantidade) * item.custo_unitario : acc
    }, 0),
    materiaisAvulsosPorUnidade: Number(materiaisAvulsosPorUnidade) || 0,
    horasTrabalhoAtivo: Number(horasTrabalhoAtivo) || 0,
    valorHoraTrabalho,
    custoEmbalagem: Number(custoEmbalagem) || 0,
    fretePago: Number(fretePago) || 0,
    setupProjeto: Number(setupProjeto) || 0,
    margemPerdas,
    taxaVenda,
    fatorB2CPersonalizado,
    fatorB2BPiloto,
    fatorB2BRecorrente,
    pedidoMinimoB2B,
  }), [
    tipoPedido, quantidade, th, potenciaAplicada, tarifaEnergia, custoHoraAplicado,
    atendimentoEstoque, produtoEstoqueSelecionado,
    materiaisCalculados, filamentos, insumos, insumosList, materiaisAvulsosPorUnidade,
    horasTrabalhoAtivo, valorHoraTrabalho, custoEmbalagem, fretePago,
    setupProjeto, margemPerdas, taxaVenda, fatorB2CPersonalizado,
    fatorB2BPiloto, fatorB2BRecorrente, pedidoMinimoB2B,
  ])
  const custoFilamento = calculo.filamentoSemPerdas
  const reservaMaquina = calculo.reservaMaquina
  const custoInsumos = arredondarMoeda(atendimentoEstoque ? (produtoEstoqueSelecionado?.custo_unitario_referencia ?? 0) * quantidade : insumos.reduce((acc, ins) => {
    if (!ins.insumoId || !ins.quantidade) return acc
    const item = insumosList.find(i => i.id === Number(ins.insumoId))
    if (!item) return acc
    return acc + (Number(ins.quantidade) * item.custo_unitario)
  }, 0))

  // O preço comercial informado prevalece sobre a sugestão da planilha.
  const desc = Number(desconto) || 0
  const freteC = Number(freteCobrado) || 0
  const unidadesKit = linhasKit.reduce((soma, linha) => soma + (Number(linha.quantidade) || 0), 0)
  const unidadesPedido = quantidade * unidadesKit
  const custosComuns = custoInsumos + calculo.materiaisAvulsos + calculo.maoObraAtiva +
    calculo.custoEmbalagem + calculo.fretePago + calculo.setupProjeto
  function custoPeca({ ficha }: LinhaKit) {
    if (!ficha.minutos || unidadesPedido <= 0) return null
    let custoMaterial = 0
    for (const cor of ficha.cores) {
      const f = filamentos.find(item => item.id === Number(cor.filamento))
      if (!f || !cor.gramas || cor.gramas <= 0) return null
      custoMaterial += cor.gramas * f.preco_rolo / f.peso_rolo_gramas
    }
    return custoMaterial * (1 + margemPerdas) + custosComuns / unidadesPedido +
      ficha.minutos / 60 * (custoHoraAplicado + potenciaAplicada * tarifaEnergia / 1000)
  }
  const custosPecas = porModelo ? linhasKit.map(linha => ({
    custo: custoPeca(linha), quantidade: Number(linha.quantidade),
  })) : []
  const sugestoes = porModelo && precoPorPeca ? sugerirPrecosKit(
    custosPecas, producaoKit ? calculo.precoUnitarioArredondado : null, calculo.fatorAplicado / (1 - taxaVenda),
  ) : []
  // Só o preço digitado fica no formulário. A sugestão acompanha os custos até salvar.
  const composicaoKit = vendaKit ? linhasKit.map((linha, indice) => ({
    nome: linha.nome, quantidade: Number(linha.quantidade), miniatura: linha.miniatura,
    preco_unitario: porPeca ? (linha.preco === '' ? sugestoes[indice] ?? 0 : linha.preco) : null,
  })) : null
  const kit = calcularKit(composicaoKit)
  const precoPendente = precoPorPeca && porModelo && (!producaoKit || !!kit.erro)
  const referenciaPreco = precoPorPeca ? undefined : referenciasPrecos.find((item) => (
    item.cliente_id === Number(clienteId) &&
    normalizarChaveTexto(item.nome_da_peca) === normalizarChaveTexto(nomeDaPeca)
  ))
  const precoHistorico = referenciaPreco?.preco_unitario ?? null
  const precoAutomatico = aplicarPisoHistorico(calculo.precoUnitarioArredondado, precoHistorico)
  const precoUnitario = kit.preco ?? (precoUnitarioVenda === '' ? null : Number(precoUnitarioVenda))
  const precoAplicado = precoUnitario ?? precoAutomatico
  // Enquanto o formulário ainda está vazio, a sugestão pode ser R$ 0,00.
  // Nesse estado não existe preço unitário comercial: usamos apenas o custo
  // calculado na prévia e deixamos a validação positiva para o envio.
  const precoAplicadoValido = Number.isFinite(precoAplicado) && precoAplicado > 0 ? precoAplicado : null
  const baseComercial = precoAplicadoValido !== null
    ? arredondarMoeda(precoAplicadoValido * quantidade)
    : precoPorPeca ? 0 : calculo.totalArredondado
  const valorFinal = calcularValorVenda({
    custoCalculado: baseComercial,
    quantidade,
    precoUnitario: precoAplicadoValido,
    desconto: Math.min(desc, baseComercial + freteC),
    freteCobrado: freteC,
  })
  const taxasEstimadas = arredondarMoeda(valorFinal * taxaVenda)
  const lucroEstimado = arredondarMoeda(valorFinal - taxasEstimadas - calculo.custoCompleto)
  const valorSinal = calcularValorSinal(valorFinal, sinalPercentual)
  const saldoAposSinal = arredondarMoeda(valorFinal - valorSinal)

  function resultadoPeca(indice: number) {
    const custo = custosPecas[indice]?.custo
    if (custo == null) return null
    const preco = composicaoKit?.[indice].preco_unitario ?? 0
    const receita = preco + (freteC - desc) / unidadesPedido
    return {
      custo: fmt(arredondarMoeda(custo)),
      lucro: preco > 0 ? fmt(arredondarMoeda(receita * (1 - taxaVenda) - custo)) : null,
    }
  }

  // ─── SUBMIT ──────────────────────────────────────────────────────
  function handleSubmit(e?: React.SyntheticEvent) {
    e?.preventDefault()
    if (leitura.progresso) return
    setErrorMsg('')

    if (porModelo && !producaoKit) {
      const incompleta = linhasKit.find(linha => !linha.ficha.minutos ||
        linha.ficha.cores.some(cor => !cor.filamento || Number(cor.gramas) <= 0))
      setErrorMsg(incompleta?.nome.trim() && incompleta.quantidade
        ? `Informe o tempo, o filamento e os gramas de uma unidade de “${incompleta.nome}”.`
        : kit.erro ?? 'Revise as quantidades, os tempos e os filamentos dos modelos.')
      return
    }
    if (kit.erro) {
      setErrorMsg(kit.erro)
      return
    }
    if (juntos && (!th || !materiais.length || materiais.some(m => !m.filamentoId || Number(m.pesoGasto) <= 0))) {
      setErrorMsg('Informe o tempo total e o consumo em gramas de cada filamento da impressão conjunta.')
      return
    }
    if (!atendimentoEstoque && !usarFichas && materiais.some(m => m.origem && (!m.filamentoId || Number(m.pesoGasto) <= 0))) {
      setErrorMsg('Escolha o filamento e informe os gramas de cada cor importada ou remova a linha.')
      return
    }
    const erroParcialReal = dimensionamentoPlates === DIMENSIONAMENTO_PLATES_AUTOMATICO
      ? estadosParciaisReais.flatMap((estado) => estado.erros)[0]
      : null
    if (!atendimentoEstoque && modoCalculo === MODO_CALCULO_PLATES && erroParcialReal) {
      setErrorMsg(erroParcialReal)
      return
    }
    if (!nomeDaPeca || !clienteId || (!atendimentoEstoque && th <= 0)) {
      setErrorMsg('Preencha os dados básicos corretamente.')
      return
    }
    if (atendimentoEstoque && (!produtoEstoqueSelecionado || quantidade > produtoEstoqueSelecionado.disponivel)) {
      setErrorMsg('Selecione um produto acabado com saldo suficiente para a quantidade informada.')
      return
    }
    if (!atendimentoEstoque && modoCalculo === MODO_CALCULO_PLATES && !agregacaoPlates) {
      setErrorMsg('Revise nomes, quantidades, repetições, tempos e filamentos das plates.')
      return
    }
    if (!atendimentoEstoque && modoCalculo === MODO_CALCULO_PLATES &&
        dimensionamentoPlates === DIMENSIONAMENTO_PLATES_MANUAL &&
        quantidadePlatesRevisada !== quantidade) {
      setErrorMsg('Revise as plates depois de alterar a quantidade comercial.')
      return
    }
    if (precoUnitario !== null && (!Number.isFinite(precoUnitario) || precoUnitario <= 0)) {
      setErrorMsg('Informe um preço de venda unitário válido.')
      return
    }
    if (precoAplicadoValido === null) {
      setErrorMsg('O preço calculado precisa ser maior que zero antes de salvar.')
      return
    }
    if (desc > baseComercial + freteC) {
      setErrorMsg('O desconto não pode ser maior que o valor do orçamento.')
      return
    }
    if (!Number.isFinite(sinalPercentual) || sinalPercentual < 0 || sinalPercentual > 100) {
      setErrorMsg('O sinal deve ficar entre 0% e 100%.')
      return
    }

    const payloadMateriais = materiaisCalculados.filter(m => m.filamento_id && m.peso_gasto_gramas)

    const payloadInsumos = (atendimentoEstoque ? [] : insumos)
      .filter(i => i.insumoId && i.quantidade)
      .map(i => ({ insumo_id: Number(i.insumoId), quantidade: Number(i.quantidade) }))

    startTransition(async () => {
      const payload = {
        nome_da_peca: nomeDaPeca,
        composicao_kit: composicaoKit,
        cliente_id: Number(clienteId),
        tempo_impressao_horas: th,
        quantidade,
        tipo_pedido: tipoPedido,
        materials: payloadMateriais,
        insumos: payloadInsumos,
        materiais_avulsos_por_unidade: Number(materiaisAvulsosPorUnidade) || 0,
        horas_trabalho_ativo: Number(horasTrabalhoAtivo) || 0,
        setup_projeto: Number(setupProjeto) || 0,
        margem_perdas: margemPerdas,
        impressora_id: impressoraId ? Number(impressoraId) : null,
        custo_embalagem: Number(custoEmbalagem) || 0,
        desconto: desc,
        frete_cobrado: freteC,
        frete_pago: Number(fretePago) || 0,
        data_entrega: dataEntrega || undefined,
        validade_orcamento: validadeOrcamento || undefined,
        vencimento_em: vencimentoEm || undefined,
        parcelas,
        sinal_percentual: sinalPercentual,
        condicao_pagamento: condicaoPagamento,
        pedido_origem_id: pedidoEdicaoId ? undefined : pedidoInicial?.origem_id,
        preco_unitario: precoUnitario ?? undefined,
        impressao_por_peca: porModelo,
        modo_calculo: porModelo ? MODO_CALCULO_PLATES : modoCalculo,
        plates_dimensionamento: porModelo ? DIMENSIONAMENTO_PLATES_MANUAL : dimensionamentoPlates,
        plates: producaoKit?.plates ?? (modoCalculo === MODO_CALCULO_PLATES ? plates.map(plateParaEntrada) : []),
        plates_quantidade_revisada: modoCalculo === MODO_CALCULO_PLATES ? quantidadePlatesRevisada ?? undefined : undefined,
        atendimento_tipo: atendimentoTipo,
        produto_versao_estoque_id: atendimentoEstoque ? produtoVersaoEstoqueId ?? undefined : undefined,
      }
      const res = pedidoEdicaoId
        ? await atualizarOrcamento(pedidoEdicaoId, payload)
        : await criarPedido(payload)

      if (res.success) {
        setSucesso(true)
        setTimeout(() => router.push(res.pedidoId ? `/pedidos/${res.pedidoId}` : '/orcamentos'), 1200)
      } else {
        setErrorMsg(res.message)
      }
    })
  }

  const fmt = (v: number) => 'R$ ' + v.toFixed(2).replace('.', ',')

  if (sucesso) {
    return (
      <div className="flex min-h-[400px] flex-col items-center justify-center text-center">
        <div className="mb-6 flex size-20 items-center justify-center rounded-full bg-emerald-500/10 text-success">
          <CheckCircle2 size={40} />
        </div>
        <h2 className="mb-2 text-2xl font-bold text-foreground">{pedidoEdicaoId ? 'Orçamento Atualizado!' : 'Orçamento Gerado!'}</h2>
        <p className="text-sm text-muted-foreground">{pedidoEdicaoId ? 'As alterações foram salvas com segurança.' : 'O orçamento foi salvo como rascunho. Aprove-o antes de iniciar a produção.'}</p>
      </div>
    )
  }

  return (
    <div className="studio-quote-workbench ops-quote">
      <nav className="studio-quote-steps" aria-label="Seções do orçamento">
        <a href="#quote-details">
          <Box size={17} /> Pedido
        </a>
        <a href={atendimentoEstoque ? "#quote-details" : porModelo ? "#kit-print" : "#quote-materials"}>
          <Layers3 size={17} />{" "}
          {atendimentoEstoque ? "Produto em estoque" : "Materiais e produção"}
        </a>
        <a href="#quote-logistics">
          <Truck size={17} /> Valores e entrega
        </a>
      </nav>
      <form onSubmit={handleSubmit} className="studio-quote-form space-y-6" inert={Boolean(leitura.progresso) || isPending}>
        {pedidoInicial && !pedidoEdicaoId && (
          <div className="rounded-xl border border-accent/20 bg-accent/[0.06] p-4 text-xs leading-5 text-accent/80">
            Cópia de{" "}
            {pedidoInicial.origem_numero ??
              `pedido #${pedidoInicial.origem_id}`}{" "}
            (valor anterior:{" "}
            {pedidoInicial.valor_total_original.toLocaleString("pt-BR", {
              style: "currency",
              currency: "BRL",
            })}
            ). O preço comercial por unidade foi preservado; os custos técnicos
            serão recalculados com os valores atuais. Cliente, datas, pagamentos
            e produção anterior não serão copiados.
          </div>
        )}
        {pedidoInicial && pedidoEdicaoId && (
          <div className="rounded-xl border border-blue-400/20 bg-blue-400/[0.06] p-4 text-xs leading-5 text-info">
            Editando{" "}
            {pedidoInicial.origem_numero ??
              `orçamento #${pedidoInicial.origem_id}`}
            . Esta opção fica disponível somente antes da aprovação, sem
            pagamento e sem produção iniciada.
          </div>
        )}

        {/* 1. Dados Básicos */}
        <section
          id="quote-details"
          className="studio-form-card rounded-2xl border border-border bg-card p-6"
        >
          <div className="studio-form-heading">
            <span>
              <Box size={20} />
            </span>
            <div>
              <h2>Dados do pedido</h2>
              <p>Cliente, produto e quantidade do pedido.</p>
            </div>
          </div>
          <div className="ops-quote-mode-label">Atendimento</div>
          <div className="ops-quote-modes">
            <button
              type="button"
              onClick={() => setAtendimentoTipo("Encomenda")}
              aria-label="Produzir sob encomenda"
              aria-pressed={atendimentoTipo === "Encomenda"}
              className={`rounded-lg px-3 py-2 text-xs font-medium ${atendimentoTipo === "Encomenda" ? "bg-subtle text-foreground" : "text-muted-foreground"}`}
            >
              <PrinterOption />
              <span>
                <strong>Produzir sob encomenda</strong>
                <small>Calcular materiais e impressão</small>
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                const primeiro = produtosAcabados[0];
                setAtendimentoTipo("Estoque");
                setModoCalculo(MODO_CALCULO_TRADICIONAL);
                if (primeiro && !produtoVersaoEstoqueId) {
                  setProdutoVersaoEstoqueId(primeiro.produto_versao_id);
                  setNomeDaPeca(primeiro.nome);
                  setPrecoUnitarioVenda(primeiro.preco_base_unitario || "");
                }
              }}
              aria-label="Atender com estoque"
              aria-pressed={atendimentoTipo === "Estoque"}
              className={`rounded-lg px-3 py-2 text-xs font-medium disabled:opacity-35 ${atendimentoTipo === "Estoque" ? "bg-emerald-500/15 text-success" : "text-muted-foreground"}`}
            >
              <Boxes size={23} />
              <span>
                <strong>Atender com estoque</strong>
                <small>Usar produtos já fabricados</small>
              </span>
            </button>
          </div>
          {atendimentoEstoque && produtosAcabados.length === 0 && (
            <div
              role="status"
              className="mb-5 rounded-xl border border-amber-400/20 bg-amber-400/[0.05] p-4 text-xs leading-5 text-warning"
            >
              <p>
                Nenhum produto acabado com saldo disponível. Para vender por
                estoque, conclua um lote em{" "}
                <a
                  href="/producao/estoque"
                  className="font-medium underline underline-offset-2"
                >
                  Produzir para estoque
                </a>
                . Produtos cadastrados no catálogo ainda precisam ser fabricados
                e aprovados.
              </p>
              <a
                href="/estoque/produtos-acabados"
                className="mt-2 inline-block font-medium underline underline-offset-2"
              >
                Consultar estoque de produtos acabados
              </a>
            </div>
          )}
          {atendimentoEstoque && produtosAcabados.length > 0 && (
            <label className="mb-5 flex flex-col gap-2">
              <span className="text-xs font-medium text-secondary-foreground">
                Produto acabado disponível
              </span>
              <select
                required
                value={produtoVersaoEstoqueId ?? ""}
                onChange={(event) => {
                  const id = Number(event.target.value);
                  const item = produtosAcabados.find(
                    (produto) => produto.produto_versao_id === id,
                  );
                  setProdutoVersaoEstoqueId(id);
                  if (item) {
                    setNomeDaPeca(item.nome);
                    setPrecoUnitarioVenda(item.preco_base_unitario || "");
                  }
                }}
                className="h-11 rounded-lg border border-emerald-400/25 bg-background px-3 text-sm"
              >
                <option value="">Selecione...</option>
                {produtosAcabados.map((item) => (
                  <option
                    key={item.produto_versao_id}
                    value={item.produto_versao_id}
                  >
                    {item.nome} · v{item.versao} · {item.disponivel}{" "}
                    disponível(is)
                  </option>
                ))}
              </select>
              <span className="text-[10px] text-muted-foreground">
                A reserva é feita ao salvar. A fabricação já realizada não será
                consumida novamente.
              </span>
            </label>
          )}
          {atendimentoEstoque && (
            <div className="mb-5 space-y-2 rounded-xl border border-dashed border-border p-3">
              <SeletorFatiado destino="referencia" rotulo="Importar 3MF para referência" leitura={leitura} importar={importarProducao} />
              <p className="text-xs text-muted-foreground">Confira as placas sem alterar o produto, o saldo ou o custo de fabricação.</p>
              {referencias.map((modelo, i) => <ResumoFatiado key={i} modelo={modelo} />)}
            </div>
          )}
          {!atendimentoEstoque && !vendaKit && (
            <div className="ops-calculation-mode">
              <button
                type="button"
                onClick={ativarModoTradicional}
                aria-pressed={modoCalculo === MODO_CALCULO_TRADICIONAL}
                className={`rounded-lg px-3 py-2 text-xs font-medium transition ${modoCalculo === MODO_CALCULO_TRADICIONAL ? "bg-subtle text-foreground" : "text-muted-foreground hover:text-secondary-foreground"}`}
              >
                <Calculator size={16} />
                {modoCalculo === MODO_CALCULO_PLATES
                  ? "Converter para tradicional"
                  : "Cálculo tradicional"}
              </button>
              <button
                type="button"
                onClick={ativarModoPlates}
                aria-pressed={modoCalculo === MODO_CALCULO_PLATES}
                className={`rounded-lg px-3 py-2 text-xs font-medium transition ${modoCalculo === MODO_CALCULO_PLATES ? "bg-accent/15 text-accent" : "text-muted-foreground hover:text-secondary-foreground"}`}
              >
                <Layers3 size={16} /> Cálculo por plates
              </button>
            </div>
          )}
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <label className="flex flex-col gap-2 sm:col-span-2">
              <span className="text-xs font-medium text-secondary-foreground">
                {vendaKit ? "Nome do kit" : "Nome da peça / Projeto"}
              </span>
              <input
                required
                value={nomeDaPeca}
                placeholder={vendaKit ? "Ex. Kit de charms para Crocs" : undefined}
                onChange={(e) => setNomeDaPeca(e.target.value)}
                className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
              />
            </label>
            <label className="flex flex-col gap-2">
              <span className="text-xs font-medium text-secondary-foreground">
                Cliente
              </span>
              <select
                required
                value={clienteId}
                onChange={(e) => setClienteId(e.target.value)}
                className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
              >
                <option value="" disabled>
                  Selecione...
                </option>
                {clientes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-2">
              <span className="text-xs font-medium text-secondary-foreground">
                {vendaKit ? "Quantidade de kits" : "Quantidade comercial"}
              </span>
              <input
                required
                type="number"
                step="1"
                min="1"
                max="100000"
                value={quantidade}
                onChange={(e) => alterarQuantidade(Number(e.target.value))}
                className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
              />
            </label>
            <div className="rounded-xl border border-border p-4 sm:col-span-2">
              <label className="flex cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  checked={vendaKit}
                  onChange={e => {
                    setVendaKit(e.target.checked)
                    if (e.target.checked && !linhasKit[0].nome && (tempoHoras || materiais.length)) {
                      setImpressaoIndividual(false)
                    }
                  }}
                  className="size-4 shrink-0 accent-accent"
                />
                <span className="text-sm font-medium">Vender como kit</span>
              </label>
              {vendaKit ? (
                <div className="mt-4 space-y-3">
                  <p className="text-xs font-medium text-secondary-foreground">Preço de venda</p>
                  <div className="grid grid-cols-2 gap-1 rounded-lg bg-background p-1">
                    {['Preço por peça', 'Preço fechado'].map((rotulo, indice) => (
                      <button key={rotulo} type="button" aria-pressed={porPeca === (indice === 0)}
                        onClick={() => setPorPeca(indice === 0)}
                        className="rounded-md px-2 py-2 text-xs font-medium text-muted-foreground aria-pressed:bg-accent/15 aria-pressed:text-accent">
                        {rotulo}
                      </button>
                    ))}
                  </div>
                  {kitEncomenda && (
                    <div id="kit-print" className="scroll-mt-6 space-y-2">
                      <p className="text-xs font-medium text-secondary-foreground">Tempo e filamentos</p>
                      <div className="flex flex-wrap gap-1 rounded-lg bg-background p-1">
                        {[
                          { nome: 'Por peça', ativo: porModelo, acao: () => { setModoCalculo('Tradicional'); setImpressaoIndividual(true) } },
                          { nome: 'Todos juntos', ativo: juntos, acao: () => {
                            setModoCalculo('Tradicional')
                            setImpressaoIndividual(false)
                            if (!materiais.length) addMaterial()
                          } },
                          { nome: 'Cálculo por plates', ativo: modoCalculo === 'Plates', acao: ativarModoPlates },
                        ].map(opcao => (
                          <button key={opcao.nome} type="button" aria-pressed={opcao.ativo}
                            onClick={() => {
                              opcao.acao()
                              setErrorMsg('')
                              if (!opcao.ativo) setLeitura({ destino: '', progresso: '', erros: [] })
                            }}
                            className="flex-1 whitespace-nowrap rounded-md px-2 py-2 text-xs font-medium text-muted-foreground aria-pressed:bg-accent/15 aria-pressed:text-accent">
                            {opcao.nome}
                          </button>
                        ))}
                      </div>
                      <p className="text-xs leading-5 text-muted-foreground">
                        {porModelo
                          ? 'Informe o tempo e os gramas de uma unidade de cada modelo. O ERP multiplica pelas quantidades e divide os custos e ajustes comuns igualmente entre as peças.'
                          : juntos
                            ? 'Em Materiais e produção, informe uma única vez os totais do fatiador para o pedido inteiro.'
                            : 'Informe os dados de cada placa em Materiais e produção.'}
                      </p>
                        <div className="space-y-2 rounded-xl border border-dashed border-border p-3">
                            <label className="flex items-center gap-2 text-sm">
                              <input type="checkbox" checked={separarPlacas} disabled={!!leitura.progresso}
                                onChange={e => setSepararPlacas(e.target.checked)} className="size-4 accent-accent" />
                              Uma linha por placa
                            </label>
                          <SeletorFatiado destino="lote" rotulo="Importar vários 3MF" leitura={leitura} importar={importarFatiados} soModelos={!porModelo} />
                          <p className="text-xs leading-5 text-muted-foreground">
                            Selecione até 30 arquivos.{' '}
                            {!porModelo ? 'Aqui entram os nomes e imagens. Para preencher tempo e consumo, importe os arquivos fatiados em Materiais e produção.'
                              : separarPlacas ? 'Cada placa do 3MF fatiado vira um modelo com prévia, tempo e consumo próprios. A quantidade inicial é 1 por placa.'
                              : 'Cada arquivo vira um modelo com a soma do tempo e do consumo de todas as placas.'}
                          </p>
                        </div>
                    </div>
                  )}
                  <p className="text-xs leading-5 text-muted-foreground">
                    Digite os modelos ou cole uma lista, um nome por linha. {porPeca
                      ? "Os preços aparecem no PDF e no portal do cliente."
                      : "Informe o preço do kit em Valores e entrega."}
                    {porPeca && porModelo && ' O preço é calculado com o tempo e os filamentos de cada peça. Digite outro valor para fixá-lo ou apague para voltar ao automático.'}
                    {porPeca && !porModelo && ' Informe o preço de cada modelo ou use Preço fechado para calcular o kit inteiro.'}
                  </p>
                  {linhasKit.map((linha, indice) => {
                    const resultado = porModelo ? resultadoPeca(indice) : null
                    const sugestao = sugestoes[indice]
                    const preco = composicaoKit?.[indice].preco_unitario
                    const automatico = linha.preco === '' && !!sugestao
                    return (
                    <div key={linha.id} className="flex flex-wrap items-end gap-2 border-b border-border pb-3">
                      <div className="flex min-w-0 basis-full items-end gap-3 sm:flex-[1_1_13rem]">
                      {linha.miniatura ? (
                        <div className="relative shrink-0">
                          <MiniaturaKit src={linha.miniatura} nome={linha.nome || `Modelo ${indice + 1}`} />
                          <button type="button" aria-label={`Remover imagem do modelo ${indice + 1}`}
                            className="absolute -right-2 -top-2 rounded-full border border-border bg-card p-1 hover:text-destructive"
                            onClick={() => alterarLinhaKit(linha.id, { miniatura: null })}><X size={11} /></button>
                        </div>
                      ) : (
                        <label title="Extrair só a imagem de um 3MF" className="relative flex size-12 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-dashed border-border bg-subtle text-muted-foreground hover:text-accent focus-within:ring-2 focus-within:ring-accent">
                          <ImagePlus size={18} />
                          <input type="file" accept=".3mf" aria-label={`Importar apenas imagem do modelo ${indice + 1}`}
                            className="absolute inset-0 w-full cursor-pointer opacity-0"
                            onChange={e => {
                              const arquivos = Array.from(e.target.files ?? [])
                              e.target.value = ''
                              return importarFatiados(arquivos, 'imagem-' + linha.id)
                            }} />
                        </label>
                      )}
                      <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted-foreground">
                        Modelo {indice + 1}
                        <input required maxLength={80} placeholder="Ex. Estrela amarela" value={linha.nome}
                          onChange={e => alterarLinhaKit(linha.id, { nome: e.target.value })}
                          onPaste={e => {
                            const nomes = e.clipboardData.getData('text').split(/\r\n?|\n/).map(nome => nome.trim()).filter(Boolean)
                            if (nomes.length < 2) return
                            e.preventDefault()
                            if (linhasKit.length + nomes.length - 1 > 100) {
                              setErrorMsg('Informe até 100 modelos por kit.')
                              return
                            }
                            setLinhasKit([...linhasKit.slice(0, indice), { ...linha, nome: nomes[0] },
                              ...nomes.slice(1).map(novaLinhaKit), ...linhasKit.slice(indice + 1)])
                          }}
                          className="h-10 min-w-0 rounded-lg border border-border bg-background px-2 text-sm text-foreground" />
                      </label>
                      </div>
                      <label className="flex w-16 flex-col gap-1 text-xs text-muted-foreground">
                        Qtd.
                        <input required type="number" min="1" max="100000" step="1" aria-label={`Quantidade do modelo ${indice + 1}`}
                          value={linha.quantidade} onChange={e => alterarLinhaKit(linha.id, { quantidade: e.target.value === '' ? '' : Number(e.target.value) })}
                          className="h-10 rounded-lg border border-border bg-background px-2 text-sm text-foreground" />
                      </label>
                      {porPeca && <>
                        <label className="flex w-32 flex-col gap-1 text-xs text-muted-foreground">
                          <span className="flex justify-between">R$ por peça
                            {automatico && <span className="text-success">Auto</span>}
                            {porModelo && linha.preco !== '' && <span>Manual</span>}
                          </span>
                          <input required={!porModelo} type="number" min="0.01" step="0.01" inputMode="decimal"
                            placeholder={sugestao ? sugestao.toFixed(2).replace('.', ',') : '0,00'}
                            aria-label={`Preço do modelo ${indice + 1}`}
                            value={automatico && precoEmEdicao !== linha.id ? sugestao : linha.preco}
                            onFocus={() => setPrecoEmEdicao(linha.id)}
                            onBlur={() => setPrecoEmEdicao(null)}
                            onChange={e => alterarLinhaKit(linha.id, { preco: e.target.value === '' ? '' : Number(e.target.value) })}
                            className="h-10 rounded-lg border border-border bg-background px-2 text-sm text-foreground" />
                        </label>
                        {linha.preco !== '' && !!sugestao && (
                          <button type="button" aria-label={`Voltar ao preço automático do modelo ${indice + 1}`}
                            className="py-3 text-xs font-medium text-accent hover:underline"
                            onClick={() => alterarLinhaKit(linha.id, { preco: '' })}>
                            Usar automático · {fmt(sugestao)}
                          </button>
                        )}
                        <span className="ml-auto py-3 text-right text-xs tabular-nums sm:min-w-16">
                          {preco && linha.quantidade ? fmt(arredondarMoeda(preco * linha.quantidade)) : '—'}
                        </span>
                      </>}
                      <button type="button" aria-label={`Remover modelo ${indice + 1}`} disabled={linhasKit.length === 1}
                        onClick={() => setLinhasKit(atuais => atuais.filter(item => item.id !== linha.id))}
                        className="p-2.5 text-muted-foreground hover:text-destructive disabled:opacity-25"><Trash2 size={16} /></button>
                      {leitura.destino === 'imagem-' + linha.id && leitura.erros.map(erro =>
                        <p className="basis-full break-words text-xs text-destructive" role="alert" key={erro}>{erro}</p>)}
                      {porModelo && (
                        <ImpressaoPecaKit ficha={linha.ficha} numero={indice + 1} filamentos={filamentos}
                          destino={linha.id} leitura={leitura} importar={importarFatiados}
                          alterar={ficha => alterarLinhaKit(linha.id, { ficha })}
                          custo={resultado?.custo ?? null} lucro={resultado?.lucro ?? null} />
                      )}
                    </div>
                    )
                  })}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <button type="button" disabled={linhasKit.length >= 100}
                      onClick={() => setLinhasKit([...linhasKit, novaLinhaKit()])}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-subtle px-3 py-2 text-xs disabled:opacity-50">
                      <Plus size={14} /> Adicionar peça
                    </button>
                    <span className="text-xs font-medium text-accent" aria-live="polite">
                      {kit.quantidade} {kit.quantidade === 1 ? "peça" : "peças"} por kit
                      {porPeca && (precoPendente ? ' · Preço pendente' : ` · ${fmt(kit.preco ?? 0)}`)}
                    </span>
                  </div>
                </div>
              ) : (
                <p className="mt-1 pl-7 text-xs text-muted-foreground">Inclua vários modelos no pedido, com preço por peça ou pelo conjunto.</p>
              )}
            </div>
            {!atendimentoEstoque && !vendaKit &&
              modoCalculo === MODO_CALCULO_TRADICIONAL && (
                <label className="flex flex-col gap-2">
                  <span className="text-xs font-medium text-secondary-foreground">
                    Tempo de Impressão (Horas)
                  </span>
                  <input
                    required
                    type="number"
                    step="any"
                    min="0"
                    value={tempoHoras}
                    onChange={(e) => setTempoHoras(Number(e.target.value))}
                    className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
                  />
                </label>
              )}
            <label className="flex flex-col gap-2">
              <span className="text-xs font-medium text-secondary-foreground">
                Tipo de pedido
              </span>
              <select
                value={tipoPedido}
                onChange={(e) => setTipoPedido(e.target.value)}
                className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
              >
                {TIPOS_PEDIDO.map((tipo) => (
                  <option key={tipo}>{tipo}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-2">
              <span className="text-xs font-medium text-secondary-foreground">
                Impressora usada no cálculo
              </span>
              <select
                value={impressoraId}
                onChange={(e) => setImpressoraId(e.target.value)}
                className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
              >
                <option value="">Configuração geral</option>
                {impressoras
                  .filter((item) => item.status !== "Inativa")
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.nome}
                      {item.modelo ? ` — ${item.modelo}` : ""}
                    </option>
                  ))}
              </select>
            </label>
          </div>
        </section>

        {/* 2. Filamentos */}
        {!atendimentoEstoque && !porModelo && modoCalculo === MODO_CALCULO_TRADICIONAL && (
          <section
            id="quote-materials"
            className="studio-form-card rounded-2xl border border-border bg-card p-6 shadow-2xl"
          >
            <div className="mb-5 flex items-center justify-between">
              <div className="studio-form-heading">
                <span>
                  <Layers3 size={20} />
                </span>
                <div>
                  <h2>{juntos ? "Impressão conjunta" : "Materiais e cores"}</h2>
                  <p>{juntos ? `Use os totais do fatiador para as ${kit.quantidade * quantidade} peças do pedido. Se mudar as quantidades, revise os totais.` : "Selecione os filamentos e o consumo da produção."}</p>
                </div>
              </div>
            </div>
            <div className="space-y-4">
                <div className="space-y-2 rounded-xl border border-dashed border-border p-3">
                  <SeletorFatiado destino={juntos ? 'mesa' : 'tradicional'} rotulo={juntos ? 'Importar 3MF da mesa' : 'Importar 3MF'} leitura={leitura}
                    importar={importarProducao} />
                  <p className="text-xs text-muted-foreground">
                    Selecione até 30 arquivos fatiados do pedido inteiro. A soma das placas substitui o tempo e os filamentos. Você pode preencher ou ajustar os valores à mão.
                  </p>
                  {importacao && (
                    <div className="grid max-h-64 gap-3 overflow-y-auto sm:grid-cols-2">
                      {importacao.modelos.map((modelo, i) => <ResumoFatiado key={i} modelo={modelo} />)}
                    </div>
                  )}
                </div>
              {juntos && (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-secondary-foreground">Tempo total de impressão</p>
                  <TempoImpressao minutos={Math.round(Number(tempoHoras) * 60)} rotulo="do pedido"
                    alterar={minutos => setTempoHoras(minutos / 60)} />
                </div>
              )}
              {materiais.map((m, idx) => (
                <div
                  key={m.id}
                  className="flex flex-col gap-4 sm:flex-row sm:items-end"
                >
                  <label className="flex-1 flex flex-col gap-2">
                    {m.origem && <CorDoArquivo origem={m.origem} hex={m.hex} selecionado={!!m.filamentoId} />}
                    {idx === 0 && (
                      <span className="text-[11px] font-medium uppercase text-muted-foreground">
                        Filamento
                      </span>
                    )}
                    <select
                      aria-label={`Filamento ${idx + 1} do pedido`}
                      value={m.filamentoId}
                      onChange={(e) => {
                        setMateriais(materiais.map(item => item.id === m.id ? { ...item, filamentoId: e.target.value } : item))
                      }}
                      className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
                    >
                      <option value="" disabled>
                        Selecione...
                      </option>
                      {filamentos.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.material} {f.cor}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex w-full flex-col gap-2 sm:w-32">
                    {idx === 0 && (
                      <span className="text-[11px] font-medium uppercase text-muted-foreground">
                        Gramas
                      </span>
                    )}
                    <input
                      type="number"
                      aria-label={`Gramas ${idx + 1} do pedido`}
                      step="0.001"
                      min="0"
                      value={m.pesoGasto}
                      onChange={(e) => {
                        setMateriais(materiais.map(item => item.id === m.id ? { ...item, pesoGasto: e.target.value === '' ? '' : Number(e.target.value) } : item))
                      }}
                      className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => removeMaterial(m.id)}
                    className="flex h-11 w-11 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-subtle hover:text-destructive"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={addMaterial}
                className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-border py-3 text-xs font-medium text-muted-foreground hover:border-accent/50 hover:text-accent hover:bg-accent/5 transition"
              >
                <Plus size={14} /> Adicionar filamento
              </button>
            </div>
          </section>
        )}

        {!atendimentoEstoque && modoCalculo === MODO_CALCULO_PLATES && (
          <section
            id="quote-materials"
            className="studio-form-card rounded-2xl border border-border bg-card p-4 shadow-2xl sm:p-6"
          >
            <div className="mb-5">
              <div className="studio-form-heading">
                <span>
                  <Layers3 size={20} />
                </span>
                <div>
                  <h2>Composição por plates</h2>
                  <p>Organize cada plate com seus materiais e tempo.</p>
                </div>
              </div>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                Peças físicas e unidades comerciais são dados separados. Escolha
                se as execuções serão informadas manualmente ou dimensionadas
                pela quantidade.
              </p>
            </div>

            <div className="mb-5 grid grid-cols-1 gap-2 rounded-xl border border-border bg-background p-1 sm:grid-cols-2">
              <button
                type="button"
                aria-pressed={
                  dimensionamentoPlates === DIMENSIONAMENTO_PLATES_MANUAL
                }
                onClick={() => solicitarDimensionamentoManual()}
                className={`rounded-lg px-3 py-2.5 text-xs font-medium ${dimensionamentoPlates === DIMENSIONAMENTO_PLATES_MANUAL ? "bg-subtle text-foreground" : "text-muted-foreground hover:text-secondary-foreground"}`}
              >
                Composição manual
              </button>
              <button
                type="button"
                aria-pressed={
                  dimensionamentoPlates === DIMENSIONAMENTO_PLATES_AUTOMATICO
                }
                onClick={ativarDimensionamentoAutomatico}
                className={`rounded-lg px-3 py-2.5 text-xs font-medium ${dimensionamentoPlates === DIMENSIONAMENTO_PLATES_AUTOMATICO ? "bg-accent/15 text-accent" : "text-muted-foreground hover:text-secondary-foreground"}`}
              >
                Automático por quantidade
              </button>
            </div>

            <div className="mb-5 space-y-2 rounded-xl border border-dashed border-border p-3">
              <SeletorFatiado destino="plates" rotulo="Importar 3MF das plates" leitura={leitura} importar={importarProducao} />
              <p className="text-xs leading-5 text-muted-foreground">
                Selecione até 30 arquivos. Cada placa vira uma referência editável. Confira as peças físicas e
                {dimensionamentoPlates === DIMENSIONAMENTO_PLATES_MANUAL
                  ? ' as repetições. Cada placa começa com uma execução.'
                  : ' a capacidade comercial. Ela começa com a quantidade do pedido.'}
              </p>
            </div>
            {trocaManualPendente && (
              <div className="mb-5 rounded-xl border border-amber-400/30 bg-amber-400/[0.08] p-4 text-xs leading-5 text-warning">
                <strong className="block text-sm">
                  O modo manual não reaproveita as execuções calculadas
                  automaticamente.
                </strong>
                <p className="mt-1">
                  Se continuar, as referências automáticas e eventuais valores
                  reais das parciais serão preservados, mas você precisará
                  definir e confirmar conscientemente as repetições da
                  composição manual antes de salvar.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => solicitarDimensionamentoManual(true)}
                    className="rounded-lg bg-amber-300 px-3 py-2 font-semibold text-amber-950"
                  >
                    Trocar para manual e revisar
                  </button>
                  <button
                    type="button"
                    onClick={() => setTrocaManualPendente(false)}
                    className="rounded-lg border border-amber-200/20 px-3 py-2 text-warning"
                  >
                    Continuar no automático
                  </button>
                </div>
              </div>
            )}

            {dimensionamentoPlates === DIMENSIONAMENTO_PLATES_MANUAL &&
              quantidadePlatesRevisada !== quantidade && (
                <div className="mb-5 rounded-xl border border-amber-400/25 bg-amber-400/[0.08] p-4 text-xs leading-5 text-warning">
                  {quantidadePlatesRevisada == null ? (
                    <>
                      Você saiu do dimensionamento automático. As referências
                      foram preservadas, mas agora as repetições representam a
                      produção total de <strong>{quantidade}</strong> unidade(s)
                      comerciais. Revise-as antes de salvar.
                    </>
                  ) : (
                    <>
                      A quantidade comercial mudou para{" "}
                      <strong>{quantidade}</strong>. Os tempos e consumos foram
                      preservados, sem escalonamento. Revise as plates antes de
                      salvar.
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setQuantidadePlatesRevisada(quantidade)}
                    className="mt-3 block rounded-lg bg-amber-300 px-3 py-2 font-semibold text-amber-950"
                  >
                    Confirmar revisão manual para {quantidade}
                  </button>
                </div>
              )}
            {avisoDimensionamento && (
              <div className="mb-5 rounded-xl border border-blue-400/20 bg-blue-400/[0.07] p-4 text-xs leading-5 text-info">
                {avisoDimensionamento}
              </div>
            )}

            <div className="space-y-5">
              {plates.map((plate, plateIndex) => {
                const horas =
                  plate.tempoMinutos === ""
                    ? ""
                    : Math.floor(Number(plate.tempoMinutos) / 60);
                const minutos =
                  plate.tempoMinutos === ""
                    ? ""
                    : Number(plate.tempoMinutos) % 60;
                const atualizarPlate = (
                  parcial: Partial<PlateFormulario>,
                  invalidaParcial = false,
                ) =>
                  atualizarPlateFormulario(plate.id, parcial, invalidaParcial);
                const execucaoAutomatica =
                  execucoesAutomaticasFormulario[plateIndex] ?? null;
                const estadoParcialReal = estadosParciaisReais[plateIndex];
                const exibirParcialAutomatica =
                  dimensionamentoPlates === DIMENSIONAMENTO_PLATES_AUTOMATICO &&
                  Boolean(
                    execucaoAutomatica?.parcial || estadoParcialReal?.editando,
                  );
                const quantidadeParcial =
                  execucaoAutomatica?.quantidadeParcial ??
                  estadoParcialReal?.quantidadeParcial ??
                  plate.parcialQuantidadeComercial;
                const quantidadePecasParcial =
                  execucaoAutomatica?.parcial?.quantidade_pecas_estimada ??
                  (Number.isFinite(Number(plate.quantidadePecas)) &&
                  Number.isFinite(Number(plate.capacidadeComercial)) &&
                  Number(plate.capacidadeComercial) > 0 &&
                  quantidadeParcial != null
                    ? (Number(plate.quantidadePecas) * quantidadeParcial) /
                      Number(plate.capacidadeComercial)
                    : null);
                return (
                  <article
                    key={plate.id}
                    className="rounded-xl border border-border bg-background p-4"
                  >
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                      <span className="text-xs font-semibold uppercase tracking-wide text-accent">
                        Plate {plateIndex + 1}
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => duplicarPlate(plate.id)}
                          aria-label={`Duplicar plate ${plateIndex + 1}`}
                          className="flex size-9 items-center justify-center rounded-lg border border-border text-muted-foreground hover:text-foreground"
                        >
                          <Copy size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPlates((lista) =>
                              lista.filter((item) => item.id !== plate.id),
                            )
                          }
                          aria-label={`Remover plate ${plateIndex + 1}`}
                          className="flex size-9 items-center justify-center rounded-lg border border-border text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                    <div className="mb-4 flex flex-wrap items-center gap-3">
                      {plate.modelo && <ResumoFatiado modelo={plate.modelo} />}
                      <SeletorFatiado destino={'plate-' + plate.id} rotulo={`Importar 3MF da plate ${plateIndex + 1}`}
                        leitura={leitura} importar={importarProducao} />
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      <label className="flex flex-col gap-2 sm:col-span-2">
                        <span className="flex min-h-7 items-end text-[11px] font-medium uppercase text-muted-foreground">
                          Nome / referência
                        </span>
                        <input
                          value={plate.nome}
                          aria-label={`Nome da plate ${plateIndex + 1}`}
                          onChange={(e) =>
                            atualizarPlate({ nome: e.target.value }, true)
                          }
                          placeholder="Ex.: Potes"
                          className="h-11 rounded-lg border border-border bg-card px-3 text-sm outline-none focus:border-accent/60"
                        />
                      </label>
                      <label className="flex flex-col gap-2">
                        <span className="flex min-h-7 items-end text-[11px] font-medium uppercase text-muted-foreground">
                          Peças físicas na plate cheia
                        </span>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          value={plate.quantidadePecas}
                          onChange={(e) =>
                            atualizarPlate(
                              {
                                quantidadePecas:
                                  e.target.value === ""
                                    ? ""
                                    : Number(e.target.value),
                              },
                              true,
                            )
                          }
                          className="h-11 rounded-lg border border-border bg-card px-3 text-sm outline-none focus:border-accent/60"
                        />
                      </label>
                      {dimensionamentoPlates ===
                      DIMENSIONAMENTO_PLATES_AUTOMATICO ? (
                        <label className="flex flex-col gap-2">
                          <span className="flex min-h-7 items-end text-[11px] font-medium uppercase text-muted-foreground">
                            Kits comerciais atendidos
                          </span>
                          <input
                            type="number"
                            min="1"
                            step="1"
                            value={plate.capacidadeComercial}
                            onChange={(e) =>
                              atualizarPlate(
                                {
                                  capacidadeComercial:
                                    e.target.value === ""
                                      ? ""
                                      : Number(e.target.value),
                                },
                                true,
                              )
                            }
                            className="h-11 rounded-lg border border-accent/25 bg-card px-3 text-sm outline-none focus:border-accent"
                          />
                        </label>
                      ) : (
                        <label className="flex flex-col gap-2">
                          <span className="flex min-h-7 items-end text-[11px] font-medium uppercase text-muted-foreground">
                            Repetições
                          </span>
                          <input
                            type="number"
                            min="1"
                            step="1"
                            value={plate.repeticoes}
                            onChange={(e) =>
                              atualizarPlate({
                                repeticoes:
                                  e.target.value === ""
                                    ? ""
                                    : Number(e.target.value),
                              })
                            }
                            className="h-11 rounded-lg border border-border bg-card px-3 text-sm outline-none focus:border-accent/60"
                          />
                        </label>
                      )}
                      <label className="flex flex-col gap-2">
                        <span className="flex min-h-7 items-end text-[11px] font-medium uppercase text-muted-foreground">
                          Horas / plate cheia
                        </span>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={horas}
                          onChange={(e) =>
                            atualizarPlate(
                              {
                                tempoMinutos:
                                  Math.max(0, Number(e.target.value) * 60) +
                                  Number(minutos || 0),
                              },
                              true,
                            )
                          }
                          className="h-11 rounded-lg border border-border bg-card px-3 text-sm outline-none focus:border-accent/60"
                        />
                      </label>
                      <label className="flex flex-col gap-2">
                        <span className="flex min-h-7 items-end text-[11px] font-medium uppercase text-muted-foreground">
                          Minutos / plate cheia
                        </span>
                        <input
                          type="number"
                          min="0"
                          max="59"
                          step="1"
                          value={minutos}
                          onChange={(e) =>
                            atualizarPlate(
                              {
                                tempoMinutos:
                                  Number(horas || 0) * 60 +
                                  Math.max(0, Number(e.target.value)),
                              },
                              true,
                            )
                          }
                          className="h-11 rounded-lg border border-border bg-card px-3 text-sm outline-none focus:border-accent/60"
                        />
                      </label>
                    </div>

                    {execucaoAutomatica && (
                      <div className="mt-4 rounded-lg border border-accent/15 bg-accent/[0.04] p-3 text-xs text-secondary-foreground">
                        <strong className="text-foreground">
                          {execucaoAutomatica.repeticoesCheias} execução(ões)
                          cheia(s)
                        </strong>
                        {execucaoAutomatica.parcial && (
                          <>
                            {" "}
                            +{" "}
                            <strong className="text-accent">
                              1 parcial para{" "}
                              {execucaoAutomatica.quantidadeParcial} kit(s)
                            </strong>
                          </>
                        )}
                        {!execucaoAutomatica.parcial && (
                          <span> · sem execução parcial</span>
                        )}
                      </div>
                    )}

                    <div className="mt-4 space-y-3 border-t border-border pt-4">
                      {plate.filamentos.map((material, materialIndex) => (
                        <div
                          key={material.id}
                          className="grid grid-cols-[1fr_110px_40px] items-end gap-2 sm:grid-cols-[1fr_160px_40px]"
                        >
                          <label className="flex min-w-0 flex-col gap-2">
                            <span className="text-[10px] uppercase text-muted-foreground">
                              Filamento {materialIndex + 1}
                            </span>
                            {material.origem && <CorDoArquivo origem={material.origem} hex={material.hex} selecionado={!!material.filamentoId} />}
                            <select
                              aria-label={`Filamento ${materialIndex + 1} da plate ${plateIndex + 1}`}
                              value={material.filamentoId}
                              onChange={(e) =>
                                atualizarPlate(
                                  {
                                    filamentos: plate.filamentos.map((item) =>
                                      item.id === material.id
                                        ? {
                                            ...item,
                                            filamentoId: e.target.value,
                                          }
                                        : item,
                                    ),
                                  },
                                  true,
                                )
                              }
                              className="h-11 min-w-0 rounded-lg border border-border bg-card px-2 text-sm outline-none"
                            >
                              <option value="">Selecione...</option>
                              {filamentos.map((item) => (
                                <option key={item.id} value={item.id}>
                                  {item.material} — {item.cor}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="flex flex-col gap-2">
                            <span className="text-[10px] uppercase text-muted-foreground">
                              g / plate cheia
                            </span>
                            <input
                              type="number"
                              aria-label={`Gramas ${materialIndex + 1} da plate ${plateIndex + 1}`}
                              min="0.001"
                              step="0.001"
                              value={material.gramasPorExecucao}
                              onChange={(e) =>
                                atualizarPlate(
                                  {
                                    filamentos: plate.filamentos.map((item) =>
                                      item.id === material.id
                                        ? {
                                            ...item,
                                            gramasPorExecucao:
                                              e.target.value === ""
                                                ? ""
                                                : Number(e.target.value),
                                          }
                                        : item,
                                    ),
                                  },
                                  true,
                                )
                              }
                              className="h-11 rounded-lg border border-border bg-card px-2 text-sm outline-none"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              atualizarPlate({
                                filamentos: plate.filamentos.filter(
                                  (item) => item.id !== material.id,
                                ),
                              })
                            }
                            aria-label="Remover filamento da plate"
                            className="flex size-10 items-center justify-center rounded-lg border border-border text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() =>
                          atualizarPlate(
                            {
                              filamentos: [
                                ...plate.filamentos,
                                {
                                  id: gerarIdentificadorOperacao(
                                    "plate-filamento",
                                  ),
                                  filamentoId: "",
                                  gramasPorExecucao: "",
                                  gramasParcial: "",
                                },
                              ],
                            },
                            true,
                          )
                        }
                        className="flex items-center gap-2 text-xs text-accent/75 hover:text-accent"
                      >
                        <Plus size={13} /> Outro filamento nesta plate
                      </button>
                    </div>

                    {exibirParcialAutomatica && (
                      <div className="mt-4 rounded-xl border border-amber-300/20 bg-amber-300/[0.06] p-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <strong className="text-xs text-warning">
                              {estadoParcialReal?.editando
                                ? "Plate parcial com valores reais do fatiador"
                                : "Plate parcial estimada proporcionalmente"}
                            </strong>
                            <SeletorFatiado destino={'parcial-' + plate.id} rotulo={`Importar 3MF da parcial ${plateIndex + 1}`}
                              leitura={leitura} importar={importarProducao} />
                            <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                              {quantidadeParcial ?? "—"} kit(s)
                              {quantidadePecasParcial == null
                                ? ""
                                : ` · ${quantidadePecasParcial.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} peça(s) física(s) estimada(s)`}
                            </p>
                          </div>
                          {!estadoParcialReal?.editando &&
                          execucaoAutomatica?.parcial ? (
                            <button
                              type="button"
                              onClick={() =>
                                atualizarPlate({
                                  parcialQuantidadeComercial:
                                    execucaoAutomatica.quantidadeParcial,
                                  tempoParcialSegundos:
                                    execucaoAutomatica.parcial!.tempo_segundos,
                                  filamentos: plate.filamentos.map(
                                    (material, index) => ({
                                      ...material,
                                      gramasParcial:
                                        execucaoAutomatica.parcial!.filamentos[
                                          index
                                        ]?.gramas ?? "",
                                    }),
                                  ),
                                })
                              }
                              className="rounded-lg border border-amber-300/25 px-3 py-2 text-[11px] text-warning"
                            >
                              Informar valores reais
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                atualizarPlate({
                                  parcialQuantidadeComercial: null,
                                  tempoParcialSegundos: "",
                                  filamentos: plate.filamentos.map(
                                    (material) => ({
                                      ...material,
                                      gramasParcial: "",
                                    }),
                                  ),
                                })
                              }
                              className="rounded-lg border border-border px-3 py-2 text-[11px] text-secondary-foreground"
                            >
                              Voltar à estimativa
                            </button>
                          )}
                        </div>
                        {!estadoParcialReal?.editando &&
                        execucaoAutomatica?.parcial ? (
                          <p className="mt-3 text-xs text-amber-50/70">
                            Tempo estimado:{" "}
                            {(
                              execucaoAutomatica.parcial.tempo_segundos / 3600
                            ).toLocaleString("pt-BR", {
                              maximumFractionDigits: 2,
                            })}{" "}
                            h. Os consumos abaixo são proporcionais à capacidade
                            usada.
                          </p>
                        ) : (
                          <div className="mt-3 grid gap-3 sm:grid-cols-2">
                            <label className="flex flex-col gap-2">
                              <span className="text-[10px] uppercase text-muted-foreground">
                                Tempo real da parcial (min)
                              </span>
                              <input
                                type="number"
                                min="0.01"
                                step="any"
                                value={
                                  plate.tempoParcialSegundos === ""
                                    ? ""
                                    : Number(plate.tempoParcialSegundos) / 60
                                }
                                onChange={(e) =>
                                  atualizarPlate({
                                    tempoParcialSegundos:
                                      e.target.value === ""
                                        ? ""
                                        : Math.round(
                                            Number(e.target.value) * 60,
                                          ),
                                  })
                                }
                                className="h-10 rounded-lg border border-border bg-card px-3 text-sm"
                              />
                            </label>
                            {plate.filamentos.map((material) => (
                              <label
                                key={material.id}
                                className="flex flex-col gap-2"
                              >
                                <span className="text-[10px] uppercase text-muted-foreground">
                                  Gramas reais da parcial
                                </span>
                                <input
                                  type="number"
                                  min="0.001"
                                  step="any"
                                  value={material.gramasParcial}
                                  onChange={(e) =>
                                    atualizarPlate({
                                      filamentos: plate.filamentos.map(
                                        (item) =>
                                          item.id === material.id
                                            ? {
                                                ...item,
                                                gramasParcial:
                                                  e.target.value === ""
                                                    ? ""
                                                    : Number(e.target.value),
                                              }
                                            : item,
                                      ),
                                    })
                                  }
                                  className="h-10 rounded-lg border border-border bg-card px-3 text-sm"
                                />
                              </label>
                            ))}
                            {estadoParcialReal && !estadoParcialReal.valida && (
                              <div className="sm:col-span-2 rounded-lg border border-red-400/20 bg-red-400/[0.07] p-3 text-xs text-destructive">
                                <ul className="list-disc space-y-1 pl-4">
                                  {estadoParcialReal.erros.map((erro) => (
                                    <li key={erro}>{erro}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setPlates((lista) => [...lista, criarPlateBase()])}
              className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-accent/35 py-3 text-xs font-medium text-accent/80 hover:bg-accent/5"
            >
              <Plus size={14} /> Adicionar plate
            </button>
          </section>
        )}

        {/* 3. Insumos */}
        <section className="rounded-2xl border border-border bg-card p-6 shadow-2xl">
          <div className="mb-5 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">
              Insumos Extras
            </h2>
          </div>
          <div className="space-y-4">
            {insumos.map((ins, idx) => (
              <div
                key={ins.id}
                className="flex flex-col gap-4 sm:flex-row sm:items-end"
              >
                <label className="flex-1 flex flex-col gap-2">
                  {idx === 0 && (
                    <span className="text-[11px] font-medium uppercase text-muted-foreground">
                      Insumo
                    </span>
                  )}
                  <select
                    value={ins.insumoId}
                    onChange={(e) => {
                      const newI = [...insumos];
                      newI[idx].insumoId = e.target.value;
                      setInsumos(newI);
                    }}
                    className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
                  >
                    <option value="" disabled>
                      Selecione...
                    </option>
                    {insumosList.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.nome}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex w-full flex-col gap-2 sm:w-32">
                  {idx === 0 && (
                    <span className="text-[11px] font-medium uppercase text-muted-foreground">
                      Quantidade
                    </span>
                  )}
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={ins.quantidade}
                    onChange={(e) => {
                      const valor =
                        e.target.value === "" ? "" : Number(e.target.value);
                      const newI = [...insumos];
                      newI[idx] = {
                        ...newI[idx],
                        quantidade: valor,
                        quantidadeReferencia: valor,
                        quantidadeComercialReferencia: quantidade,
                      };
                      setInsumos(newI);
                    }}
                    className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => removeInsumo(ins.id)}
                  className="flex h-11 w-11 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-subtle hover:text-destructive"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={addInsumo}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-border py-3 text-xs font-medium text-muted-foreground hover:border-accent/50 hover:text-accent hover:bg-accent/5 transition"
            >
              <Plus size={14} /> Adicionar insumo (suporte, lixa, etc)
            </button>
          </div>
        </section>

        {/* 4. Logística e Faturamento */}
        <section
          id="quote-logistics"
          className="studio-form-card rounded-2xl border border-border bg-card p-6 shadow-2xl"
        >
          <div className="studio-form-heading">
            <span>
              <Truck size={20} />
            </span>
            <div>
              <h2>Valores e entrega</h2>
              <p>Condições comerciais, sinal e custos adicionais.</p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <label className="flex flex-col gap-2">
              <span className="text-xs font-medium text-secondary-foreground">
                Data de Entrega
              </span>
              <input
                type="date"
                value={dataEntrega}
                onChange={(e) => setDataEntrega(e.target.value)}
                className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
              />
            </label>
            <label className="flex flex-col gap-2">
              <span className="text-xs font-medium text-secondary-foreground">
                Validade do Orçamento
              </span>
              <input
                type="date"
                value={validadeOrcamento}
                onChange={(e) => setValidadeOrcamento(e.target.value)}
                className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
              />
            </label>
            <label className="flex flex-col gap-2">
              <span className="text-xs font-medium text-secondary-foreground">
                Vencimento do Pagamento
              </span>
              <input
                type="date"
                value={vencimentoEm}
                onChange={(e) => setVencimentoEm(e.target.value)}
                className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
              />
            </label>
            <label className="flex flex-col gap-2">
              <span className="text-xs font-medium text-secondary-foreground">
                Forma / Condição
              </span>
              <select
                value={condicaoPagamento}
                onChange={(e) => setCondicaoPagamento(e.target.value)}
                className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
              >
                {[
                  "Pix",
                  "Dinheiro",
                  "Cartão de Crédito",
                  "Cartão de Débito",
                  "Transferência",
                  "Outro",
                ].map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-2">
              <span className="text-xs font-medium text-secondary-foreground">
                Parcelas
              </span>
              <input
                type="number"
                min="1"
                max="120"
                step="1"
                value={parcelas}
                onChange={(e) => setParcelas(Number(e.target.value))}
                className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
              />
            </label>
            <label className="flex flex-col gap-2">
              <span className="text-xs font-medium text-accent">
                Sinal para iniciar a produção (%)
              </span>
              <div className="relative">
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  value={sinalPercentual}
                  onChange={(e) => setSinalPercentual(Number(e.target.value))}
                  className="h-11 w-full rounded-lg border border-accent/30 bg-accent/[0.05] px-3 pr-8 text-sm text-foreground focus:border-accent outline-none"
                />
                <span className="absolute right-3 top-3 text-sm text-muted-foreground">
                  %
                </span>
              </div>
              <span className="text-[10px] text-muted-foreground">
                Use 0% quando o pedido não exigir sinal.
              </span>
            </label>
            <label className="flex flex-col gap-2">
              <span className="text-xs font-medium text-accent">
                {precoPorPeca ? "Total das peças por kit (R$)" : vendaKit ? "Preço fechado por kit (R$)" : "Preço de venda por unidade (R$)"}
              </span>
              <input
                type="number"
                min="0.01"
                step="0.01"
                placeholder={precoPendente ? 'Aguardando dados das peças' : `Automático: ${fmt(precoAutomatico)}`}
                readOnly={precoPorPeca}
                value={precoPendente ? '' : precoPorPeca ? kit.preco ?? 0 : precoUnitarioVenda}
                onChange={(e) =>
                  setPrecoUnitarioVenda(
                    e.target.value === "" ? "" : Number(e.target.value),
                  )
                }
                className="h-11 rounded-lg border border-accent/30 bg-accent/[0.05] px-3 text-sm text-foreground focus:border-accent outline-none"
              />
              <span className="text-[10px] text-muted-foreground">
                {precoPorPeca ? "Soma dos preços e quantidades dos modelos. Edite cada preço na lista de peças." : vendaKit
                  ? "Informe o preço do conjunto completo. Em branco, o ERP calcula o preço por kit."
                  : "Editável. Vazio usa o maior valor entre a sugestão e o histórico deste cliente."}
              </span>
            </label>
            <label className="flex flex-col gap-2">
              <span className="text-xs font-medium text-accent">
                Desconto (R$)
              </span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={desconto}
                onChange={(e) => setDesconto(Number(e.target.value))}
                className="h-11 rounded-lg border border-accent/30 bg-accent/[0.05] px-3 text-sm text-foreground focus:border-accent outline-none"
              />
            </label>
            <label className="flex flex-col gap-2">
              <span className="text-xs font-medium text-secondary-foreground">
                Frete Cobrado do Cliente (R$)
              </span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={freteCobrado}
                onChange={(e) => setFreteCobrado(Number(e.target.value))}
                className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
              />
            </label>
            <label className="flex flex-col gap-2">
              <span className="text-xs font-medium text-secondary-foreground">
                Frete Pago (Custo real) (R$)
              </span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={fretePago}
                onChange={(e) => setFretePago(Number(e.target.value))}
                className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
              />
            </label>
            <label className="flex flex-col gap-2 sm:col-span-2">
              <span className="text-xs font-medium text-secondary-foreground">
                Custo com Embalagem (R$)
              </span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={custoEmbalagem}
                onChange={(e) => setCustoEmbalagem(Number(e.target.value))}
                className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
              />
            </label>
            <label className="flex flex-col gap-2">
              <span className="text-xs font-medium text-secondary-foreground">
                Materiais avulsos por unidade (R$)
              </span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={materiaisAvulsosPorUnidade}
                onChange={(e) =>
                  setMateriaisAvulsosPorUnidade(
                    e.target.value === "" ? "" : Number(e.target.value),
                  )
                }
                className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
              />
            </label>
            <label className="flex flex-col gap-2">
              <span className="text-xs font-medium text-secondary-foreground">
                Horas de trabalho ativo
              </span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={horasTrabalhoAtivo}
                onChange={(e) =>
                  setHorasTrabalhoAtivo(
                    e.target.value === "" ? "" : Number(e.target.value),
                  )
                }
                className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
              />
              <span className="text-[10px] text-muted-foreground">
                Somente modelagem, preparo e acabamento; não conte a impressora
                sozinha.
              </span>
            </label>
            <label className="flex flex-col gap-2">
              <span className="text-xs font-medium text-secondary-foreground">
                Setup / projeto total (R$)
              </span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={setupProjeto}
                onChange={(e) =>
                  setSetupProjeto(
                    e.target.value === "" ? "" : Number(e.target.value),
                  )
                }
                className="h-11 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-accent/60 outline-none"
              />
            </label>
            <label className="flex flex-col gap-2">
              <span className="text-xs font-medium text-secondary-foreground">
                Margem para perdas
              </span>
              <div className="relative">
                <input
                  type="number"
                  step="1"
                  min="0"
                  max="100"
                  value={arredondarMoeda(margemPerdas * 100)}
                  onChange={(e) =>
                    setMargemPerdas(Number(e.target.value) / 100)
                  }
                  className="h-11 w-full rounded-lg border border-border bg-background px-3 pr-8 text-sm text-foreground focus:border-accent/60 outline-none"
                />
                <span className="absolute right-3 top-3 text-sm text-muted-foreground">
                  %
                </span>
              </div>
            </label>
          </div>
        </section>
      </form>

      {/* Painel Lateral - Resumo */}
      <aside className="studio-quote-summary rounded-2xl border border-border bg-card p-6">
        <div className="studio-summary-heading">
          <span className="ops-icon-tile">
            <ReceiptText size={22} />
          </span>
          <div>
            <h2>Resumo financeiro</h2>
            <p>
              {nomeDaPeca || "Pedido sem nome"} · {quantidade} {vendaKit ? (quantidade === 1 ? "kit" : "kits") : "un."}
              {vendaKit && ` · ${kit.quantidade * quantidade} ${kit.quantidade * quantidade === 1 ? "peça" : "peças"}`}
            </p>
          </div>
        </div>
        <div className="studio-quote-total">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Total para o cliente
          </span>
          <div className="mt-1 text-3xl font-bold tracking-tight text-accent">
            {precoPendente ? 'Pendente' : fmt(valorFinal)}
          </div>
          {precoPendente ? (
            <p className="mt-2 text-xs text-muted-foreground">Complete os dados de cada peça para calcular o total e o lucro.</p>
          ) : (
            <p className={`mt-2 text-xs ${lucroEstimado >= 0 ? "text-success" : "text-destructive"}`}>
              Lucro estimado: {fmt(lucroEstimado)}
            </p>
          )}
        </div>

        {(porModelo || juntos) && (
          <div className="mb-5 space-y-2 rounded-xl bg-subtle p-4 text-xs">
            <p className="font-medium">{porModelo ? "Impressão por peça" : "Impressão conjunta"}</p>
            {porModelo && !producaoKit ? (
              <p className="text-muted-foreground">Complete o tempo e os filamentos de cada modelo para calcular o total.</p>
            ) : (
              <>
                <p className="flex justify-between"><span>Tempo total</span><strong>{formatarDuracao(th * 3600)}</strong></p>
                <p className="flex justify-between"><span>Filamento total</span>
                  <strong>{materiaisCalculados.reduce((soma, m) => soma + m.peso_gasto_gramas, 0).toLocaleString('pt-BR')} g</strong>
                </p>
                {materiaisCalculados.map((m, i) => {
                  const f = filamentos.find(item => item.id === m.filamento_id)
                  return f && <p key={i} className="flex justify-between gap-2 text-muted-foreground">
                    <span>{f.material} {f.cor}</span><span>{m.peso_gasto_gramas.toLocaleString('pt-BR')} g</span>
                  </p>
                })}
              </>
            )}
          </div>
        )}
        {modoCalculo === MODO_CALCULO_PLATES && (
          <div className="mb-5 rounded-xl border border-accent/20 bg-accent/[0.05] p-4 text-xs">
            <div className="grid grid-cols-2 gap-3 text-secondary-foreground">
              <div>
                <span className="block text-[10px] uppercase text-muted-foreground">
                  Quantidade comercial
                </span>
                <strong className="text-base text-foreground">
                  {quantidade}
                </strong>
              </div>
              <div>
                <span className="block text-[10px] uppercase text-muted-foreground">
                  Execuções físicas
                </span>
                <strong className="text-base text-foreground">
                  {agregacaoPlates?.totalExecucoes ?? 0}
                </strong>
              </div>
              <div className="col-span-2">
                <span className="block text-[10px] uppercase text-muted-foreground">
                  Tempo total
                </span>
                <strong className="text-foreground">
                  {formatarDuracao(
                    agregacaoAutomatica?.tempoTotalSegundos ??
                      Number(agregacaoPlates?.tempoTotalMinutos ?? 0) * 60,
                  )}
                </strong>
              </div>
            </div>
            {execucoesAutomaticas.length > 0 && (
              <div className="mt-3 space-y-2 border-t border-border pt-3 text-secondary-foreground">
                {execucoesAutomaticas.map((execucao) => (
                  <div key={execucao.ordem}>
                    <strong className="text-secondary-foreground">
                      {execucao.nome}:
                    </strong>{" "}
                    {execucao.repeticoesCheias} cheia(s)
                    {execucao.parcial && (
                      <span>
                        {" "}
                        + 1 parcial ·{" "}
                        <span
                          className={
                            execucao.parcial.estimada
                              ? "text-warning"
                              : "text-success"
                          }
                        >
                          {execucao.parcial.estimada
                            ? "Plate parcial estimada proporcionalmente"
                            : "Parcial com valores reais"}
                        </span>
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
            <div className="mt-3 border-t border-border pt-3">
              <span className="text-[10px] uppercase text-muted-foreground">
                Consumo total por filamento
              </span>
              <div className="mt-2 space-y-1 text-secondary-foreground">
                {(agregacaoPlates?.materiais ?? []).map((material) => {
                  const filamento = filamentos.find(
                    (item) => item.id === material.filamento_id,
                  );
                  return (
                    <div
                      key={material.filamento_id}
                      className="flex justify-between gap-3"
                    >
                      <span>
                        {filamento
                          ? `${filamento.material} — ${filamento.cor}`
                          : `Filamento #${material.filamento_id}`}
                      </span>
                      <strong>
                        {material.peso_gasto_gramas.toLocaleString("pt-BR", {
                          maximumFractionDigits: 3,
                        })}{" "}
                        g
                      </strong>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        <div className="space-y-3 text-sm" hidden={precoPendente}>
          <div className="flex justify-between text-secondary-foreground">
            <span>Filamentos</span>
            <span className="font-mono text-secondary-foreground">
              {fmt(custoFilamento)}
            </span>
          </div>
          <div className="flex justify-between text-secondary-foreground">
            <span>
              Reserva para perdas ({arredondarMoeda(margemPerdas * 100)}%)
            </span>
            <span className="font-mono text-secondary-foreground">
              {fmt(calculo.reservaPerdas)}
            </span>
          </div>
          <div className="flex justify-between text-secondary-foreground">
            <span>Insumos extras</span>
            <span className="font-mono text-secondary-foreground">
              {fmt(custoInsumos)}
            </span>
          </div>
          <div className="flex justify-between text-secondary-foreground">
            <span className="flex items-center gap-1">
              <Zap size={13} className="text-warning" /> Energia (
              {(potenciaAplicada / 1000).toFixed(2)}kW)
            </span>
            <span className="font-mono text-secondary-foreground">
              {fmt(calculo.energia)}
            </span>
          </div>
          <div className="flex justify-between text-secondary-foreground">
            <span>Reserva Máquina</span>
            <span className="font-mono text-secondary-foreground">
              {fmt(reservaMaquina)}
            </span>
          </div>
          {calculo.materiaisAvulsos > 0 && (
            <div className="flex justify-between text-secondary-foreground">
              <span>Materiais avulsos</span>
              <span className="font-mono text-secondary-foreground">
                {fmt(calculo.materiaisAvulsos)}
              </span>
            </div>
          )}
          {calculo.maoObraAtiva > 0 && (
            <div className="flex justify-between text-secondary-foreground">
              <span>Mão de obra ativa</span>
              <span className="font-mono text-secondary-foreground">
                {fmt(calculo.maoObraAtiva)}
              </span>
            </div>
          )}
          {calculo.setupProjeto > 0 && (
            <div className="flex justify-between text-secondary-foreground">
              <span>Setup / projeto</span>
              <span className="font-mono text-secondary-foreground">
                {fmt(calculo.setupProjeto)}
              </span>
            </div>
          )}
          {Number(custoEmbalagem) > 0 && (
            <div className="flex justify-between text-secondary-foreground">
              <span>Embalagem</span>
              <span className="font-mono text-secondary-foreground">
                {fmt(Number(custoEmbalagem))}
              </span>
            </div>
          )}
          {calculo.fretePago > 0 && (
            <div className="flex justify-between text-secondary-foreground">
              <span>Frete pago</span>
              <span className="font-mono text-secondary-foreground">
                {fmt(calculo.fretePago)}
              </span>
            </div>
          )}

          <div className="my-3 h-px w-full bg-subtle" />

          <div className="flex justify-between font-medium text-secondary-foreground">
            <span>Custo completo</span>
            <span className="font-mono">{fmt(calculo.custoCompleto)}</span>
          </div>

          <div className="flex justify-between text-secondary-foreground">
            <span>Preço mínimo sem prejuízo</span>
            <span className="font-mono text-secondary-foreground">
              {fmt(calculo.precoMinimo)}
            </span>
          </div>
          <div className="flex justify-between text-secondary-foreground">
            <span>Sugestão ({calculo.fatorAplicado.toFixed(2)}×)</span>
            <span className="font-mono text-secondary-foreground">
              {fmt(calculo.totalArredondado)}
            </span>
          </div>
          <div className="flex justify-between text-secondary-foreground">
            <span>Sugestão por {vendaKit ? "kit" : "unidade"}</span>
            <span className="font-mono text-secondary-foreground">
              {fmt(calculo.precoUnitarioArredondado)}
            </span>
          </div>

          {referenciaPreco && (
            <div className="rounded-lg border border-blue-400/15 bg-blue-400/[0.06] p-3 text-xs text-info">
              Último preço para este cliente:{" "}
              <strong>{fmt(referenciaPreco.preco_unitario)}/un.</strong> em{" "}
              {new Date(referenciaPreco.data_pedido).toLocaleDateString(
                "pt-BR",
              )}
              .
              {precoHistorico &&
                precoHistorico > calculo.precoUnitarioArredondado &&
                " Esse valor foi mantido como piso automático."}
            </div>
          )}

          <div className="flex justify-between font-medium text-accent">
            <span>
              Preço aplicado ({quantidade} × {fmt(precoAplicado)})
            </span>
            <span className="font-mono">{fmt(baseComercial)}</span>
          </div>

          {!precoPorPeca && precoAplicado !== calculo.precoUnitarioArredondado && (
            <button
              type="button"
              onClick={() =>
                setPrecoUnitarioVenda(calculo.precoUnitarioArredondado)
              }
              className="text-left text-[11px] text-accent/70 underline underline-offset-2"
            >
              Usar preço sugerido de {fmt(calculo.precoUnitarioArredondado)} por
              unidade
            </button>
          )}
          {!precoPorPeca && precoUnitario !== null && (
            <button
              type="button"
              onClick={() => setPrecoUnitarioVenda("")}
              className="ml-3 text-left text-[11px] text-muted-foreground underline underline-offset-2"
            >
              Restaurar preço automático
            </button>
          )}

          {(desc > 0 || freteC > 0) && (
            <div className="pt-2 space-y-2">
              {desc > 0 && (
                <div className="flex justify-between text-destructive">
                  <span className="text-xs">Desconto</span>
                  <span className="font-mono">- {fmt(desc)}</span>
                </div>
              )}
              {freteC > 0 && (
                <div className="flex justify-between text-info">
                  <span className="text-xs">Frete Cobrado</span>
                  <span className="font-mono">+ {fmt(freteC)}</span>
                </div>
              )}
            </div>
          )}
          {taxasEstimadas > 0 && (
            <div className="flex justify-between text-secondary-foreground">
              <span>Taxas estimadas</span>
              <span className="font-mono text-secondary-foreground">
                {fmt(taxasEstimadas)}
              </span>
            </div>
          )}

          {valorFinal < calculo.precoMinimo && (
            <div className="rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-xs leading-5 text-destructive">
              Atenção: o valor final está abaixo do preço mínimo sem prejuízo
              calculado pela planilha.
            </div>
          )}
          {precoHistorico && precoAplicado < precoHistorico && (
            <div className="rounded-lg border border-amber-400/20 bg-amber-400/10 p-3 text-xs leading-5 text-warning">
              O preço manual está abaixo dos {fmt(precoHistorico)} por unidade
              cobrados anteriormente deste cliente.
            </div>
          )}

          {sinalPercentual > 0 && (
            <div className="rounded-xl border border-accent/20 bg-accent/[0.05] p-4 text-sm">
              <div className="flex justify-between text-secondary-foreground">
                <span>Sinal de {sinalPercentual.toLocaleString("pt-BR")}%</span>
                <b className="font-mono text-accent">{fmt(valorSinal)}</b>
              </div>
              <div className="mt-2 flex justify-between text-muted-foreground">
                <span>Restante na entrega</span>
                <span className="font-mono">{fmt(saldoAposSinal)}</span>
              </div>
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="mt-4 rounded-lg bg-red-500/10 p-3 text-xs text-destructive">
            {errorMsg}
          </div>
        )}

        <button
          onClick={handleSubmit}
          disabled={isPending || Boolean(leitura.progresso)}
          className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-accent py-3.5 text-sm font-bold text-accent-foreground transition hover:bg-accent-hover disabled:opacity-50"
        >
          {leitura.progresso ? "Importando…" : isPending
            ? "Salvando..."
            : pedidoEdicaoId
              ? "Salvar alterações"
              : "Salvar orçamento"}
          <ChevronRight size={16} />
        </button>
      </aside>
    </div>
  );
}
