import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import test from 'node:test'
import ts from 'typescript'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import { applyMigrations } from '../lib/migrations.mjs'

const require = createRequire(import.meta.url)
const root = fileURLToPath(new URL('../', import.meta.url))

// Load the real Server Actions. Only request/session, Next cache, and external
// integration adapters are replaced. SQL/domain logic runs unchanged.
function carregarActions(db, sessao) {
  const cache = new Map()
  let autenticacoes = 0
  const exigirSessao = async () => {
    autenticacoes++
    if (!sessao) throw new Error('UNAUTHORIZED')
    return sessao
  }
  const exigirPerfil = async perfis => {
    const atual = await exigirSessao()
    if (!perfis.includes(atual.perfil)) throw new Error('FORBIDDEN')
    return atual
  }
  function carregar(relativo) {
    if (cache.has(relativo)) return cache.get(relativo)
    const exports = {}
    cache.set(relativo, exports)
    const codigo = ts.transpileModule(readFileSync(root + relativo, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    }).outputText
    const substitutos = {
      '@/lib/db': { __esModule: true, default: db },
      '@/lib/session': { exigirSessao, exigirPerfil },
      'next/cache': { revalidatePath() {} },
      'next/navigation': { redirect() { throw new Error('REDIRECT') } },
      '@/lib/backup': {},
      '@/lib/bambu-monitor': {},
      '@/lib/readiness': {},
    }
    const contexto = {
      exports, Error, console: { ...console, error() {} }, Buffer, URL, File, FormData,
      process, crypto, setTimeout, clearTimeout,
      fetch() { throw new Error('Integração externa não deve ser chamada neste teste') },
      require: nome => {
        if (Object.hasOwn(substitutos, nome)) return substitutos[nome]
        if (nome.startsWith('@/')) {
          const arquivo = nome.slice(2)
          return arquivo.endsWith('.mjs') ? require(root + arquivo) : carregar(arquivo + '.ts')
        }
        return require(nome)
      },
    }
    // O pdf-lib verifica objetos de desenho com instanceof no contexto do Node.
    if (relativo.startsWith('app/api/')) {
      vm.compileFunction(codigo, ['exports', 'require'], { filename: relativo })(exports, contexto.require)
    } else {
      vm.runInNewContext(codigo, contexto, { filename: relativo })
    }
    return exports
  }
  return { carregar, autenticacoes: () => autenticacoes }
}

const entradasPublicas = new Set(['configurarPrimeiroAcesso', 'entrar', 'sair', 'getOrcamentoPortal', 'responderOrcamentoPortal'])
const entradas = readdirSync(root + 'app/actions').flatMap(arquivo => {
  const source = ts.createSourceFile(arquivo, readFileSync(root + 'app/actions/' + arquivo, 'utf8'), ts.ScriptTarget.Latest, true)
  return source.statements.filter(ts.isFunctionDeclaration)
    .filter(f => f.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword))
    .map(f => ({ arquivo, nome: f.name.text }))
    .filter(f => !entradasPublicas.has(f.nome))
})
const escritas = entradas.filter(f => !f.nome.startsWith('get'))

test('todas as consultas internas exigem sessão antes de acessar dados', async () => {
  let acessos = 0
  const db = new Proxy({}, { get() { acessos++; throw new Error('Leitura sem sessão') } })
  const loader = carregarActions(db, null)
  for (const { arquivo, nome } of entradas.filter(f => f.nome.startsWith('get'))) {
    const antes = loader.autenticacoes()
    try {
      const resultado = await loader.carregar('app/actions/' + arquivo)[nome](1)
      assert.equal(resultado, null, `${arquivo}:${nome} deve recusar a consulta`)
    } catch (error) {
      assert.match(error.message, /UNAUTHORIZED/, `${arquivo}:${nome}: ${error.message}`)
    }
    assert.ok(loader.autenticacoes() > antes, `${arquivo}:${nome} deve verificar sessão`)
    assert.equal(acessos, 0, `${arquivo}:${nome} não pode consultar dados sem sessão`)
  }
})

