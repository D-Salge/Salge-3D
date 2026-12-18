import assert from 'node:assert/strict'
import { executarTestesInterfaceHttp } from './ui-smoke-http.mjs'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import Database from 'better-sqlite3'
import JSZip from 'jszip'
import sharp from 'sharp'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const NEXT_BIN = join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next')
const TOKEN_VALIDO = 'a'.repeat(48)
const TOKEN_EXPIRADO = 'b'.repeat(48)
const TOKEN_REVOGADO = 'c'.repeat(48)
const TOKEN_SEM_VINCULO = 'd'.repeat(48)
const TOKEN_INEXISTENTE = 'e'.repeat(48)

function executarNode(args, cwd, { capturar = false, env = {} } = {}) {
  return new Promise((resolvePromise, reject) => {
    let saida = ''
    const processo = spawn(process.execPath, args, {
      cwd,
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', ...env },
      stdio: capturar ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    })
    if (capturar) {
      processo.stdout.on('data', (chunk) => { saida += chunk.toString() })
      processo.stderr.on('data', (chunk) => { saida += chunk.toString() })
    }
    processo.once('error', reject)
    processo.once('exit', (codigo) => {
      if (codigo === 0) resolvePromise({ processo, saida })
      else reject(new Error(`Comando falhou (${codigo}): node ${args.join(' ')}\n${saida}`))
    })
  })
}

async function portaLivre() {
  const servidor = createServer()
  servidor.listen(0, '127.0.0.1')
  await once(servidor, 'listening')
  const endereco = servidor.address()
  assert.ok(endereco && typeof endereco === 'object')
  await new Promise((resolvePromise) => servidor.close(resolvePromise))
  return endereco.port
}

function criarSessao(db, tenantId, usuarioId, marcador) {
  const token = marcador.repeat(64)
  const tokenHash = createHash('sha256').update(token).digest('hex')
  db.prepare(`
    INSERT INTO sessoes (tenant_id, usuario_id, token_hash, expira_em)
    VALUES (?, ?, ?, '2099-12-31T23:59:59Z')
  `).run(tenantId, usuarioId, tokenHash)
  return token
}

function prepararCenarios(db) {
  const administradorA = db.prepare('SELECT id, tenant_id FROM usuarios ORDER BY id LIMIT 1').get()
  assert.ok(administradorA)
  db.prepare(`UPDATE usuarios SET perfil = 'admin', ativo = 1 WHERE id = ?`).run(administradorA.id)

  const tenantB = Number(db.prepare(`INSERT INTO tenants (nome, plano) VALUES ('Empresa B', 'pro')`).run().lastInsertRowid)
  const inserirUsuario = db.prepare(`
    INSERT INTO usuarios (tenant_id, nome, email, senha_hash, perfil)
    VALUES (?, ?, ?, 'scrypt$teste', ?)
  `)
  const operadorA = Number(inserirUsuario.run(administradorA.tenant_id, 'Operador A', 'operador-a@teste.local', 'operador').lastInsertRowid)
  const visualizadorA = Number(inserirUsuario.run(administradorA.tenant_id, 'Visualizador A', 'visualizador-a@teste.local', 'visualizador').lastInsertRowid)
  const administradorB = Number(inserirUsuario.run(tenantB, 'Administrador B', 'admin-b@teste.local', 'admin').lastInsertRowid)

  const inserirCliente = db.prepare(`
    INSERT INTO clientes (tenant_id, usuario_id, nome, origem) VALUES (?, ?, ?, 'Outro')
  `)
  const clienteA = Number(inserirCliente.run(administradorA.tenant_id, administradorA.id, 'Cliente A').lastInsertRowid)
  const clienteB = Number(inserirCliente.run(tenantB, administradorB, 'Cliente B').lastInsertRowid)
  const inserirFilamento = db.prepare(`
    INSERT INTO filamentos (
      tenant_id, usuario_id, material, cor, peso_rolo_gramas, preco_rolo, estoque_gramas
    ) VALUES (?, ?, 'PLA', ?, 1000, 100, 1000)
  `)
  const filamentoA = Number(inserirFilamento.run(administradorA.tenant_id, administradorA.id, 'Preto').lastInsertRowid)
  const filamentoB = Number(inserirFilamento.run(tenantB, administradorB, 'Branco').lastInsertRowid)

  const inserirPedido = db.prepare(`
    INSERT INTO pedidos (
      tenant_id, usuario_id, cliente_id, nome_da_peca, tempo_impressao_horas,
      valor_total_cobrado, numero_orcamento, orcamento_status,
      validade_orcamento, vencimento_em, parcelas, quantidade, preco_unitario
    ) VALUES (?, ?, ?, ?, 1, ?, ?, 'Rascunho', '2099-12-31', '2030-01-10', 2, 2, ?)
  `)
  const novoPedido = (tenantId, usuarioId, clienteId, nome, numero, valor = 120) => Number(
    inserirPedido.run(tenantId, usuarioId, clienteId, nome, valor, numero, valor / 2).lastInsertRowid,
  )
  const pedidoPublico = novoPedido(administradorA.tenant_id, administradorA.id, clienteA, 'Peca Publica', 'ORC-A-001')
  const pedidoOperador = novoPedido(administradorA.tenant_id, operadorA, clienteA, 'Peca Operador', 'ORC-A-002')
  const pedidoAdministrador = novoPedido(administradorA.tenant_id, administradorA.id, clienteA, 'Peca Admin', 'ORC-A-003')
  db.prepare('INSERT INTO pedido_filamentos (pedido_id, filamento_id, peso_gasto_gramas) VALUES (?, ?, 20)')
    .run(pedidoAdministrador, filamentoA)
  const pedidoExpirado = novoPedido(administradorA.tenant_id, administradorA.id, clienteA, 'Peca Expirada', 'ORC-A-004')
  const pedidoRevogado = novoPedido(administradorA.tenant_id, administradorA.id, clienteA, 'Peca Revogada', 'ORC-A-005')
  const pedidoB = novoPedido(tenantB, administradorB, clienteB, 'Segredo Empresa B', 'ORC-B-001')

  const inserirLink = db.prepare(`
    INSERT INTO portal_links (tenant_id, usuario_id, pedido_id, token, expira_em, revogado_em)
    VALUES (?, ?, ?, ?, ?, ?)
  `)
  inserirLink.run(administradorA.tenant_id, administradorA.id, pedidoPublico, TOKEN_VALIDO, '2099-12-31T23:59:59Z', null)
  inserirLink.run(administradorA.tenant_id, administradorA.id, pedidoExpirado, TOKEN_EXPIRADO, '2000-01-01T00:00:00Z', null)
  inserirLink.run(administradorA.tenant_id, administradorA.id, pedidoRevogado, TOKEN_REVOGADO, '2099-12-31T23:59:59Z', '2026-01-01T00:00:00Z')
  // O esquema aceita FKs sem vínculo composto. A aplicação deve recusar este elo forjado.
  inserirLink.run(tenantB, administradorB, pedidoPublico, TOKEN_SEM_VINCULO, '2099-12-31T23:59:59Z', null)

  return {
    tenantA: administradorA.tenant_id,
    tenantB,
    administradorA: administradorA.id,
    operadorA,
    administradorB,
    clienteA,
    clienteB,
    filamentoA,
    filamentoB,
    pedidoPublico,
    pedidoOperador,
    pedidoAdministrador,
    pedidoB,
    sessoes: {
      adminA: criarSessao(db, administradorA.tenant_id, administradorA.id, '1'),
      operadorA: criarSessao(db, administradorA.tenant_id, operadorA, '2'),
      visualizadorA: criarSessao(db, administradorA.tenant_id, visualizadorA, '3'),
      adminB: criarSessao(db, tenantB, administradorB, '4'),
    },
  }
}

