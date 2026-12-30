import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import JSZip from 'jszip'
import sharp from 'sharp'
import * as fatiados from '../lib/arquivos-fatiados.mjs'
import * as formulario from '../lib/orcamento-formulario.mjs'
import * as orcamento from '../lib/orcamento.mjs'
import * as plates from '../lib/orcamento-plates.mjs'
import * as sinal from '../lib/sinal.mjs'

const require = createRequire(import.meta.url)
function compilar(componente) {
  return ts.transpileModule(readFileSync(new URL(`../app/components/${componente}.tsx`, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
}
const codigo = compilar('OrcamentoPage')
const codigoKit = compilar('ImpressaoPecaKit')
const codigoMiniatura = compilar('MiniaturaKit')

function texto(no) {
  if (no == null || typeof no === 'boolean') return ''
  if (Array.isArray(no)) return no.map(texto).join('')
  if (typeof no.type === 'function') return texto(no.type(no.props))
  return typeof no === 'object' ? texto(no.props?.children) : String(no)
}
function encontrar(no, predicado) {
  if (!no || typeof no !== 'object') return null
  if (Array.isArray(no)) return no.map(item => encontrar(item, predicado)).find(Boolean) ?? null
  if (typeof no.type === 'function') return encontrar(no.type(no.props), predicado)
  return predicado(no) ? no : encontrar(no.props?.children, predicado)
}

function montar(pedidoInicial = null, produtosAcabados = []) {
  let cursor = 0
  const estados = []
  const confirmacoes = []
  const gravacoes = []
  let confirmar = true
  const mocks = {
    react: {
      useRef: current => ({ current }),
      useState(inicial) {
        const indice = cursor++
        if (!(indice in estados)) estados[indice] = typeof inicial === 'function' ? inicial() : inicial
        return [estados[indice], valor => { estados[indice] = typeof valor === 'function' ? valor(estados[indice]) : valor }]
      },
      useMemo: executar => executar(), useTransition: () => [false, executar => executar()],
    },
    'next/navigation': { useRouter: () => ({ refresh() {}, push() {} }) },
    'next/image': { default: 'img' },
    '@/app/actions/pedidos': { criarPedido: async dados => { gravacoes.push(dados); return { success: true } }, atualizarOrcamento: async () => { throw new Error('Não deveria editar neste teste') } },
    '@/lib/orcamento-formulario.mjs': formulario,
    '@/lib/arquivos-fatiados.mjs': fatiados,
    '@/lib/orcamento.mjs': orcamento,
    '@/lib/orcamento-plates.mjs': plates,
    '@/lib/sinal.mjs': sinal,
    '@/lib/identificador-operacao': { gerarIdentificadorOperacao: prefixo => `${prefixo}-${Math.random()}` },
  }
  const contexto = vm.createContext({ exports: {}, Error, setTimeout() {}, require: nome => mocks[nome] ?? require(nome), window: {
    confirm: mensagem => { confirmacoes.push(mensagem); return confirmar },
  } })
  mocks['./ImpressaoPecaKit'] = {}
  mocks['./MiniaturaKit'] = {}
  vm.runInNewContext(codigoMiniatura, { exports: mocks['./MiniaturaKit'], require: contexto.require })
  vm.runInNewContext(codigoKit, { exports: mocks['./ImpressaoPecaKit'], require: contexto.require })
  new vm.Script(codigo).runInContext(contexto)
  const props = {
    clientes: [{ id: 1, nome: 'Cliente' }], filamentos: [
      { id: 1, material: 'PLA', cor: 'Branco', preco_rolo: 100, peso_rolo_gramas: 1000 },
      { id: 2, material: 'PLA', cor: 'Preto', preco_rolo: 200, peso_rolo_gramas: 1000 },
    ],
    insumosList: [], impressoras: [], custoHoraMaquina: 2, tarifaEnergia: 1, potenciaW: 100,
    margemPerdasPadrao: 0.1, taxaVenda: 0, valorHoraTrabalho: 25, fatorB2CPersonalizado: 2,
    fatorB2BPiloto: 1.8, fatorB2BRecorrente: 1.5, pedidoMinimoB2B: 80, referenciasPrecos: [],
    clienteInicialId: 1, pedidoInicial, produtosAcabados,
  }
  let arvore
  function render() { cursor = 0; arvore = contexto.exports.OrcamentoPage(props); return arvore }
  render()
  return {
    render, confirmacoes, gravacoes,
    confirmar(valor) { confirmar = valor },
    botao(nome) { const no = encontrar(arvore, item => item.type === 'button' && (item.props['aria-label'] ?? texto(item).trim()) === nome); assert.ok(no, nome); return no },
    async clicar(nome) { await this.botao(nome).props.onClick(); render() },
    texto: () => texto(arvore),
    async enviar() { const form = encontrar(arvore, item => item.type === 'form'); await form.props.onSubmit({ preventDefault() {} }); render() },
    campo(nome) { const campo = encontrar(arvore, item => ['input', 'select'].includes(item.type) && item.props['aria-label'] === nome); assert.ok(campo, nome); return campo },
    preencher(nome, value) { this.campo(nome).props.onChange({ target: { value: String(value) } }); render() },
    async importar(nome, files) { await this.campo(nome).props.onChange({ target: { files } }); render() },
    campoRotulado(nome) { const label = encontrar(arvore, item => item.type === 'label' && texto(item).startsWith(nome)); assert.ok(label, nome); return encontrar(label, item => item.type === 'input' || item.type === 'select') },
  }
}

function pedido(platesIniciais) {
  return { origem_id: 1, valor_total_original: 40, preco_unitario_original: 40, nome_da_peca: 'Projeto teste', cliente_id: 1, quantidade: 1, tempo_impressao_horas: 2,
    modo_calculo: 'Plates', plates_dimensionamento: 'Manual', materiais: [{ filamento_id: 1, peso_gasto_gramas: 20 }],
    insumos: [], plates: platesIniciais }
}

test('oito charms formam um único kit, sem multiplicar o preço ou os materiais', async () => {
  const ui = montar({ ...pedido([]), modo_calculo: 'Tradicional' })
  ui.campoRotulado('Vender como kit').props.onChange({ target: { checked: true } })
  ui.render()
  await ui.enviar()
  assert.match(ui.texto(), /Informe o nome da peça 1/)
  assert.equal(ui.gravacoes.length, 0)
  const modelos = ['Flor', 'Estrela', 'Gato', 'Sol', 'Lua', 'Coração', 'Nuvem', 'Laço']
  ui.campoRotulado('Modelo 1').props.onPaste({ preventDefault() {}, clipboardData: { getData: () => modelos.join(' \r\n') } })
  ui.render()
  for (let i = 1; i <= 8; i++) {
    ui.campo('Preço do modelo ' + i).props.onChange({ target: { value: String(i) } })
    ui.render()
  }
  assert.equal(ui.campoRotulado('Total das peças por kit').props.value, 36)
  await ui.clicar('Adicionar peça')
  ui.campo('Quantidade do modelo 9').props.onChange({ target: { value: '2' } })
  ui.campo('Preço do modelo 9').props.onChange({ target: { value: '2.35' } })
  ui.render()
  assert.equal(ui.campoRotulado('Total das peças por kit').props.value, 40.70)
  await ui.clicar('Remover modelo 9')
  assert.match(ui.texto(), /8 peças por kit/)
  assert.equal(ui.campoRotulado('Quantidade de kits').props.value, 1)
  await ui.clicar('Preço fechado')
  assert.equal(ui.campoRotulado('Preço fechado por kit').props.value, 40)
  await ui.clicar('Preço por peça')
  await ui.clicar('Cálculo por plates')
  assert.equal(ui.campoRotulado('Peças físicas na plate cheia').props.value, 8)
  await ui.enviar()
  assert.equal(ui.gravacoes.length, 1)
  const salvo = ui.gravacoes[0]
  assert.deepEqual(Array.from(salvo.composicao_kit, item => item.nome), modelos)
  assert.equal(salvo.quantidade, 1)
  assert.equal(salvo.preco_unitario, 36)
  assert.equal(salvo.tempo_impressao_horas, 2)
  assert.equal(salvo.materials[0].peso_gasto_gramas, 20)
  const copia = montar({ ...pedido(salvo.plates), composicao_kit: salvo.composicao_kit })
  assert.equal(copia.campoRotulado('Modelo 8').props.value, 'Laço')
  assert.equal(copia.campo('Preço do modelo 8').props.value, 8)
  assert.equal(copia.campoRotulado('Total das peças por kit').props.value, 36)
})

test('kit novo sugere preços por consumo, preserva alterações e permite voltar ao automático', async () => {
  const ui = montar()
  ui.campoRotulado('Vender como kit').props.onChange({ target: { checked: true } })
  ui.render()
  ui.campoRotulado('Nome do kit').props.onChange({ target: { value: 'Charms' } })
  ui.render()
  ui.campoRotulado('Modelo 1').props.onPaste({ preventDefault() {}, clipboardData: { getData: () => 'Sol\nLua' } })
  ui.render()
  ui.preencher('Quantidade do modelo 1', 2)
  ui.preencher('Minutos do modelo 1', 10)
  ui.preencher('Filamento 1 do modelo 1', 1)
  ui.preencher('Gramas 1 do modelo 1', 2)
  assert.equal(ui.campo('Preço do modelo 1').props.value, 1.14)
  assert.equal(ui.campo('Preço do modelo 2').props.value, '')
  assert.match(ui.texto(), /Preço pendente/)
  await ui.enviar()
  assert.match(ui.texto(), /uma unidade de “Lua”/)
  assert.equal(ui.gravacoes.length, 0)
  ui.preencher('Minutos do modelo 2', 20)
  ui.preencher('Filamento 1 do modelo 2', 2)
  ui.preencher('Gramas 1 do modelo 2', 3)
  assert.equal(ui.campo('Preço do modelo 2').props.value, 2.72)
  assert.equal(ui.campoRotulado('Total das peças por kit').props.value, 5)
  assert.match(ui.texto(), /Custo por peça R\$ 1,36 · Lucro estimado R\$ 1,36/)
  ui.preencher('Preço do modelo 1', 4)
  ui.preencher('Minutos do modelo 1', 30)
  ui.preencher('Gramas 1 do modelo 2', 4)
  assert.equal(ui.campo('Preço do modelo 1').props.value, 4)
  assert.equal(ui.campo('Preço do modelo 2').props.value, 3.16)
  assert.equal(ui.campoRotulado('Total das peças por kit').props.value, 11.16)
  await ui.clicar('Voltar ao preço automático do modelo 1')
  assert.equal(ui.campo('Preço do modelo 1').props.value, 2.54)
  ui.campoRotulado('Custo com Embalagem').props.onChange({ target: { value: '3' } })
  ui.render()
  assert.equal(ui.campo('Preço do modelo 1').props.value, 4.54)
  ui.campoRotulado('Quantidade de kits').props.onChange({ target: { value: '2' } })
  ui.render()
  assert.equal(ui.campo('Preço do modelo 1').props.value, 3.54)
  ui.preencher('Preço do modelo 2', 8)
  ui.preencher('Preço do modelo 2', '')
  assert.equal(ui.campo('Preço do modelo 2').props.value, 4.16)
  ui.preencher('Preço do modelo 2', 6)
  await ui.clicar('Preço fechado')
  assert.equal(ui.campoRotulado('Preço fechado por kit').props.value, '')
  await ui.clicar('Preço por peça')
  await ui.enviar()
  const salvo = ui.gravacoes[0]
  assert.deepEqual(Array.from(salvo.composicao_kit, item => item.preco_unitario), [3.54, 6])
  assert.equal(salvo.preco_unitario, 13.08)
  assert.equal(salvo.quantidade, 2)
  const copia = montar({ ...pedido(salvo.plates), ...salvo, materiais: salvo.materials })
  copia.preencher('Minutos do modelo 1', 50)
  assert.equal(copia.campo('Preço do modelo 1').props.value, 3.54)
  await copia.clicar('Voltar ao preço automático do modelo 1')
  assert.equal(copia.campo('Preço do modelo 1').props.value, 4.94)
})

test('impressão por modelo agrupa as cores e mantém os totais da mesa separados', async () => {
  const inicial = { ...pedido([]), modo_calculo: 'Tradicional', composicao_kit: [
    { nome: 'Sol', quantidade: 2, preco_unitario: 5 }, { nome: 'Lua', quantidade: 1, preco_unitario: 6 },
  ] }
  const ui = montar(inicial)
  await ui.clicar('Por peça')
  await ui.enviar()
  assert.match(ui.texto(), /uma unidade de “Sol”/)
  assert.equal(ui.gravacoes.length, 0)
  ui.preencher('Minutos do modelo 1', 10)
  ui.preencher('Filamento 1 do modelo 1', 1)
  ui.preencher('Gramas 1 do modelo 1', 2)
  await ui.clicar('Adicionar filamento do modelo 1')
  ui.preencher('Filamento 2 do modelo 1', 2)
  ui.preencher('Gramas 2 do modelo 1', 1)
  ui.preencher('Minutos do modelo 2', 15)
  ui.preencher('Filamento 1 do modelo 2', 1)
  ui.preencher('Gramas 1 do modelo 2', 3.25)
  assert.match(ui.texto(), /Custo por peça R\$ 0,79 · Lucro estimado R\$ 4,21/)
  assert.match(ui.texto(), /0h 35min/)
  assert.match(ui.texto(), /9,25 g/)
  await ui.clicar('Todos juntos')
  ui.preencher('Horas do pedido', 0)
  ui.preencher('Minutos do pedido', 27)
  assert.match(ui.texto(), /0h 27min/)
  assert.match(ui.texto(), /20 g/)
  await ui.clicar('Por peça')
  assert.equal(ui.campo('Gramas 2 do modelo 1').props.value, 1)
  ui.campoRotulado('Quantidade de kits').props.onChange({ target: { value: '2' } })
  ui.render()
  await ui.enviar()
  const salvo = ui.gravacoes[0]
  assert.equal(salvo.impressao_por_peca, true)
  assert.equal(salvo.tempo_impressao_horas, 70 / 60)
  assert.deepEqual(Array.from(salvo.materials, m => m.peso_gasto_gramas), [14.5, 4])
  assert.deepEqual(Array.from(salvo.plates, p => p.repeticoes), [4, 2])
  assert.equal(salvo.preco_unitario, 16)
  const copia = montar({ ...inicial, ...salvo, materiais: salvo.materials })
  assert.equal(copia.botao('Por peça').props['aria-pressed'], true)
  assert.equal(copia.campo('Minutos do modelo 1').props.value, 10)
  assert.equal(copia.campo('Gramas 1 do modelo 2').props.value, 3.25)
  await copia.clicar('Todos juntos')
  copia.preencher('Horas do pedido', 0)
  copia.preencher('Minutos do pedido', 48)
  await copia.enviar()
  assert.equal(copia.gravacoes[0].tempo_impressao_horas, 48 / 60)
  assert.equal(copia.gravacoes[0].impressao_por_peca, false)
  assert.equal(copia.gravacoes[0].plates.length, 0)
  assert.deepEqual(Array.from(copia.gravacoes[0].materials, m => m.peso_gasto_gramas), [14.5, 4])
})

async function arquivo3mf(nome, tempos, cor = '#FFFFFF', imagens = {}) {
  const xml = tempos.map(tempo => `<plate><metadata key="prediction" value="${tempo}"/>
    <filament type="PLA" color="${cor}" used_g="1.25"/>
    <filament type="PLA" color="#000000" used_g="0.34"/></plate>`).join('')
  const zip = new JSZip().file('Metadata/slice_info.config', '<config>' + xml + '</config>')
  for (const [caminho, bytes] of Object.entries(imagens)) zip.file('Metadata/' + caminho, bytes)
  return new File([await zip.generateAsync({ type: 'uint8array' })], nome + '.gcode.3mf')
}

async function projetoSemFatiar(nome, png) {
  const zip = new JSZip()
    .file('3D/3dmodel.model', '<model/>')
    .file('Metadata/slice_info.config', '<config><header/></config>')
  if (png) zip.file('Metadata/plate_1.png', png)
  return new File([await zip.generateAsync({ type: 'uint8array' })], nome + '.3mf')
}

test('oito projetos sem fatiamento entram no kit e aceitam os dados da mesa sem duplicar linhas', async () => {
  const ui = montar({ ...pedido([]), modo_calculo: 'Tradicional' })
  ui.campoRotulado('Vender como kit').props.onChange({ target: { checked: true } })
  ui.render()
  await ui.clicar('Por peça')
  const projetos = await Promise.all(Array.from({ length: 8 }, (_, i) => projetoSemFatiar('Charm_' + (i + 1))))
  await ui.importar('Importar vários 3MF', projetos)
  assert.match(ui.texto(), /Arquivos importados: 8 de 8/)
  assert.match(ui.texto(), /Sem dados completos de impressão: 8/)
  assert.doesNotMatch(ui.texto(), /Fatie novamente/)
  for (let i = 1; i <= 8; i++) {
    assert.equal(ui.campoRotulado('Modelo ' + i).props.value, 'Charm ' + i)
    assert.equal(ui.campo('Minutos do modelo ' + i).props.value, '')
    assert.equal(ui.campo('Gramas 1 do modelo ' + i).props.value, '')
    ui.preencher('Preço do modelo ' + i, 5)
  }
  await ui.enviar()
  assert.equal(ui.gravacoes.length, 0)
  await ui.importar('Importar vários 3MF', [await arquivo3mf('Charm_2', [420]), projetos[0]])
  assert.equal(ui.campo('Minutos do modelo 2').props.value, 7)
  await ui.importar('Importar 3MF do modelo 2', [projetos[1]])
  assert.equal(ui.campo('Gramas 1 do modelo 2').props.value, 1.25)
  assert.equal(ui.campo('Preço do modelo 2').props.value, 5)
  await ui.clicar('Todos juntos')
  assert.doesNotMatch(ui.texto(), /Sem dados completos de impressão/)
  await ui.importar('Importar 3MF da mesa', [await arquivo3mf('Mesa', [1800])])
  await ui.importar('Importar vários 3MF', projetos)
  assert.match(ui.texto(), /8 peças por kit/)
  assert.equal(ui.campo('Minutos do pedido').props.value, 30)
  await ui.importar('Importar 3MF da mesa', [projetos[0]])
  assert.match(ui.texto(), /exporte o 3MF fatiado da mesa/)
  await ui.enviar()
  assert.equal(ui.gravacoes[0].composicao_kit.length, 8)
  assert.equal(ui.gravacoes[0].preco_unitario, 40)
  assert.equal(ui.gravacoes[0].tempo_impressao_horas, 0.5)
  assert.equal(ui.gravacoes[0].materials[0].peso_gasto_gramas, 1.25)
})

async function simularImagens(t) {
  const cores = ['#ff0000', '#0000ff', '#00ff00']
  const exemplos = await Promise.all(cores.map(async background => {
    const imagem = sharp({ create: { width: 32, height: 32, channels: 4, background } })
    return { png: await imagem.png().toBuffer(), url: 'data:image/webp;base64,' + (await imagem.webp().toBuffer()).toString('base64') }
  }))
  // Substitui as APIs de imagem do navegador, mantendo a leitura dos ZIPs e a escolha da placa.
  globalThis.createImageBitmap = async png => {
    const bytes = Buffer.from(await png.arrayBuffer())
    const exemplo = exemplos.find(item => bytes.equals(item.png))
    if (!exemplo) throw new Error('PNG inválido')
    return { width: 32, height: 32, url: exemplo.url, close() {} }
  }
  globalThis.document = { createElement() {
    let url
    return {
      getContext: () => ({
        drawImage(imagem) { url = imagem.url },
        getImageData: () => ({ data: new Uint8Array(32 * 32 * 4).fill(255) }),
      }),
      toDataURL: () => url,
    }
  } }
  t.after(() => { delete globalThis.createImageBitmap; delete globalThis.document })
  return exemplos
}

test('3MF com três placas gera linhas independentes por índice, preservando o total e as prévias', async t => {
  const imagens = await simularImagens(t)
  const zip = new JSZip()
  const dados = [[1, 1478, 6.06, 2.8], [2, 2321, 11.12, 3.39], [3, 18898, 147.58, 0]]
  const xml = dados.reverse().map(([numero, tempo, preto, branco]) => {
    zip.file(`Metadata/plate_${numero}.png`, numero === 2 ? 'inválida' : imagens[numero - 1].png)
    zip.file(`Metadata/plate_${numero}_small.png`, imagens[1].png)
    return `<plate><metadata key="index" value="${numero}"/><metadata key="prediction" value="${tempo}"/>
      <filament type="PLA" color="#000000" used_g="${preto}"/>
      <filament type="PLA" color="#FFFFFF" used_g="${branco}"/></plate>`
  }).join('')
  zip.file('Metadata/slice_info.config', '<config>' + xml + '</config>')
  const arquivo = new File([await zip.generateAsync({ type: 'uint8array' })], 'Conjunto.gcode.3mf')
  const ui = montar({ ...pedido([]), modo_calculo: 'Tradicional' })
  ui.campoRotulado('Vender como kit').props.onChange({ target: { checked: true } })
  ui.render()
  await ui.clicar('Por peça')
  const separar = checked => {
    ui.campoRotulado('Uma linha por placa').props.onChange({ target: { checked } })
    ui.render()
  }
  assert.equal(ui.campoRotulado('Uma linha por placa').props.checked, true)
  separar(false)
  await ui.importar('Importar vários 3MF', [arquivo])
  assert.equal(ui.campo('Gramas 1 do modelo 1').props.value, 164.76)
  separar(true)
  ui.confirmar(false)
  await ui.importar('Importar vários 3MF', [arquivo])
  assert.equal(ui.campoRotulado('Modelo 1').props.value, 'Conjunto')
  ui.confirmar(true)
  await ui.importar('Importar vários 3MF', [arquivo])
  assert.match(ui.texto(), /Arquivos importados: 1 de 1. Modelos: 3. Com prévia: 3/)
  assert.match(ui.texto(), /0h 24min 38s no fatiador/)
  assert.match(ui.texto(), /0h 38min 41s no fatiador/)
  assert.match(ui.texto(), /5h 14min 58s no fatiador/)
  for (const i of [1, 2, 3]) {
    assert.ok(ui.botao('Ampliar imagem de Conjunto · Placa ' + i))
    assert.equal(ui.campo('Quantidade do modelo ' + i).props.value, 1)
  }
  await ui.importar('Importar vários 3MF', [arquivo])
  assert.match(ui.texto(), /Já existe um modelo/)
  await ui.clicar('Remover imagem do modelo 3')
  await ui.importar('Importar apenas imagem do modelo 3', [arquivo])
  await ui.importar('Importar 3MF do modelo 2', [arquivo])
  assert.equal(ui.campo('Gramas 1 do modelo 2').props.value, 11.12)
  await ui.enviar()
  const salvo = structuredClone(ui.gravacoes[0])
  assert.deepEqual(salvo.composicao_kit.map(p => p.miniatura), imagens.map(p => p.url))
  assert.deepEqual(salvo.plates.map(p => p.tempo_execucao_minutos), [24, 39, 315])
  assert.deepEqual(salvo.plates.map(p => p.filamentos.map(c => c.gramas_por_execucao)), [[6.06, 2.8], [11.12, 3.39], [147.58]])
  assert.equal(salvo.tempo_impressao_horas, 378 / 60)
  assert.deepEqual(salvo.materials.map(m => Math.round(m.peso_gasto_gramas * 1000)), [164760, 6190])
})

test('um conflito na última placa não inclui as anteriores nem altera o modelo preenchido', async () => {
  const ui = montar({ ...pedido([]), modo_calculo: 'Tradicional', composicao_kit: [
    { nome: 'Conjunto · Placa 2', quantidade: 2, preco_unitario: 10 },
  ] })
  await ui.clicar('Por peça')
  ui.preencher('Minutos do modelo 1', 15)
  await ui.importar('Importar vários 3MF', [await arquivo3mf('Conjunto', [300, 600])])
  assert.match(ui.texto(), /Já existe um modelo/)
  assert.doesNotMatch(ui.texto(), /Modelo 2/)
  assert.equal(ui.campo('Minutos do modelo 1').props.value, 15)
})

test('miniaturas do kit acompanham o modelo, com prévia da placa, capa e importação só de imagem', async t => {
  const [vermelha, azul] = await simularImagens(t)
  const ui = montar({ ...pedido([]), modo_calculo: 'Tradicional' })
  ui.campoRotulado('Vender como kit').props.onChange({ target: { checked: true } })
  ui.render()
  await ui.clicar('Por peça')
  await ui.importar('Importar vários 3MF', [
    await arquivo3mf('Flor', [600], '#FFFFFF', {
      'plate_10.png': azul.png, 'plate_2_small.png': azul.png, 'plate_2.png': vermelha.png,
    }),
    await arquivo3mf('Lua', [900], '#FFFFFF', { 'plate_1.png': 'inválida', 'thumbnail.png': azul.png }),
    await arquivo3mf('Sol', [1200], '#FFFFFF', { 'thumbnail.png': 'inválida' }),
    await projetoSemFatiar('Estrela', azul.png),
  ])
  assert.ok(ui.botao('Ampliar imagem de Flor'))
  assert.ok(ui.botao('Ampliar imagem de Lua'))
  assert.ok(ui.botao('Ampliar imagem de Estrela'))
  await ui.importar('Importar vários 3MF', [await arquivo3mf('Estrela', [900])])
  assert.ok(ui.botao('Ampliar imagem de Estrela'))
  assert.equal(ui.campo('Minutos do modelo 4').props.value, 15)
  assert.ok(ui.campo('Importar apenas imagem do modelo 3'))
  await ui.clicar('Remover modelo 2')
  await ui.importar('Importar apenas imagem do modelo 2', [
    await arquivo3mf('Imagem', [], '#FFFFFF', { 'plate_1_small.png': azul.png }),
  ])
  assert.ok(ui.botao('Ampliar imagem de Sol'))
  assert.equal(ui.campo('Minutos do modelo 2').props.value, 20)
  await ui.clicar('Preço fechado')
  await ui.enviar()
  assert.deepEqual(Array.from(ui.gravacoes[0].composicao_kit, item => item.miniatura), [vermelha.url, azul.url, azul.url])
})

test('importar oito 3MF calcula e salva os oito preços sem digitação manual', async () => {
  const ui = montar({ ...pedido([]), modo_calculo: 'Tradicional' })
  ui.campoRotulado('Vender como kit').props.onChange({ target: { checked: true } })
  ui.render()
  await ui.clicar('Por peça')
  const arquivos = await Promise.all(Array.from({ length: 8 }, (_, i) => arquivo3mf('Charm_' + (i + 1), [600 * (i + 1)])))
  await ui.importar('Importar vários 3MF', arquivos)
  const precos = arquivos.map((_, i) => ui.campo('Preço do modelo ' + (i + 1)).props.value)
  assert.ok(precos.every((valor, i) => valor > (precos[i - 1] ?? 0)))
  // 6 h de máquina e energia e 8 × (1,25 g branco + 0,34 g preto), com 10% de perdas.
  assert.equal(ui.campoRotulado('Total das peças por kit').props.value, 28.6)
  await ui.enviar()
  assert.equal(ui.gravacoes[0].preco_unitario, 28.6)
  assert.deepEqual(Array.from(ui.gravacoes[0].composicao_kit, item => item.preco_unitario), precos)
})

test('lê oito 3MF, permite trocar um arquivo e preserva preços e quantidades mesmo com falha', async () => {
  const ui = montar({ ...pedido([]), modo_calculo: 'Tradicional' })
  ui.campoRotulado('Vender como kit').props.onChange({ target: { checked: true } })
  ui.render()
  await ui.clicar('Por peça')
  const arquivos = await Promise.all(Array.from({ length: 8 }, (_, i) => arquivo3mf('Charm_' + (i + 1), [315])))
  const semFatiar = await arquivo3mf('projeto', [])
  await ui.importar('Importar vários 3MF', [...arquivos, semFatiar])
  assert.match(ui.texto(), /Fatie novamente/)
  assert.match(ui.texto(), /8 peças por kit/)
  for (let i = 1; i <= 8; i++) {
    assert.equal(ui.campoRotulado('Modelo ' + i).props.value, 'Charm ' + i)
    assert.equal(ui.campo('Minutos do modelo ' + i).props.value, 5)
    assert.equal(ui.campo('Filamento 1 do modelo ' + i).props.value, '1')
    assert.equal(ui.campo('Filamento 2 do modelo ' + i).props.value, '2')
    ui.preencher('Preço do modelo ' + i, 5)
  }
  ui.preencher('Quantidade do modelo 3', 2)
  await ui.importar('Importar 3MF do modelo 3', [await arquivo3mf('Outro_nome', [78, 78])])
  assert.equal(ui.campo('Minutos do modelo 3').props.value, 3)
  assert.equal(ui.campo('Gramas 1 do modelo 3').props.value, 2.5)
  assert.equal(ui.campo('Gramas 2 do modelo 3').props.value, 0.68)
  assert.equal(ui.campoRotulado('Modelo 3').props.value, 'Charm 3')
  assert.equal(ui.campo('Preço do modelo 3').props.value, 5)
  assert.equal(ui.campo('Quantidade do modelo 3').props.value, 2)
  await ui.importar('Importar 3MF do modelo 3', [semFatiar])
  assert.match(ui.texto(), /Fatie novamente/)
  assert.equal(ui.campo('Gramas 1 do modelo 3').props.value, 2.5)
  await ui.enviar()
  const dados = ui.gravacoes[0]
  assert.equal(dados.plates.length, 8)
  assert.equal(dados.tempo_impressao_horas, 41 / 60)
  assert.equal(dados.materials[0].peso_gasto_gramas, 13.75)
  assert.equal(dados.preco_unitario, 45)
  assert.doesNotMatch(JSON.stringify(dados), /\.3mf/)
})

test('3MF da mesa substitui totais uma única vez, exige resolver cores e não altera as vendas', async () => {
  const ui = montar({ ...pedido([]), quantidade: 2, modo_calculo: 'Tradicional', composicao_kit: [
    { nome: 'Flor', quantidade: 4, preco_unitario: 3 },
  ] })
  await ui.clicar('Por peça')
  await ui.importar('Importar 3MF do modelo 1', [await arquivo3mf('Flor', [120], '#FF0000')])
  assert.equal(ui.campo('Filamento 1 do modelo 1').props.value, '')
  assert.match(ui.texto(), /Escolha o filamento/)
  await ui.enviar()
  assert.equal(ui.gravacoes.length, 0)
  await ui.clicar('Todos juntos')
  await ui.importar('Importar 3MF da mesa', [await arquivo3mf('Mesa', [1800, 2100])])
  assert.equal(ui.campo('Horas do pedido').props.value, 1)
  assert.equal(ui.campo('Minutos do pedido').props.value, 5)
  await ui.enviar()
  const dados = ui.gravacoes[0]
  assert.equal(dados.tempo_impressao_horas, 65 / 60)
  assert.deepEqual(Array.from(dados.materials, m => m.peso_gasto_gramas), [2.5, 0.68])
  assert.equal(dados.quantidade, 2)
  assert.equal(dados.preco_unitario, 12)
  assert.equal(dados.plates.length, 0)
})

test('tradicional importa todas as placas uma vez, exibe prévias e permite corrigir o tempo e os gramas', async t => {
  const [a, b] = await simularImagens(t)
  const ui = montar()
  const arquivo = await arquivo3mf('Pote_e_tampa', [1478, 2321], '#FFFFFF', { 'plate_1.png': a.png, 'plate_2.png': b.png })
  await ui.importar('Importar 3MF', [arquivo])
  assert.equal(ui.campoRotulado('Nome da peça / Projeto').props.value, 'Pote e tampa')
  assert.ok(ui.botao('Ampliar imagem de Pote e tampa · Placa 1'))
  assert.ok(ui.botao('Ampliar imagem de Pote e tampa · Placa 2'))
  assert.equal(ui.campoRotulado('Tempo de Impressão (Horas)').props.value, 63 / 60)
  assert.equal(ui.campo('Gramas 1 do pedido').props.value, 2.5)
  assert.equal(ui.campo('Gramas 2 do pedido').props.value, 0.68)
  ui.preencher('Gramas 1 do pedido', 3.275)
  ui.campoRotulado('Tempo de Impressão (Horas)').props.onChange({ target: { value: '1.5' } })
  ui.render()
  await ui.importar('Importar 3MF', [arquivo, new File(['erro'], 'ruim.3mf')])
  assert.match(ui.texto(), /Arquivo 3MF inválido/)
  await ui.enviar()
  const salvo = ui.gravacoes[0]
  assert.equal(salvo.modo_calculo, 'Tradicional')
  assert.equal(salvo.tempo_impressao_horas, 1.5)
  assert.equal(salvo.composicao_kit, null)
  assert.deepEqual(Array.from(salvo.materials, m => m.peso_gasto_gramas), [3.275, 0.68])
})

test('primeira conversão para plates separa as placas originais ou preserva os totais editados', async () => {
  const arquivo = await arquivo3mf('Pote', [120, 180])
  for (const editar of [false, true]) {
    const ui = montar()
    await ui.importar('Importar 3MF', [arquivo])
    if (editar) ui.preencher('Gramas 1 do pedido', 4)
    await ui.clicar('Cálculo por plates')
    if (!editar) assert.equal(ui.campo('Nome da plate 2').props.value, 'Pote · Placa 2')
    await ui.enviar()
    const salvo = ui.gravacoes[0]
    assert.equal(salvo.plates.length, editar ? 1 : 2)
    assert.equal(salvo.materials[0].peso_gasto_gramas, editar ? 4 : 2.5)
    assert.equal(salvo.tempo_impressao_horas, 5 / 60)
  }
})

test('tradicional preserva o nome e exige resolver as cores importadas em aberto', async () => {
  const ui = montar({ ...pedido([]), modo_calculo: 'Tradicional', quantidade: 4 })
  await ui.importar('Importar 3MF', [await arquivo3mf('Novo', [600], '#FF0000'), await arquivo3mf('Extra', [300], '#FF0000')])
  assert.equal(ui.campoRotulado('Nome da peça / Projeto').props.value, 'Projeto teste')
  assert.equal(ui.campoRotulado('Tempo de Impressão (Horas)').props.value, 0.25)
  assert.equal(ui.campo('Gramas 1 do pedido').props.value, 2.5)
  await ui.enviar()
  assert.match(ui.texto(), /Escolha o filamento/)
  assert.equal(ui.gravacoes.length, 0)
  ui.preencher('Filamento 1 do pedido', 1)
  await ui.importar('Importar 3MF', [await projetoSemFatiar('Outro')])
  assert.match(ui.texto(), /totais foram preservados/)
  await ui.enviar()
  assert.equal(ui.gravacoes[0].tempo_impressao_horas, 0.25)
  assert.equal(ui.gravacoes[0].quantidade, 4)
})

test('plates manuais importam por placa e permitem editar repetições, trocar uma placa e cancelar uma substituição', async () => {
  const ui = montar()
  await ui.clicar('Cálculo por plates')
  await ui.importar('Importar 3MF das plates', [await arquivo3mf('Pote', [600, 1200])])
  assert.equal(ui.campo('Nome da plate 1').props.value, 'Pote · Placa 1')
  assert.equal(ui.campo('Nome da plate 2').props.value, 'Pote · Placa 2')
  ui.campoRotulado('Repetições').props.onChange({ target: { value: '2' } })
  ui.render()
  ui.preencher('Gramas 1 da plate 1', 2.345)
  await ui.importar('Importar 3MF da plate 2', [await arquivo3mf('Pote', [300, 1800])])
  ui.confirmar(false)
  await ui.importar('Importar 3MF das plates', [await arquivo3mf('Outra', [120])])
  assert.equal(ui.confirmacoes.length, 1)
  await ui.enviar()
  const salvo = ui.gravacoes[0]
  assert.equal(salvo.tempo_impressao_horas, 50 / 60)
  assert.deepEqual(Array.from(salvo.plates, p => p.repeticoes), [2, 1])
  assert.equal(salvo.plates[0].filamentos[0].gramas_por_execucao, 2.345)
})

test('plates automáticas permitem importar e corrigir a parcial com os mesmos filamentos', async () => {
  const ui = montar()
  await ui.clicar('Cálculo por plates')
  await ui.clicar('Automático por quantidade')
  await ui.importar('Importar 3MF das plates', [await arquivo3mf('Caixa', [1200])])
  ui.campoRotulado('Kits comerciais atendidos').props.onChange({ target: { value: '2' } })
  ui.render()
  await ui.importar('Importar 3MF da parcial 1', [await arquivo3mf('Incompatível', [661], '#ff0000')])
  assert.match(ui.texto(), /mesmos filamentos/)
  await ui.importar('Importar 3MF da parcial 1', [await arquivo3mf('Parcial', [661])])
  assert.equal(ui.campoRotulado('Tempo real da parcial').props.value, 661 / 60)
  ui.campoRotulado('Gramas reais da parcial').props.onChange({ target: { value: '0.75' } })
  ui.render()
  await ui.enviar()
  assert.equal(ui.gravacoes[0].plates_dimensionamento, 'Automatico')
  assert.equal(ui.gravacoes[0].plates[0].parcial_tempo_segundos, 661)
  assert.equal(ui.gravacoes[0].materials[0].peso_gasto_gramas, 0.75)
})

test('kit com plates pode importar modelos sem alterar a produção e usar preço fechado', async t => {
  const [a, b] = await simularImagens(t)
  const ui = montar()
  ui.campoRotulado('Vender como kit').props.onChange({ target: { checked: true } })
  ui.render()
  await ui.clicar('Preço fechado')
  await ui.clicar('Cálculo por plates')
  const conjunto = await arquivo3mf('Kit', [600, 900], '#FFFFFF', { 'plate_1.png': a.png, 'plate_2.png': b.png })
  await ui.importar('Importar vários 3MF', [conjunto])
  assert.equal(ui.campoRotulado('Modelo 2').props.value, 'Kit · Placa 2')
  assert.equal(ui.campoRotulado('Minutos / plate cheia').props.value, '')
  await ui.importar('Importar 3MF das plates', [conjunto])
  await ui.enviar()
  assert.equal(ui.gravacoes[0].composicao_kit.length, 2)
  assert.equal(ui.gravacoes[0].tempo_impressao_horas, 25 / 60)
})

test('formulário vazio alterna plates e tradicional sem exigir preenchimento nem confirmar revisão', async () => {
  const ui = montar()
  await ui.clicar('Cálculo por plates')
  assert.equal(ui.botao('Cálculo por plates').props['aria-pressed'], true)
  await ui.clicar('Converter para tradicional')
  assert.equal(ui.botao('Cálculo tradicional').props['aria-pressed'], true)
  assert.equal(ui.confirmacoes.length, 0)
  assert.doesNotMatch(ui.texto(), /Revise as plates antes de converter/)
  await ui.clicar('Cálculo por plates')
  assert.equal(ui.campoRotulado('Nome / referência').props.value, 'Plate 1')
})

test('plate incompleta pode ser preservada ao voltar; cancelar mantém o editor e os dados', async () => {
  const ui = montar(pedido([{ nome: 'Rascunho', quantidade_pecas: 1, repeticoes: 1, tempo_execucao_minutos: 0,
    filamentos: [{ filamento_id: 1, gramas_por_execucao: 12 }] }]))
  ui.confirmar(false)
  await ui.clicar('Converter para tradicional')
  assert.equal(ui.botao('Cálculo por plates').props['aria-pressed'], true)
  assert.equal(ui.campoRotulado('Nome / referência').props.value, 'Rascunho')
  ui.confirmar(true)
  await ui.clicar('Converter para tradicional')
  assert.equal(ui.campoRotulado('Tempo de Impressão (Horas)').props.value, 2)
  await ui.clicar('Cálculo por plates')
  assert.equal(ui.campoRotulado('Nome / referência').props.value, 'Rascunho')
  assert.equal(ui.campoRotulado('g / plate cheia').props.value, 12)
  assert.equal(ui.confirmacoes.length, 2)
  assert.equal(ui.gravacoes.length, 0)
})

test('plate válida continua convertendo totais sem confirmação ou consumo duplicado', async () => {
  const ui = montar(pedido([{ nome: 'Referência válida', quantidade_pecas: 1, repeticoes: 2, tempo_execucao_minutos: 90,
    filamentos: [{ filamento_id: 1, gramas_por_execucao: 12 }] }]))
  await ui.clicar('Converter para tradicional')
  assert.equal(ui.campoRotulado('Tempo de Impressão (Horas)').props.value, 3)
  await ui.clicar('Cálculo por plates')
  await ui.clicar('Converter para tradicional')
  assert.equal(ui.campoRotulado('Tempo de Impressão (Horas)').props.value, 3)
  assert.equal(ui.confirmacoes.length, 0)
  assert.equal(ui.gravacoes.length, 0)
})

test('atendimento por estoque sem saldo fica acessível, explica o fluxo e impede a gravação', async () => {
  const ui = montar()
  assert.ok(!ui.botao('Atender com estoque').props.disabled)
  await ui.clicar('Atender com estoque')
  assert.match(ui.texto(), /Nenhum produto acabado com saldo disponível/)
  assert.match(ui.texto(), /Produzir para estoque/)
  assert.match(ui.texto(), /Consultar estoque de produtos acabados/)
  const campo = ui.campoRotulado('Nome da peça / Projeto')
  campo.props.onChange({ target: { value: 'Produto sem saldo' } }); ui.render()
  await ui.enviar()
  assert.match(ui.texto(), /Selecione um produto acabado com saldo suficiente/)
  assert.equal(ui.gravacoes.length, 0)
  await ui.clicar('Produzir sob encomenda')
  assert.equal(ui.botao('Cálculo tradicional').props['aria-pressed'], true)
})

test('atendimento com saldo continua selecionando o produto sem gravar ao alternar', async () => {
  const ui = montar(null, [{ produto_id: 1, produto_versao_id: 2, nome: 'Mini Jesus', versao: 1,
    disponivel: 24, custo_unitario_referencia: 2, preco_base_unitario: 6 }])
  await ui.clicar('Atender com estoque')
  await ui.importar('Importar 3MF para referência', [await arquivo3mf('Referência', [900, 300])])
  assert.match(ui.texto(), /Referência · Placa 2/)
  assert.equal(ui.campoRotulado('Produto acabado disponível').props.value, 2)
  assert.equal(ui.campoRotulado('Nome da peça / Projeto').props.value, 'Mini Jesus')
  assert.doesNotMatch(ui.texto(), /Nenhum produto acabado com saldo disponível/)
  assert.equal(ui.gravacoes.length, 0)
  await ui.enviar()
  assert.equal(ui.gravacoes[0].tempo_impressao_horas, 0)
  assert.equal(ui.gravacoes[0].materials.length, 0)
})