for (const sessao of [null, { tenantId: 1, usuarioId: 1, perfil: 'visualizador' }]) {
  test(`todas as ${escritas.length} ações de escrita recusam ${sessao ? 'visualizador' : 'sessão ausente'} antes de acessar banco ou rede`, async () => {
    let acessos = 0
    const db = new Proxy({}, { get() { acessos++; throw new Error('Banco acessado antes de autorizar') } })
    const loader = carregarActions(db, sessao)
    for (const { arquivo, nome } of escritas) {
      const acao = loader.carregar('app/actions/' + arquivo)[nome]
      const antes = loader.autenticacoes()
      const args = nome === 'atualizarStatusPedido' ? [1, 'Cancelado']
        : nome === 'atualizarLoteProducao' ? [{ loteId: 1, status: 'Planejado', quantidadeProduzida: 0, tempoRealHoras: null }]
          : [1, 1, 1, 1]
      try {
        const resultado = await acao(...args)
        assert.equal(resultado?.success, false, `${arquivo}:${nome} deve recusar a escrita`)
      } catch (error) {
        assert.match(error.message, /UNAUTHORIZED|FORBIDDEN/, `${arquivo}:${nome}: ${error.message}`)
      }
      assert.ok(loader.autenticacoes() > antes, `${arquivo}:${nome} deve verificar a sessão`)
      assert.equal(acessos, 0, `${arquivo}:${nome} não pode acessar o banco antes da permissão`)
    }
  })
}

function base(t) {
  const db = new Database(':memory:')
  t.after(() => db.close())
  db.pragma('foreign_keys = ON')
  db.exec(readFileSync(root + 'database/schema.sql', 'utf8').split('\n').filter(l => !l.trim().toUpperCase().startsWith('PRAGMA')).join('\n'))
  applyMigrations(db)
  db.prepare("INSERT INTO tenants (id,nome) VALUES (2,'Empresa B')").run()
  db.prepare(`INSERT INTO usuarios (id,tenant_id,nome,email,perfil,senha_hash) VALUES
    (10,2,'Administrador B','admin-b@teste.local','admin','fixture'),
    (11,2,'Operador B','operador-b@teste.local','operador','fixture')`).run()
  db.prepare(`INSERT INTO clientes (id,tenant_id,usuario_id,nome) VALUES
    (1,1,1,'Cliente A'), (2,2,10,'Cliente B')`).run()
  db.prepare(`INSERT INTO filamentos (id,tenant_id,usuario_id,material,cor,peso_rolo_gramas,preco_rolo,estoque_gramas) VALUES
    (1,1,1,'PLA','Material A',1000,100,1000), (2,2,10,'PLA','Material B',1000,100,500)`).run()
  db.prepare(`INSERT INTO insumos (id,tenant_id,usuario_id,nome,unidade,custo_unitario,estoque_atual) VALUES
    (1,1,1,'Insumo A','unid',1,20),(2,2,10,'Insumo B','unid',1,30)`).run()
  db.prepare(`INSERT INTO pedidos (id,tenant_id,usuario_id,cliente_id,nome_da_peca,tempo_impressao_horas,
    valor_total_cobrado,status,orcamento_status,quantidade,numero_orcamento) VALUES
    (1,1,1,1,'Pedido A',1,100,'Fila','Aprovado',1,'ORC-A'),
    (2,2,10,2,'Pedido B',1,100,'Fila','Aprovado',1,'ORC-B')`).run()
  const admin = carregarActions(db, { tenantId: 2, usuarioId: 10, perfil: 'admin' })
  const operador = carregarActions(db, { tenantId: 2, usuarioId: 11, perfil: 'operador' })
  return { db, admin, operador }
}