function idDaAction(manifesto, nome, arquivoAction = 'portal.ts') {
  const entrada = Object.entries(manifesto.node).find(([, valor]) => {
    const arquivo = valor.filename.replaceAll('\\', '/').replace(/^\.\//, '')
    return valor.exportedName === nome &&
      (arquivo === `app/actions/${arquivoAction}` || arquivo.endsWith(`/app/actions/${arquivoAction}`))
  })
  assert.ok(entrada, `Server Action ${nome} não encontrada no manifesto`)
  return entrada[0]
}

async function esperarServidor(baseUrl, processo, saidaServidor) {
  const limite = Date.now() + 30_000
  while (Date.now() < limite) {
    if (processo.exitCode !== null) throw new Error(`Servidor encerrou antes de iniciar.\n${saidaServidor()}`)
    try {
      const resposta = await fetch(`${baseUrl}/api/health`)
      if (resposta.ok) return
    } catch {}
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 150))
  }
  throw new Error(`Servidor não ficou pronto.\n${saidaServidor()}`)
}

async function encerrarServidor(processo) {
  if (!processo || processo.exitCode !== null) return
  const encerrado = once(processo, 'exit').then(() => true)
  processo.kill('SIGTERM')
  const saiu = await Promise.race([
    encerrado,
    new Promise((resolvePromise) => setTimeout(() => resolvePromise(false), 5_000)),
  ])
  if (!saiu && processo.exitCode === null) {
    const forcado = once(processo, 'exit')
    processo.kill('SIGKILL')
    await forcado
  }
}

async function executarTestesHttp(baseUrl, db, dados, actions) {
  const chamarAction = async (id, argumentos, tokenSessao) => {
    const resposta = await fetch(`${baseUrl}/portal/teste-de-autorizacao`, {
      method: 'POST',
      headers: {
        Accept: 'text/x-component',
        'Content-Type': 'text/plain;charset=UTF-8',
        'Next-Action': id,
        ...(tokenSessao ? { Cookie: `salge_session=${tokenSessao}` } : {}),
      },
      body: JSON.stringify(argumentos),
    })
    return { status: resposta.status, corpo: await resposta.text() }
  }
  const efeitosDaEmissao = () => ({
    links: db.prepare('SELECT COUNT(*) AS total FROM portal_links').get().total,
    auditorias: db.prepare('SELECT COUNT(*) AS total FROM auditoria').get().total,
  })

  const efeitosAntes = efeitosDaEmissao()
  const anonimo = await chamarAction(actions.gerar, [dados.pedidoPublico])
  assert.equal(anonimo.status, 200)
  assert.match(anonimo.corpo, /Fa[cç]a login/)
  assert.doesNotMatch(anonimo.corpo, new RegExp(TOKEN_VALIDO))
  assert.deepEqual(efeitosDaEmissao(), efeitosAntes)

  const visualizador = await chamarAction(actions.gerar, [dados.pedidoPublico], dados.sessoes.visualizadorA)
  assert.equal(visualizador.status, 200)
  assert.match(visualizador.corpo, /perfil n[aã]o permite/)
  assert.doesNotMatch(visualizador.corpo, new RegExp(TOKEN_VALIDO))
  assert.deepEqual(efeitosDaEmissao(), efeitosAntes)

  const recuperado = await chamarAction(actions.gerar, [dados.pedidoPublico], dados.sessoes.adminA)
  assert.equal(recuperado.status, 200)
  assert.match(recuperado.corpo, new RegExp(`/portal/${TOKEN_VALIDO}`))
  assert.deepEqual(efeitosDaEmissao(), efeitosAntes)

  const criadoOperador = await chamarAction(actions.gerar, [dados.pedidoOperador], dados.sessoes.operadorA)
  assert.equal(criadoOperador.status, 200)
  assert.match(criadoOperador.corpo, /Link seguro criado/)
  const linkOperador = db.prepare('SELECT * FROM portal_links WHERE pedido_id = ?').get(dados.pedidoOperador)
  assert.equal(linkOperador.tenant_id, dados.tenantA)
  assert.equal(linkOperador.usuario_id, dados.operadorA)
  const auditoriaOperador = db.prepare(`
    SELECT tenant_id, usuario_id FROM auditoria
    WHERE entidade = 'PortalCliente' AND entidade_id = ? AND acao = 'CRIAR_LINK'
  `).get(linkOperador.id)
  assert.deepEqual(auditoriaOperador, { tenant_id: dados.tenantA, usuario_id: dados.operadorA })

  const criadoAdmin = await chamarAction(actions.gerar, [dados.pedidoAdministrador], dados.sessoes.adminA)
  assert.equal(criadoAdmin.status, 200)
  assert.match(criadoAdmin.corpo, /Link seguro criado/)
  const linkAdmin = db.prepare('SELECT tenant_id, usuario_id FROM portal_links WHERE pedido_id = ?').get(dados.pedidoAdministrador)
  assert.deepEqual(linkAdmin, { tenant_id: dados.tenantA, usuario_id: dados.administradorA })

  const linksBAntes = db.prepare('SELECT COUNT(*) AS total FROM portal_links WHERE tenant_id = ?').get(dados.tenantB).total
  const cruzado = await chamarAction(actions.gerar, [dados.pedidoB], dados.sessoes.adminA)
  assert.equal(cruzado.status, 200)
  assert.match(cruzado.corpo, /Pedido n[aã]o encontrado/)
  assert.doesNotMatch(cruzado.corpo, /\/portal\/[a-f0-9]{48}/)
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM portal_links WHERE tenant_id = ?').get(dados.tenantB).total, linksBAntes)

  const proprioB = await chamarAction(actions.gerar, [dados.pedidoB], dados.sessoes.adminB)
  assert.equal(proprioB.status, 200)
  assert.match(proprioB.corpo, /Link seguro criado/)
  const linkB = db.prepare('SELECT tenant_id, usuario_id FROM portal_links WHERE pedido_id = ?').get(dados.pedidoB)
  assert.deepEqual(linkB, { tenant_id: dados.tenantB, usuario_id: dados.administradorB })

  const paginaValida = await fetch(`${baseUrl}/portal/${TOKEN_VALIDO}`)
  assert.equal(paginaValida.status, 200)
  assert.match(await paginaValida.text(), /Peca Publica/)
  assert.ok(db.prepare('SELECT visualizado_em FROM portal_links WHERE token = ?').get(TOKEN_VALIDO).visualizado_em)

  for (const token of [TOKEN_INEXISTENTE, TOKEN_EXPIRADO, TOKEN_REVOGADO, TOKEN_SEM_VINCULO]) {
    const pagina = await fetch(`${baseUrl}/portal/${token}`)
    assert.equal(pagina.status, 404, `token deveria ser recusado: ${token.charAt(0)}`)
    const resposta = await chamarAction(actions.responder, [token, 'Aprovado'])
    assert.equal(resposta.status, 200)
    assert.match(resposta.corpo, /expirou ou foi revogado/)
  }

  const respostaPublica = await chamarAction(actions.responder, [TOKEN_VALIDO, 'Aprovado'])
  assert.equal(respostaPublica.status, 200)
  assert.match(respostaPublica.corpo, /aprovado com sucesso/)
  const linkRespondido = db.prepare('SELECT tenant_id, resposta, respondido_em FROM portal_links WHERE token = ?').get(TOKEN_VALIDO)
  assert.equal(linkRespondido.tenant_id, dados.tenantA)
  assert.equal(linkRespondido.resposta, 'Aprovado')
  assert.ok(linkRespondido.respondido_em)
  assert.equal(db.prepare('SELECT orcamento_status FROM pedidos WHERE id = ? AND tenant_id = ?').get(dados.pedidoPublico, dados.tenantA).orcamento_status, 'Aprovado')
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM parcelas_receber WHERE pedido_id = ? AND tenant_id = ?').get(dados.pedidoPublico, dados.tenantA).total, 2)
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM auditoria WHERE acao = 'RESPOSTA_PORTAL'").get().total, 0)
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM historico_pedidos WHERE evento = 'Resposta pelo portal'").get().total, 0)
}