test('kit de charms mantém uma venda e a lista no detalhe, na cópia, no portal e nos PDFs', async t => {
  const { db, operador } = base(t)
  const pedidos = operador.carregar('app/actions/pedidos.ts')
  const modelos = ['Flor', 'Estrela', 'Gato', 'Sol', 'Lua', 'Coração', 'Nuvem', 'Laço']
  const itens = modelos.map((nome, i) => ({ nome, quantidade: 1, preco_unitario: 4.10 + i }))
  const webp = await sharp({ create: { width: 90, height: 70, channels: 4, background: '#58a4ff' } }).webp().toBuffer()
  const miniatura = 'data:image/webp;base64,' + webp.toString('base64')
  const comImagens = itens.map((item, i) => i === 2 ? { ...item, miniatura } : item)
  const dados = {
    nome_da_peca: 'Kit de charms para Crocs', cliente_id: 2, quantidade: 1,
    composicao_kit: comImagens, preco_unitario: 999,
    tempo_impressao_horas: 1.5, tipo_pedido: 'B2C personalizado (1-3)',
    materials: [{ filamento_id: 2, peso_gasto_gramas: 18 }], insumos: [],
    custo_embalagem: 0, desconto: 2.30, frete_cobrado: 5, frete_pago: 0,
    materiais_avulsos_por_unidade: 0, horas_trabalho_ativo: 0, setup_projeto: 0, margem_perdas: 0,
  }
  const criado = await pedidos.criarPedido(dados)
  assert.equal(criado.success, true, criado.message)
  assert.equal(criado.valorTotal, 63.50)
  const id = criado.pedidoId
  const copia = await pedidos.getPedidoParaDuplicar(id)
  assert.equal(copia.quantidade, 1)
  assert.equal(copia.preco_unitario_original, 60.80)
  assert.deepEqual(structuredClone(copia.composicao_kit), comImagens)
  assert.deepEqual(db.prepare('SELECT tenant_id, ordem, webp FROM pedido_miniaturas_kit WHERE pedido_id = ?').get(id),
    { tenant_id: 2, ordem: 3, webp })
  assert.equal(copia.materiais[0].peso_gasto_gramas, 18)
  const portal = operador.carregar('app/actions/portal.ts')
  const link = await portal.gerarLinkPortal(id)
  const consultar = () => portal.getOrcamentoPortal(link.caminho.split('/').at(-1))
  assert.deepEqual(structuredClone((await consultar()).composicao_kit), itens)
  assert.equal((await consultar()).valor_total_cobrado, 63.50)
  const editar = composicao_kit => pedidos.atualizarOrcamento(id, { ...dados, composicao_kit })
  for (const invalido of [[], ['Sol'], Array(101).fill(itens[0]), [{ ...itens[0], nome: ' ' }],
    [{ ...itens[0], miniatura: 'data:image/webp;base64,AAAA' }], [{ ...itens[0], miniatura: 'https://example.com/preview' }],
    [{ ...itens[0], quantidade: 0 }], [{ ...itens[0], preco_unitario: -1 }],
    [{ ...itens[0], preco_unitario: 1.999 }], [itens[0], { ...itens[1], preco_unitario: null }]]) {
    assert.equal((await editar(invalido)).success, false)
  }
  assert.deepEqual(structuredClone((await consultar()).composicao_kit), itens)
  const gerarPdfs = async paginasMinimas => {
    const { PDFDocument } = require('pdf-lib')
    for (const rota of ['orcamentos/[id]/pdf', 'pedidos/[id]/ordem-producao']) {
      const { GET } = operador.carregar('app/api/' + rota + '/route.ts')
      const resposta = await GET(null, { params: Promise.resolve({ id: String(id) }) })
      assert.equal(resposta.status, 200)
      const pdf = await PDFDocument.load(await resposta.arrayBuffer())
      assert.ok(pdf.getPageCount() >= paginasMinimas)
    }
  }
  await gerarPdfs(1)
  const separado = {
    ...dados, modo_calculo: 'Plates', plates_dimensionamento: 'Manual', impressao_por_peca: true,
    plates: itens.map((_, i) => ({
      nome: 'ignorado', repeticoes: 99, quantidade_pecas: 99, tempo_execucao_minutos: 4 + i,
      filamentos: [{ filamento_id: 2, gramas_por_execucao: 1.25 }],
    })),
  }
  assert.equal((await pedidos.atualizarOrcamento(id, separado)).success, true)
  const detalhe = await operador.carregar('app/actions/operacao.ts').getPedidoDetalhes(id)
  assert.equal(detalhe.impressao_por_peca, 1)
  assert.deepEqual(structuredClone(detalhe.composicao_kit), comImagens)
  assert.equal(detalhe.tempo_impressao_horas, 1)
  assert.equal(detalhe.materiais.length, 1)
  assert.equal(detalhe.materiais[0].peso_gasto_gramas, 10)
  assert.equal(detalhe.valor_total_cobrado, 63.50)
  assert.deepEqual(Array.from(detalhe.plates, p => p.nome), modelos)
  assert.deepEqual(structuredClone((await consultar()).composicao_kit), itens)
  assert.equal('plates' in (await consultar()), false)
  await gerarPdfs(1)
  const alterarFicha = plates => pedidos.atualizarOrcamento(id, { ...separado, plates })
  assert.equal((await alterarFicha(separado.plates.slice(1))).success, false)
  assert.equal((await alterarFicha(separado.plates.map(p => ({ ...p, tempo_execucao_minutos: 0 })))).success, false)
  assert.equal((await alterarFicha(separado.plates.map(p => ({
    ...p, filamentos: [{ filamento_id: 1, gramas_por_execucao: 1 }],
  })))).success, false)
  const reaberto = await pedidos.getPedidoParaDuplicar(id)
  assert.equal(reaberto.impressao_por_peca, 1)
  assert.equal(reaberto.plates[7].tempo_execucao_minutos, 11)
  assert.equal(reaberto.plates[7].filamentos[0].gramas_por_execucao, 1.25)
  assert.equal((await pedidos.atualizarOrcamento(id, dados)).success, true)
  const junto = await pedidos.getPedidoParaDuplicar(id)
  assert.equal(junto.impressao_por_peca, 0)
  assert.equal(junto.tempo_impressao_horas, 1.5)
  assert.equal(junto.materiais[0].peso_gasto_gramas, 18)
  assert.equal(junto.plates.length, 0)
  assert.equal(db.prepare('SELECT estoque_gramas FROM filamentos WHERE id=2').pluck().get(), 500)
  const extensa = Array.from({ length: 100 }, (_, i) => ({ nome: 'Charm ' + i, quantidade: 1, preco_unitario: null }))
  assert.equal((await editar(extensa)).success, true)
  assert.deepEqual(structuredClone((await consultar()).composicao_kit), extensa)
  assert.equal((await consultar()).preco_unitario, 999)
  await gerarPdfs(2)
  assert.equal((await editar(null)).success, true)
  assert.equal((await pedidos.getPedidoParaDuplicar(id)).composicao_kit, null)
  assert.equal(db.prepare('SELECT count(*) n FROM pedidos WHERE nome_da_peca = ?').get(dados.nome_da_peca).n, 1)
  const doisKits = await pedidos.criarPedido({ ...separado, quantidade: 2 })
  assert.equal(doisKits.success, true, doisKits.message)
  const duplicado = await pedidos.getPedidoParaDuplicar(doisKits.pedidoId)
  assert.equal(duplicado.impressao_por_peca, 1)
  assert.deepEqual(structuredClone(duplicado.composicao_kit), comImagens)
  assert.equal(db.prepare('SELECT count(*) FROM pedido_miniaturas_kit WHERE pedido_id = ?').pluck().get(id), 0)
  assert.equal(duplicado.tempo_impressao_horas, 2)
  assert.equal(duplicado.materiais[0].peso_gasto_gramas, 20)
  assert.ok(duplicado.plates.every(p => p.repeticoes === 2))
})

test('conferência adiciona apenas rolos novos, corrige custo sem mexer no saldo e reverte lote inválido', async t => {
  const { db, operador } = base(t)
  const { confirmarFilamentos } = operador.carregar('app/actions/filamentos.ts')
  const atual = { id: 2, material: 'PLA', marca: '', cor: 'Material B', gramas: 1000, rolos: 0, preco: 90 }
  const novo = { ...atual, id: null, marca: 'Marca', cor: 'Azul', gramas: 750, rolos: 3 }
  assert.equal((await confirmarFilamentos([novo, { ...atual, id: 1 }])).success, false)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM filamentos').get().n, 2)
  assert.equal((await confirmarFilamentos([atual, novo])).success, true)
  assert.deepEqual(db.prepare('SELECT preco_rolo, estoque_gramas FROM filamentos WHERE id=2').get(),
    { preco_rolo: 90, estoque_gramas: 500 })
  assert.equal(db.prepare('SELECT saldo_gramas FROM lotes_filamento WHERE tenant_id=2').get().saldo_gramas, 2250)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM movimentos_estoque WHERE tenant_id=2').get().n, 1)
  assert.equal((await confirmarFilamentos([novo])).success, false)
  assert.equal((await confirmarFilamentos([{ ...atual, rolos: 1 }])).success, true)
  assert.equal(db.prepare('SELECT estoque_gramas FROM filamentos WHERE id=2').get().estoque_gramas, 1500)
})