async function executarTestesPlates(baseUrl, db, dados, actions) {
  const chamarAction = async (id, argumentos, tokenSessao) => {
    const resposta = await fetch(`${baseUrl}/portal/teste-de-autorizacao`, {
      method: 'POST',
      headers: {
        Accept: 'text/x-component',
        'Content-Type': 'text/plain;charset=UTF-8',
        'Next-Action': id,
        ...(tokenSessao ? { Cookie: `salge_session=${tokenSessao}` } : {}),
      },
      body: JSON.stringify(argumentos),
    })
    return { status: resposta.status, corpo: await resposta.text() }
  }
  const payload = (sobrescritas = {}) => ({
    nome_da_peca: 'Kit por plates', cliente_id: dados.clienteA,
    tempo_impressao_horas: 0.01, quantidade: 23, tipo_pedido: 'B2C lote (4+)',
    materials: [{ filamento_id: dados.filamentoB, peso_gasto_gramas: 0.01 }],
    insumos: [], custo_embalagem: 0, desconto: 0, frete_cobrado: 0, frete_pago: 0,
    materiais_avulsos_por_unidade: 0, horas_trabalho_ativo: 0, setup_projeto: 0,
    margem_perdas: 0.1, modo_calculo: 'Plates', plates_quantidade_revisada: 23,
    plates: [
      { nome: 'Potes', quantidade_pecas: 23, repeticoes: 1, tempo_execucao_minutos: 180,
        filamentos: [{ filamento_id: dados.filamentoA, gramas_por_execucao: 220 }] },
      { nome: 'Tampas', quantidade_pecas: 23, repeticoes: 1, tempo_execucao_minutos: 90,
        filamentos: [{ filamento_id: dados.filamentoA, gramas_por_execucao: 80 }] },
    ],
    ...sobrescritas,
  })
  const contar = () => ({
    pedidos: db.prepare(`SELECT COUNT(*) AS total FROM pedidos WHERE nome_da_peca = 'Kit por plates'`).get().total,
    plates: db.prepare('SELECT COUNT(*) AS total FROM pedido_plates').get().total,
  })

  const antes = contar()
  const anonimo = await chamarAction(actions.criarPedido, [payload()])
  assert.equal(anonimo.status, 200)
  assert.deepEqual(contar(), antes)
  const visualizador = await chamarAction(actions.criarPedido, [payload()], dados.sessoes.visualizadorA)
  assert.equal(visualizador.status, 200)
  assert.deepEqual(contar(), antes)

  const cruzado = await chamarAction(actions.criarPedido, [payload({ cliente_id: dados.clienteB })], dados.sessoes.adminA)
  assert.equal(cruzado.status, 200)
  assert.deepEqual(contar(), antes)

  const criado = await chamarAction(actions.criarPedido, [payload()], dados.sessoes.operadorA)
  assert.equal(criado.status, 200)
  const pedido = db.prepare(`SELECT id, tenant_id, usuario_id, quantidade, tempo_impressao_horas,
    modo_calculo FROM pedidos WHERE nome_da_peca = 'Kit por plates' ORDER BY id DESC LIMIT 1`).get()
  assert.deepEqual({ ...pedido, tempo_impressao_horas: Number(pedido.tempo_impressao_horas.toFixed(2)) }, {
    id: pedido.id, tenant_id: dados.tenantA, usuario_id: dados.operadorA,
    quantidade: 23, tempo_impressao_horas: 4.5, modo_calculo: 'Plates',
  })
  assert.deepEqual(db.prepare(`SELECT filamento_id, peso_gasto_gramas FROM pedido_filamentos
    WHERE pedido_id = ?`).all(pedido.id), [{ filamento_id: dados.filamentoA, peso_gasto_gramas: 300 }])
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM pedido_plates WHERE pedido_id = ?').get(pedido.id).total, 2)
  assert.deepEqual(db.prepare(`SELECT tenant_id, usuario_id FROM auditoria
    WHERE entidade = 'Pedido' AND entidade_id = ? AND acao = 'CRIAR'`).get(pedido.id), {
    tenant_id: dados.tenantA, usuario_id: dados.operadorA,
  })

  const semRevisao = await chamarAction(actions.atualizarOrcamento, [pedido.id, payload({
    quantidade: 50, plates_quantidade_revisada: 23,
  })], dados.sessoes.operadorA)
  assert.equal(semRevisao.status, 200)
  assert.deepEqual(db.prepare('SELECT quantidade, tempo_impressao_horas FROM pedidos WHERE id = ?').get(pedido.id), {
    quantidade: 23, tempo_impressao_horas: 4.5,
  })

  const invalidoAntes = contar()
  const invalido = await chamarAction(actions.criarPedido, [payload({
    plates: [{ nome: 'Inválida', quantidade_pecas: 1, repeticoes: 1, tempo_execucao_minutos: 10,
      filamentos: [{ filamento_id: dados.filamentoB, gramas_por_execucao: 5 }] }],
  })], dados.sessoes.adminA)
  assert.equal(invalido.status, 200)
  assert.deepEqual(contar(), invalidoAntes)

  const editado = await chamarAction(actions.atualizarOrcamento, [pedido.id, payload({
    nome_da_peca: 'Kit por plates editado', quantidade: 50, plates_quantidade_revisada: 50,
    plates: [
      { nome: 'Potes', quantidade_pecas: 23, repeticoes: 2, tempo_execucao_minutos: 180,
        filamentos: [{ filamento_id: dados.filamentoA, gramas_por_execucao: 220 }] },
      { nome: 'Potes — parcial', quantidade_pecas: 4, repeticoes: 1, tempo_execucao_minutos: 57,
        filamentos: [{ filamento_id: dados.filamentoA, gramas_por_execucao: 51 }] },
    ],
  })], dados.sessoes.operadorA)
  assert.equal(editado.status, 200)
  assert.deepEqual(db.prepare('SELECT quantidade, tempo_impressao_horas FROM pedidos WHERE id = ?').get(pedido.id), {
    quantidade: 50, tempo_impressao_horas: 6.95,
  })
  assert.deepEqual(db.prepare('SELECT nome, repeticoes FROM pedido_plates WHERE pedido_id = ? ORDER BY ordem').all(pedido.id), [
    { nome: 'Potes', repeticoes: 2 }, { nome: 'Potes — parcial', repeticoes: 1 },
  ])

  const payloadAutomatico = (sobrescritas = {}) => payload({
    nome_da_peca: 'Kit automático', quantidade: 20,
    tempo_impressao_horas: 0.01,
    materials: [{ filamento_id: dados.filamentoB, peso_gasto_gramas: 0.01 }],
    plates_dimensionamento: 'Automatico', plates_quantidade_revisada: 1,
    plates: [
      { nome: 'Potes', quantidade_pecas: 14, capacidade_comercial: 14, repeticoes: 999,
        tempo_execucao_minutos: 1087,
        filamentos: [{ filamento_id: dados.filamentoA, gramas_por_execucao: 334.31 }] },
      { nome: 'Tampas', quantidade_pecas: 14, capacidade_comercial: 14, repeticoes: 999,
        tempo_execucao_minutos: 635,
        filamentos: [{ filamento_id: dados.filamentoA, gramas_por_execucao: 192.41 }] },
    ],
    ...sobrescritas,
  })
  const automaticosAntes = db.prepare(`SELECT COUNT(*) AS total FROM pedidos
    WHERE nome_da_peca = 'Kit automático'`).get().total
  assert.equal((await chamarAction(actions.criarPedido, [payloadAutomatico()], dados.sessoes.visualizadorA)).status, 200)
  assert.equal((await chamarAction(actions.criarPedido, [payloadAutomatico({ cliente_id: dados.clienteB })], dados.sessoes.adminA)).status, 200)
  assert.equal(db.prepare(`SELECT COUNT(*) AS total FROM pedidos
    WHERE nome_da_peca = 'Kit automático'`).get().total, automaticosAntes)
  const automatico = await chamarAction(actions.criarPedido, [payloadAutomatico()], dados.sessoes.operadorA)
  assert.equal(automatico.status, 200)
  const pedidoAutomatico = db.prepare(`SELECT id, tenant_id, usuario_id, quantidade,
    tempo_impressao_horas, modo_calculo, plates_dimensionamento
    FROM pedidos WHERE nome_da_peca = 'Kit automático'`).get()
  assert.equal(pedidoAutomatico.tenant_id, dados.tenantA)
  assert.equal(pedidoAutomatico.usuario_id, dados.operadorA)
  assert.equal(pedidoAutomatico.quantidade, 20)
  assert.equal(pedidoAutomatico.modo_calculo, 'Plates')
  assert.equal(pedidoAutomatico.plates_dimensionamento, 'Automatico')
  const segundosEsperados = (1087 + 635) * 60 + Math.round(1087 * 60 * 6 / 14) + Math.round(635 * 60 * 6 / 14)
  assert.ok(Math.abs(pedidoAutomatico.tempo_impressao_horas - segundosEsperados / 3600) < 1e-9)
  const materialAutomatico = db.prepare(`SELECT filamento_id, peso_gasto_gramas
    FROM pedido_filamentos WHERE pedido_id = ?`).get(pedidoAutomatico.id)
  assert.equal(materialAutomatico.filamento_id, dados.filamentoA)
  assert.ok(Math.abs(materialAutomatico.peso_gasto_gramas - (334.31 + 192.41) * 20 / 14) < 1e-9)
  assert.deepEqual(db.prepare(`SELECT capacidade_comercial, repeticoes
    FROM pedido_plates WHERE pedido_id = ? ORDER BY ordem`).all(pedidoAutomatico.id), [
    { capacidade_comercial: 14, repeticoes: 1 },
    { capacidade_comercial: 14, repeticoes: 1 },
  ])

  const automaticoTrinta = await chamarAction(actions.atualizarOrcamento, [pedidoAutomatico.id, payloadAutomatico({
    quantidade: 30,
  })], dados.sessoes.operadorA)
  assert.equal(automaticoTrinta.status, 200)
  assert.equal(db.prepare('SELECT quantidade, tempo_impressao_horas FROM pedidos WHERE id = ?')
    .get(pedidoAutomatico.id).tempo_impressao_horas, 61.5)
  assert.deepEqual(db.prepare('SELECT repeticoes FROM pedido_plates WHERE pedido_id = ? ORDER BY ordem')
    .all(pedidoAutomatico.id), [{ repeticoes: 1 }, { repeticoes: 1 }])

  const snapshotAutomatico = () => ({
    pedido: db.prepare(`SELECT quantidade, tempo_impressao_horas, modo_calculo, plates_dimensionamento
      FROM pedidos WHERE id = ?`).get(pedidoAutomatico.id),
    plates: db.prepare(`SELECT ordem, nome, repeticoes, capacidade_comercial,
      parcial_quantidade_comercial, parcial_tempo_segundos
      FROM pedido_plates WHERE pedido_id = ? ORDER BY ordem`).all(pedidoAutomatico.id),
    materiais: db.prepare(`SELECT filamento_id, peso_gasto_gramas
      FROM pedido_filamentos WHERE pedido_id = ? ORDER BY id`).all(pedidoAutomatico.id),
    auditoria: db.prepare(`SELECT COUNT(*) AS total FROM auditoria
      WHERE entidade = 'Pedido' AND entidade_id = ?`).get(pedidoAutomatico.id).total,
  })
  const antesDaTrocaManual = snapshotAutomatico()
  const manualSemRevisao = await chamarAction(actions.atualizarOrcamento, [pedidoAutomatico.id, payloadAutomatico({
    quantidade: 30, plates_dimensionamento: 'Manual', plates_quantidade_revisada: null,
  })], dados.sessoes.operadorA)
  assert.equal(manualSemRevisao.status, 200)
  assert.match(manualSemRevisao.corpo, /Revise as plates para a quantidade comercial informada/)
  assert.deepEqual(snapshotAutomatico(), antesDaTrocaManual)

  const automaticoVinte = await chamarAction(actions.atualizarOrcamento, [pedidoAutomatico.id, payloadAutomatico()], dados.sessoes.operadorA)
  assert.equal(automaticoVinte.status, 200)
  assert.deepEqual(db.prepare('SELECT quantidade, tempo_impressao_horas FROM pedidos WHERE id = ?')
    .get(pedidoAutomatico.id), { quantidade: 20, tempo_impressao_horas: 41 })
  const antesDaParcialInvalida = snapshotAutomatico()
  const referenciaComParcial = (sobrescritasParcial) => ({
    nome: 'Potes', quantidade_pecas: 14, capacidade_comercial: 14, repeticoes: 1,
    tempo_execucao_minutos: 1087, parcial_quantidade_comercial: 6,
    parcial_tempo_segundos: 1,
    filamentos: [{ filamento_id: dados.filamentoA, gramas_por_execucao: 334.31, gramas_parcial: 1 }],
    ...sobrescritasParcial,
  })
  for (const plateInvalida of [
    referenciaComParcial({ parcial_tempo_segundos: null }),
    referenciaComParcial({ filamentos: [{ filamento_id: dados.filamentoA, gramas_por_execucao: 334.31, gramas_parcial: 0 }] }),
  ]) {
    const tentativa = await chamarAction(actions.atualizarOrcamento, [pedidoAutomatico.id, payloadAutomatico({
      plates: [plateInvalida],
    })], dados.sessoes.operadorA)
    assert.equal(tentativa.status, 200)
    assert.match(tentativa.corpo, /Revise as refer.ncias, capacidades, tempos e filamentos das plates/)
    assert.deepEqual(snapshotAutomatico(), antesDaParcialInvalida)
  }

  const totalAntesManipulacao = db.prepare(`SELECT COUNT(*) AS total FROM pedidos
    WHERE nome_da_peca = 'Kit automático inválido'`).get().total
  const manipulado = await chamarAction(actions.criarPedido, [payloadAutomatico({
    nome_da_peca: 'Kit automático inválido',
    plates: [{
      nome: 'Potes', quantidade_pecas: 14, capacidade_comercial: 14, repeticoes: 1,
      tempo_execucao_minutos: 1087, parcial_quantidade_comercial: 2,
      parcial_tempo_segundos: 1,
      filamentos: [{ filamento_id: dados.filamentoA, gramas_por_execucao: 334.31, gramas_parcial: 1 }],
    }],
  })], dados.sessoes.operadorA)
  assert.equal(manipulado.status, 200)
  assert.equal(db.prepare(`SELECT COUNT(*) AS total FROM pedidos
    WHERE nome_da_peca = 'Kit automático inválido'`).get().total, totalAntesManipulacao)
}

async function executarTestesBambu(baseUrl, db, dados, actions) {
  const impressora = db.prepare('SELECT id FROM impressoras WHERE tenant_id = ? AND ativo = 1 LIMIT 1').get(dados.tenantA)
  assert.ok(impressora)
  const fakeCipher = 'FAKE_PRIVATE_ACCESS_CODE_MUST_NOT_LEAK'
  db.prepare(`INSERT INTO impressoras_bambu(tenant_id,impressora_id,host,serial,codigo_cifrado) VALUES(?,?,?,?,?)`)
    .run(dados.tenantA,impressora.id,'192.168.1.120','FAKEP2S000001',fakeCipher)
  const anonimo = await fetch(`${baseUrl}/api/impressoras/monitoramento`)
  assert.equal(anonimo.status,401)
  const capa = db.prepare(`INSERT INTO pedido_capas_bambu(tenant_id,pedido_id,origem,plate,png)
    VALUES(?,?,'cloud',1,?)`).run(dados.tenantA,dados.pedidoAdministrador,Buffer.from('miniatura')).lastInsertRowid
  const lerCapa = token => fetch(`${baseUrl}/api/impressoras/monitoramento?capaPedido=${capa}`,
    {headers: token ? { Cookie: `salge_session=${token}` } : {}})
  assert.equal((await lerCapa()).status,401)
  assert.equal((await lerCapa(dados.sessoes.adminB)).status,404)
  const cloudUrl = `${baseUrl}/api/impressoras/monitoramento?historico=`
  const cloudGet = (qual, token) => fetch(cloudUrl + qual, {headers: token ? { Cookie: `salge_session=${token}` } : {}})
  db.prepare("INSERT INTO bambu_cloud(tenant_id,conexao,token_cifrado) VALUES(?, 'sessaoTeste', 'segredoCloud')").run(dados.tenantA)
  const codigo = db.prepare(`INSERT INTO bambu_cloud_previas(tenant_id,impressora_id,tarefa,nome,plate,png)
    VALUES(?,?,'123','Caixa',1,?)`).run(dados.tenantA,impressora.id,Buffer.from('imagemTeste')).lastInsertRowid
  assert.equal((await cloudGet(codigo)).status,401)
  assert.equal((await cloudGet(codigo,dados.sessoes.adminB)).status,404)
  assert.deepEqual(await (await cloudGet('lista',dados.sessoes.adminB)).json(),[])
  assert.equal(await (await cloudGet(codigo,dados.sessoes.adminA)).text(),'imagemTeste')
  const sair = async token => fetch(`${baseUrl}/impressoras`, {method:'POST',headers:{
    Accept:'text/x-component','Content-Type':'text/plain;charset=UTF-8', Origin:baseUrl,
    'Next-Action':actions.cloud, Cookie:`salge_session=${token}`},body:JSON.stringify([{acao:'desconectar'}])})
  await sair(dados.sessoes.operadorA)
  assert.equal((await cloudGet(codigo,dados.sessoes.adminA)).status,200)
  const resposta = await sair(dados.sessoes.adminA)
  assert.doesNotMatch(await resposta.text(),/segredoCloud|sessaoTeste/)
  assert.equal((await cloudGet(codigo,dados.sessoes.adminA)).status,404)
  assert.equal(await (await lerCapa(dados.sessoes.adminA)).text(),'miniatura')
  db.prepare('DELETE FROM pedido_capas_bambu WHERE id=?').run(capa)
  const urlImagem = `${baseUrl}/api/impressoras/monitoramento?impressora=${impressora.id}&previa=00000000-0000-0000-0000-000000000000`
  assert.equal((await fetch(urlImagem)).status,401)
  for (const token of [dados.sessoes.adminA, dados.sessoes.adminB]) {
    const res = await fetch(urlImagem, {headers:{Cookie:`salge_session=${token}`}})
    assert.equal(res.status,404)
    assert.match(res.headers.get('cache-control'),/no-store/)
  }
  const consulta = async token => {
    const res = await fetch(`${baseUrl}/api/impressoras/monitoramento`, {headers:{Cookie:`salge_session=${token}`}})
    assert.equal(res.status,200);assert.match(res.headers.get('cache-control'),/no-store/)
    const text=await res.text()
    assert.doesNotMatch(text,/FAKE_PRIVATE_ACCESS_CODE|codigo_cifrado|password|accessCode|192\.168\.1\.120/)
    return JSON.parse(text)
  }
  const a = await consulta(dados.sessoes.adminA)
  assert.equal(a.impressoras.length,1);assert.equal(a.impressoras[0].dadosAtuais,false)
  assert.deepEqual((await consulta(dados.sessoes.adminB)).impressoras,[])
  assert.equal((await consulta(dados.sessoes.visualizadorA)).impressoras.length,1)
  const salvar = async (token, input) => {
    const res = await fetch(`${baseUrl}/impressoras`, {method:'POST',headers:{Accept:'text/x-component','Content-Type':'text/plain;charset=UTF-8','Next-Action':actions.salvarBambu,...(token?{Cookie:`salge_session=${token}`}:{})},body:JSON.stringify([input])})
    return {status:res.status,text:await res.text()}
  }
  const input={impressoraId:impressora.id,host:'192.168.1.120',serial:'FAKEP2S000001',accessCode:'TEST1234'}
  const before=db.prepare('SELECT * FROM impressoras_bambu').all()
  assert.equal((await salvar(null,input)).status,401)
  assert.match((await salvar(dados.sessoes.operadorA,input)).text,/perfil n.o permite/)
  assert.match((await salvar(dados.sessoes.adminB,input)).text,/Impressora n.o encontrada/)
  assert.match((await salvar(dados.sessoes.adminA,{...input,host:'169.254.169.254'})).text,/IPv4 local/)
  assert.deepEqual(db.prepare('SELECT * FROM impressoras_bambu').all(),before)
}