test('base de preço preserva demais configurações e aceita tarifa com três casas', async t => {
  const { db, admin, operador } = base(t)
  const valores = { tarifa_energia_kwh: 1.125, potencia_impressora_w: 200, custo_hora_maquina: 2, valor_hora_trabalho: 20 }
  await assert.rejects(operador.carregar('app/actions/configuracoes.ts').salvarBasePreco(valores), /FORBIDDEN/)
  const acoes = admin.carregar('app/actions/configuracoes.ts')
  const antes = await acoes.getConfiguracoes()
  assert.equal((await acoes.salvarBasePreco({ ...valores, tarifa_energia_kwh: -1 })).success, false)
  assert.equal((await acoes.salvarBasePreco(valores)).success, true)
  assert.deepEqual(await acoes.getConfiguracoes(), { ...antes, ...valores })
  assert.equal(db.prepare('SELECT tarifa_energia_kwh FROM tenants WHERE id=1').get().tarifa_energia_kwh, 0.92)
})

test('importação é atômica, protege empresas e agrega gramas sem precificar nem baixar estoque', async t => {
  const { db, operador } = base(t)
  const { importarPecas, getCatalogoDados } = operador.carregar('app/actions/catalogo.ts')
  const peca = { nome: 'Suporte', categoria: 'Mesa', segundos: 5400, cores: [{ itemId: 2, gramas: 20 }, { itemId: 2, gramas: 32 }] }
  assert.equal((await importarPecas([peca, { ...peca, nome: 'Outro', cores: [{ itemId: 1, gramas: 10 }] }])).success, false)
  assert.equal((await importarPecas([peca, peca])).success, false)
  assert.equal((await getCatalogoDados()).produtos.length, 0)
  assert.equal((await importarPecas([peca, { ...peca, nome: 'Base' }])).success, true)
  const { produtos } = await getCatalogoDados()
  assert.equal(produtos.length, 2)
  assert.equal(produtos[0].preco_base_unitario, 0)
  assert.equal(produtos[0].tempo_impressao_horas_unidade, 1.5)
  assert.equal(produtos[0].itens[0].quantidade_por_unidade, 52)
  assert.equal(db.prepare('SELECT estoque_gramas FROM filamentos WHERE id=2').get().estoque_gramas, 500)
})