async function executarTestesPermissoesActions(baseUrl, db, dados, actions) {
  const conta = db.prepare('SELECT id, saldo_inicial FROM contas_financeiras WHERE tenant_id = ? LIMIT 1').get(dados.tenantA)
  assert.ok(conta)
  const enviarFormulario = async (token, saldo) => {
    // Exercise React's multipart action protocol. There is deliberately no
    // Next-Action header: the action itself must enforce the writable role.
    const form = new FormData()
    form.set('$ACTION_REF_0', '')
    form.set('$ACTION_0:0', JSON.stringify({ id: actions.atualizarSaldo, bound: '$@1' }))
    form.set('$ACTION_0:1', JSON.stringify([conta.id, saldo]))
    const res = await fetch(`${baseUrl}/financeiro`, {
      method: 'POST', redirect: 'manual', body: form,
      headers: { Origin: baseUrl, ...(token ? { Cookie: `salge_session=${token}` } : {}) },
    })
    await res.text()
    return res.status
  }
  const antes = db.prepare('SELECT COUNT(*) AS total FROM auditoria').get().total
  await enviarFormulario(dados.sessoes.visualizadorA, 888)
  assert.equal(db.prepare('SELECT saldo_inicial FROM contas_financeiras WHERE id = ?').get(conta.id).saldo_inicial, conta.saldo_inicial)
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM auditoria').get().total, antes)
  const anonimo = await enviarFormulario(null, 999)
  assert.ok([307, 401].includes(anonimo))
  assert.equal(db.prepare('SELECT saldo_inicial FROM contas_financeiras WHERE id = ?').get(conta.id).saldo_inicial, conta.saldo_inicial)

  // A positive control proves the form payload is valid and was not merely
  // ignored by the framework. The operator's real ID must reach the audit.
  assert.equal(await enviarFormulario(dados.sessoes.operadorA, 123.45), 200)
  assert.equal(db.prepare('SELECT saldo_inicial FROM contas_financeiras WHERE id = ?').get(conta.id).saldo_inicial, 123.45)
  assert.deepEqual(db.prepare(`SELECT tenant_id, usuario_id FROM auditoria
    WHERE entidade = 'ContaFinanceira' AND entidade_id = ? ORDER BY id DESC LIMIT 1`).get(conta.id), {
    tenant_id: dados.tenantA, usuario_id: dados.operadorA,
  })

  const marcadorA = 'MATERIAL_EMPRESA_A_CONFIDENCIAL'
  db.prepare('UPDATE filamentos SET cor = ? WHERE id = ?').run(marcadorA, dados.filamentoA)
  const listaB = await fetch(`${baseUrl}/filamentos`, { headers: { Cookie: `salge_session=${dados.sessoes.adminB}` } })
  assert.equal(listaB.status, 200)
  assert.doesNotMatch(await listaB.text(), new RegExp(marcadorA))
  const listaA = await fetch(`${baseUrl}/filamentos`, { headers: { Cookie: `salge_session=${dados.sessoes.adminA}` } })
  assert.match(await listaA.text(), new RegExp(marcadorA))

  const configA = db.prepare('SELECT nome FROM tenants WHERE id = ?').get(dados.tenantA).nome
  const configB = db.prepare('SELECT * FROM tenants WHERE id = ?').get(dados.tenantB)
  const configRes = await fetch(`${baseUrl}/configuracoes`, {
    method: 'POST', headers: {
      Accept: 'text/x-component', 'Content-Type': 'text/plain;charset=UTF-8',
      'Next-Action': actions.salvarConfiguracoes, Cookie: `salge_session=${dados.sessoes.adminB}`,
    }, body: JSON.stringify([{ ...configB, nome: 'Empresa B atualizada por HTTP' }]),
  })
  assert.equal(configRes.status, 200)
  assert.match(await configRes.text(), /Configuracoes salvas com sucesso/)
  assert.equal(db.prepare('SELECT nome FROM tenants WHERE id = ?').get(dados.tenantA).nome, configA)
  assert.equal(db.prepare('SELECT nome FROM tenants WHERE id = ?').get(dados.tenantB).nome, 'Empresa B atualizada por HTTP')
}

async function testarFotoCapa(baseUrl, dados, db, action, foto, id3mf) {
  const pedido = dados.pedidoAdministrador
  const { adminA, operadorA, visualizadorA, adminB } = dados.sessoes
  const headers = { Cookie: `salge_session=${adminA}` }
  const form = new FormData()
  form.set('arquivo', new Blob([foto], { type: 'image/png' }), 'montagem.png')
  const upload = await fetch(`${baseUrl}/api/pedidos/${pedido}/arquivos`, { method: 'POST', headers, body: form })
  assert.equal(upload.status, 200)
  const { id } = await upload.json()
  const caminho = `/api/arquivos/${id}/capa`
  const escolher = async (token, arquivo, alvo = pedido) => {
    const resposta = await fetch(`${baseUrl}/pedidos/${alvo}`, {
      method: 'POST', headers: { Accept: 'text/x-component', 'Content-Type': 'text/plain;charset=UTF-8',
        Origin: baseUrl, 'Next-Action': action, Cookie: `salge_session=${token}` },
      body: JSON.stringify([alvo, arquivo]),
    })
    await resposta.text()
  }
  const capas = () => db.prepare('SELECT pedido_id, arquivo_id FROM pedido_fotos_capa').all()
  await escolher(visualizadorA, id)
  await escolher(adminB, id)
  await escolher(adminA, id, dados.pedidoOperador)
  await escolher(adminA, id3mf)
  assert.deepEqual(capas(), [])
  await escolher(operadorA, id)
  assert.deepEqual(capas(), [{ pedido_id: pedido, arquivo_id: id }])
  for (const rota of [`/pedidos/${pedido}`, '/producao', '/pedidos']) {
    const html = await (await fetch(baseUrl + rota, { headers })).text()
    assert.ok(html.includes(`src="${caminho}"`), `Foto com cores originais em ${rota}`)
  }
  assert.equal((await fetch(baseUrl + caminho)).status, 401)
  assert.equal((await fetch(baseUrl + caminho, { headers: { Cookie: `salge_session=${adminB}` } })).status, 404)
  const imagem = await fetch(baseUrl + caminho, { headers })
  assert.equal(imagem.headers.get('content-type'), 'image/webp')
  const rgba = await sharp(Buffer.from(await imagem.arrayBuffer())).ensureAlpha().raw().toBuffer()
  assert.ok(rgba[3] === 0 && rgba[(24 * 48 + 24) * 4] > 220, 'Transparência e laranja preservados com PETG preto')
  await escolher(adminA, null)
  assert.deepEqual(capas(), [])
  await escolher(adminA, id)
  assert.equal(capas().length, 1)
  db.prepare('DELETE FROM arquivos_producao WHERE id = ?').run(id)
  assert.deepEqual(capas(), [])
  assert.equal((await fetch(baseUrl + caminho, { headers })).status, 404)
}