test('consultas de materiais, clientes, pedidos e resumo usam a empresa da sessão', async t => {
  const f = base(t)
  const consultas = [
    ['filamentos', 'getFilamentosLista', 'cor', 'Material B'],
    ['insumos', 'getInsumosLista', 'nome', 'Insumo B'],
    ['clientes', 'getClientesLista', 'nome', 'Cliente B'],
    ['pedidos', 'getPedidosRecentes', 'nome_da_peca', 'Pedido B'],
    ['pedidos', 'getPedidosKanban', 'nome_da_peca', 'Pedido B'],
  ]
  for (const [arquivo, nome, campo, esperado] of consultas) {
    const itens = await f.admin.carregar(`app/actions/${arquivo}.ts`)[nome]()
    assert.deepEqual(Array.from(itens, i => i[campo]), [esperado])
  }
  const stats = await f.admin.carregar('app/actions/pedidos.ts').getDashboardStats()
  assert.equal(stats.pedidosTotal, 1)
  assert.equal(stats.inadimplenciaTotal, 100)
})

test('detalhe, dashboard e relatório mantêm o custo de R$ 28 e o lucro de R$ 72 após reajustes', async t => {
  const { db, admin } = base(t)
  const operacao = admin.carregar('app/actions/operacao.ts')
  const pedidos = admin.carregar('app/actions/pedidos.ts')
  const relatorios = admin.carregar('app/actions/relatorios.ts')
  db.exec(`UPDATE pedidos SET status = 'Acabamento', taxa_operacional = 0 WHERE id = 2;
    UPDATE tenants SET custo_hora_maquina = 8, potencia_impressora_w = 1000, tarifa_energia_kwh = 1 WHERE id = 2;
    INSERT INTO pedido_filamentos (pedido_id, filamento_id, peso_gasto_gramas, custo_calculado) VALUES (2, 2, 50, 5);
    INSERT INTO lotes_filamento (tenant_id, filamento_id, codigo, peso_inicial_gramas, saldo_gramas) VALUES (2, 2, 'F04', 500, 500);`)
  const linha = db.prepare('SELECT id FROM pedido_filamentos WHERE pedido_id = 2').pluck().get()
  const fechamento = await operacao.finalizarPedidoComRevisao({
    pedidoId: 2, impressoraId: null, inicioPrevisto: '', fimPrevisto: '', tempoRealHoras: 2,
    custoExtraReal: 0, falhasImpressao: 0, materiais: [{ id: linha, consumoReal: 100 }], insumos: [],
  })
  assert.equal(fechamento.success, true, fechamento.message)
  async function conferir() {
    const detalhe = await operacao.getPedidoDetalhes(2)
    const dashboard = await pedidos.getDashboardStats()
    const relatorio = (await relatorios.getRelatorioGerencial()).dre.find(mes => mes.pedidos === 1)
    assert.ok(detalhe.custo_congelado_em)
    assert.equal(detalhe.materiais[0].custo_calculado, 5)
    assert.equal(detalhe.materiais[0].custo_real_calculado, 10)
    assert.deepEqual([detalhe.custo_real, detalhe.lucro_liquido], [28, 72])
    assert.deepEqual([dashboard.custosTotais, dashboard.lucroLiquido], [28, 72])
    assert.deepEqual([relatorio.custosPedidos, relatorio.lucroPedidos], [28, 72])
    assert.equal((await pedidos.getPedidosRecentes())[0].lucro_liquido, 72)
  }
  await conferir()
  db.exec('UPDATE filamentos SET preco_rolo = 200 WHERE id = 2')
  await conferir()
  db.exec('UPDATE tenants SET custo_hora_maquina = 30, potencia_impressora_w = 1500, tarifa_energia_kwh = 2 WHERE id = 2')
  await conferir()
})