async function testarPrevia3mf(baseUrl, dados, db, actions) {
  const zip = new JSZip()
  const png = await sharp({ create: { width: 24, height: 16, channels: 3, background: '#f97316' } }).png().toBuffer()
  const mesa = await sharp({ create: { width: 48, height: 48, channels: 4, background: '#0000' } })
    .composite([{ input: png }]).png().toBuffer()
  zip.file('Metadata/plate_2.png', mesa)
  const form = new FormData()
  form.set('arquivo', new Blob([await zip.generateAsync({ type: 'nodebuffer' })]), 'vaso.3mf')
  const headers = { Cookie: `salge_session=${dados.sessoes.adminA}` }
  const upload = await fetch(`${baseUrl}/api/pedidos/${dados.pedidoAdministrador}/arquivos`, { method: 'POST', headers, body: form })
  assert.equal(upload.status, 200)
  const { id } = await upload.json()
  const url = `${baseUrl}/api/arquivos/${id}/previa`
  const pedido = await fetch(`${baseUrl}/pedidos/${dados.pedidoAdministrador}`, { headers })
  assert.equal(pedido.status, 200)
  const pagina = await pedido.text()
  const srcPreto = `src="/api/arquivos/${id}/previa?plate=capa&amp;cor=24262d"`
  assert.ok(pagina.includes(srcPreto), 'Prévia automática em preto no pedido')
  assert.ok(pagina.includes('Original do projeto'))
  const colorida = await fetch(url + '?plate=capa&cor=24262d', { headers })
  assert.equal(colorida.status, 200)
  const pixel = await sharp(Buffer.from(await colorida.arrayBuffer()))
    .extract({ left: 24, top: 24, width: 1, height: 1 }).raw().toBuffer()
  assert.deepEqual([...pixel], [36, 38, 45, 255])
  const producao = async () => {
    const resposta = await fetch(baseUrl + '/producao', { headers })
    assert.equal(resposta.status, 200)
    return resposta.text()
  }
  db.prepare("UPDATE pedidos SET orcamento_status='Aprovado', status='Imprimindo' WHERE id=?").run(dados.pedidoAdministrador)
  db.prepare("UPDATE filamentos SET material='PETG' WHERE id=?").run(dados.filamentoA)
  const kanban = await producao()
  assert.ok(kanban.includes('PETG Preto') && kanban.includes(srcPreto), 'Kanban e pedido exibem a mesma cor do 3MF')
  const capaId = db.prepare(`INSERT INTO pedido_capas_bambu(tenant_id,pedido_id,origem,plate,png)
    VALUES(?,?,'cloud',2,?)`).run(dados.tenantA, dados.pedidoAdministrador, mesa).lastInsertRowid
  const capaUrl = `/api/impressoras/monitoramento?capaPedido=${capaId}&enquadrar=1`
  const capaPreta = capaUrl + '&cor=24262d'
  assert.ok((await producao()).includes(`src="${capaPreta.replaceAll('&', '&amp;')}"`), 'Kanban mantém o preto com capa salva')
  await testarFotoCapa(baseUrl, dados, db, actions.foto, mesa, id)
  assert.ok((await producao()).includes(`src="${capaPreta.replaceAll('&', '&amp;')}"`), 'Exclusão da foto restaura a capa automática')
  const respostaCapa = await fetch(baseUrl + capaPreta, { headers })
  assert.equal(respostaCapa.status, 200)
  const pixels = await sharp(Buffer.from(await respostaCapa.arrayBuffer())).raw().toBuffer()
  assert.deepEqual([...pixels.subarray(0, 4)], [36, 38, 45, 255])
  assert.equal((await fetch(baseUrl + capaUrl + '&cor=invalida', { headers })).status, 400)
  db.prepare('DELETE FROM pedido_capas_bambu WHERE id=?').run(capaId)
  db.prepare("UPDATE filamentos SET cor='Desconhecida' WHERE id=?").run(dados.filamentoA)
  assert.ok((await producao()).includes(`src="/api/arquivos/${id}/previa?plate=capa"`), 'Cor desconhecida preserva a capa')
  db.prepare("UPDATE filamentos SET material='PLA', cor='Preto' WHERE id=?").run(dados.filamentoA)
  db.prepare("UPDATE pedidos SET orcamento_status='Rascunho', status='Fila' WHERE id=?").run(dados.pedidoAdministrador)
  assert.equal((await fetch(url + '?plate=2&cor=red', { headers })).status, 400)
  assert.equal((await fetch(url + '?plate=capa&cor=24262d', { headers: { Cookie: `salge_session=${dados.sessoes.adminB}` } })).status, 404)
  assert.equal((await fetch(url + '?plate=capa', { headers })).status, 200)
  assert.deepEqual(await (await fetch(url, { headers })).json(), { plates: [2] })
  const imagem = await fetch(url + '?plate=2', { headers })
  assert.equal(imagem.status, 200)
  assert.equal(imagem.headers.get('content-type'), 'image/png')
  assert.match(imagem.headers.get('cache-control'), /no-store/)
  assert.equal((await sharp(Buffer.from(await imagem.arrayBuffer())).metadata()).width, 48)
  const enquadrada = await fetch(url + '?plate=2&enquadrar=1', { headers })
  assert.equal(enquadrada.status, 200)
  const meta = await sharp(Buffer.from(await enquadrada.arrayBuffer())).metadata()
  assert.deepEqual([meta.width, meta.height], [24, 16])
  assert.equal((await fetch(url + '?plate=2&enquadrar=1', { headers: { Cookie: `salge_session=${dados.sessoes.adminB}` } })).status, 404)
  assert.equal((await fetch(url + '?plate=1', { headers })).status, 404)
  assert.equal((await fetch(url + '?plate=0', { headers })).status, 400)
  assert.equal((await fetch(url + '?plate=2')).status, 401)
  assert.equal((await fetch(url + '?plate=2', { headers: { Cookie: `salge_session=${dados.sessoes.adminB}` } })).status, 404)
  console.log('OK: envio, leitura e isolamento da prévia 3MF.')
}

let temporario
let servidor
let db
try {
  const raizTemporaria = process.env.SALGE_CI_TEMP_ROOT
    ? resolve(process.env.SALGE_CI_TEMP_ROOT)
    : tmpdir()
  await mkdir(raizTemporaria, { recursive: true })
  temporario = await mkdtemp(join(raizTemporaria, 'portal-security-'))
  const caminhoBanco = join(temporario, 'salge3d.sqlite')
  const ambienteTeste = { SALGE_DB_PATH: caminhoBanco }

  console.log(`Banco descartável: ${caminhoBanco}`)
  await executarNode([join(ROOT, 'scripts', 'init-db.mjs'), '--reset'], ROOT, { env: ambienteTeste })
  db = new Database(caminhoBanco)
  db.pragma('foreign_keys = ON')
  const dados = prepararCenarios(db)
  db.close()
  db = undefined

  await executarNode([NEXT_BIN, 'build', '--webpack'], ROOT, { env: ambienteTeste })
  const manifesto = JSON.parse(await readFile(join(ROOT, '.next', 'server', 'server-reference-manifest.json'), 'utf8'))
  const actions = {
    foto: idDaAction(manifesto, 'definirFotoCapa', 'arquivos-checklists.ts'),
    gerar: idDaAction(manifesto, 'gerarLinkPortal'),
    responder: idDaAction(manifesto, 'responderOrcamentoPortal'),
    criarPedido: idDaAction(manifesto, 'criarPedido', 'pedidos.ts'),
    atualizarOrcamento: idDaAction(manifesto, 'atualizarOrcamento', 'pedidos.ts'),
    salvarBambu: idDaAction(manifesto, 'salvarConexaoBambu', 'bambu.ts'),
      cloud: idDaAction(manifesto, 'gerenciarBambuCloud', 'bambu-cloud.ts'),
    atualizarSaldo: idDaAction(manifesto, 'atualizarSaldoInicial', 'contas-financeiras.ts'),
    salvarConfiguracoes: idDaAction(manifesto, 'salvarConfiguracoes', 'configuracoes.ts'),
  }

  const porta = await portaLivre()
  let saidaServidor = ''
  servidor = spawn(process.execPath, [NEXT_BIN, 'start', '-H', '127.0.0.1', '-p', String(porta)], {
    cwd: ROOT,
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: '1',
      AUTH_COOKIE_SECURE: 'false',
      ...ambienteTeste,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  servidor.stdout.on('data', (chunk) => { saidaServidor += chunk.toString() })
  servidor.stderr.on('data', (chunk) => { saidaServidor += chunk.toString() })
  const baseUrl = `http://127.0.0.1:${porta}`
  await esperarServidor(baseUrl, servidor, () => saidaServidor)
  db = new Database(caminhoBanco)
  db.pragma('foreign_keys = ON')
  await testarPrevia3mf(baseUrl, dados, db, actions)
  await executarTestesInterfaceHttp(baseUrl, dados.sessoes.adminA)
  await executarTestesHttp(baseUrl, db, dados, actions)
  await executarTestesPlates(baseUrl, db, dados, actions)
  await executarTestesBambu(baseUrl, db, dados, actions)
  await executarTestesPermissoesActions(baseUrl, db, dados, actions)
  console.log('OK: autorização (incluindo formulário multipart), autoria, isolamento entre empresas, portal público e orçamento por plates validados por HTTP.')
} finally {
  if (db) db.close()
  await encerrarServidor(servidor)
  if (temporario) await rm(temporario, { recursive: true, force: true })
}