test('cadastros e movimentos registram a empresa e o operador corretos', async t => {
  const f = base(t)
  const filamentos = f.operador.carregar('app/actions/filamentos.ts')
  assert.equal((await filamentos.salvarFilamento(null, {
    material: 'TPU', cor: 'Novo B', peso_rolo_gramas: 1000, preco_rolo: 90,
    estoque_gramas: 1000, estoque_minimo_gramas: 100, marca: null, fornecedor: null,
  })).success, true)
  const filamento = f.db.prepare("SELECT id,tenant_id,usuario_id FROM filamentos WHERE cor='Novo B'").get()
  assert.equal(filamento.tenant_id, 2)
  assert.equal(filamento.usuario_id, 11)
  assert.deepEqual(f.db.prepare('SELECT tenant_id,usuario_id FROM movimentos_estoque WHERE item_id=?').get(filamento.id), { tenant_id: 2, usuario_id: 11 })
  const clientes = f.operador.carregar('app/actions/clientes.ts')
  assert.equal((await clientes.salvarCliente({ id: null, nome: 'Novo cliente B', telefone: '', email: '', instagram: '', cidade: '', origem: 'Outro', tipoCliente: '', observacoes: '' })).success, true)
  assert.deepEqual(f.db.prepare("SELECT tenant_id,usuario_id FROM clientes WHERE nome='Novo cliente B'").get(), { tenant_id: 2, usuario_id: 11 })
  const agenda = f.operador.carregar('app/actions/agenda.ts')
  assert.equal((await agenda.criarLembreteAgenda({ tipo: 'Outro', titulo: 'Teste B', descricao: '', vencimento_em: '2026-12-01' })).success, true)
  assert.deepEqual(f.db.prepare("SELECT tenant_id,usuario_id FROM auditoria WHERE entidade='Agenda'").get(), { tenant_id: 2, usuario_id: 11 })
})

test('administrador B altera apenas a configuração B e operador não altera configuração', async t => {
  const f = base(t)
  const action = f.admin.carregar('app/actions/configuracoes.ts')
  const config = await action.getConfiguracoes()
  assert.equal(config.nome, 'Empresa B')
  assert.equal((await action.salvarConfiguracoes({ ...config, nome: 'B atualizado' })).success, true)
  assert.equal(f.db.prepare('SELECT nome FROM tenants WHERE id=1').get().nome, 'Salge 3D')
  assert.equal(f.db.prepare('SELECT nome FROM tenants WHERE id=2').get().nome, 'B atualizado')
  await assert.rejects(f.operador.carregar('app/actions/configuracoes.ts').salvarConfiguracoes(config), /FORBIDDEN/)
})

test('ações B recusam IDs da empresa A sem alterar ou arquivar seus registros', async t => {
  const f = base(t)
  const antes = f.db.prepare('SELECT * FROM filamentos WHERE id=1').get()
  const materiais = f.operador.carregar('app/actions/filamentos.ts')
  assert.equal((await materiais.salvarFilamento(1, { ...antes, cor: 'Tentativa cruzada' })).success, false)
  assert.equal((await materiais.deletarFilamento(1)).success, false)
  assert.deepEqual(f.db.prepare('SELECT * FROM filamentos WHERE id=1').get(), antes)
  const clientes = f.operador.carregar('app/actions/clientes.ts')
  assert.equal((await clientes.salvarCliente({ id: 1, nome: 'Tentativa cruzada', telefone: '', email: '', instagram: '', cidade: '', origem: '', tipoCliente: '', observacoes: '' })).success, false)
  assert.equal(f.db.prepare('SELECT nome FROM clientes WHERE id=1').get().nome, 'Cliente A')
})

test('expiração automática afeta somente orçamentos da sessão e registra quem acionou a consulta', async t => {
  const f = base(t)
  f.db.prepare("UPDATE pedidos SET orcamento_status='Enviado',validade_orcamento='2000-01-01'").run()
  await f.admin.carregar('app/actions/pedidos.ts').getPedidosRecentes()
  assert.equal(f.db.prepare('SELECT orcamento_status FROM pedidos WHERE id=1').get().orcamento_status, 'Enviado')
  assert.equal(f.db.prepare('SELECT orcamento_status FROM pedidos WHERE id=2').get().orcamento_status, 'Expirado')
  assert.deepEqual(f.db.prepare('SELECT tenant_id,usuario_id FROM historico_pedidos WHERE pedido_id=2').get(), { tenant_id: 2, usuario_id: 10 })
})
