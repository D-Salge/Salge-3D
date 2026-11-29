import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import Database from 'better-sqlite3'
import { applyMigrations } from '../lib/migrations.mjs'
import { fecharMes, conferirMes, mesAnterior, mesDaLoja } from '../lib/fechamento-mensal.mjs'

const mes = '2025-11'
const admin = { tenantId: 1, usuarioId: 1, perfil: 'admin' }

function base(t) {
  const db = new Database(':memory:')
  t.after(() => db.close())
  db.exec(readFileSync(new URL('../database/schema.sql', import.meta.url), 'utf8'))
  applyMigrations(db)
  db.prepare('UPDATE tenants SET meta_mensal = 500 WHERE id = 1').run()
  const cliente = db.prepare("INSERT INTO clientes(tenant_id,usuario_id,nome) VALUES(1,1,'Teste')").run().lastInsertRowid
  const pedido = db.prepare(`INSERT INTO pedidos(tenant_id,usuario_id,cliente_id,nome_da_peca,tempo_impressao_horas,
    quantidade,valor_total_cobrado,orcamento_status,status,data_pedido,data_conclusao)
    VALUES(1,1,?,'Teste',1,1,300,'Aprovado','Finalizado','2025-10-01','2025-11-15')`).run(cliente).lastInsertRowid
  const receber = db.prepare("INSERT INTO recebimentos(tenant_id,pedido_id,valor,data_recebimento,forma_pagamento) VALUES(1,?,?,?,'Pix')")
  receber.run(pedido, 75.15, '2025-10-15')
  receber.run(pedido, 224.85, '2025-11-20')
  db.prepare(`INSERT INTO despesas(tenant_id,usuario_id,descricao,valor,data_despesa,pago_em)
    VALUES(1,1,'Paga',10.99,'2025-10-01','2025-11-03'), (1,1,'Pendente',70,'2025-11-02',NULL)`).run()
  const previa = () => JSON.stringify(conferirMes(db, 1, mes).resumo)
  return { db, previa }
}

test('fechamento separa faturamento, caixa e competência da despesa e exclui estornos', t => {
  const { db } = base(t)
  const resumo = conferirMes(db, 1, mes).resumo
  assert.equal(resumo.faturamento, 30000)
  assert.equal(resumo.meta, 50000)
  assert.equal(resumo.recebido, 22485)
  assert.equal(resumo.pago, 1099)
  assert.equal(resumo.pedidos, 1)
  db.prepare("UPDATE recebimentos SET estornado_em = '2025-11-22' WHERE valor=224.85").run()
  db.prepare("UPDATE despesas SET estornada_em = '2025-11-22' WHERE pago_em IS NOT NULL").run()
  assert.equal(conferirMes(db, 1, mes).resumo.recebido, 0)
  assert.equal(conferirMes(db, 1, mes).resumo.pago, 0)
})

test('reenvio, prévia desatualizada e retificação preservam versões, autoria e meta original', t => {
  const { db, previa } = base(t)
  const primeira = previa()
  assert.equal(fecharMes(db, admin, mes, 0, primeira, ''), 1)
  assert.equal(fecharMes(db, admin, mes, 0, primeira, ''), 1)
  db.prepare('UPDATE tenants SET meta_mensal = 900 WHERE id=1').run()
  db.prepare('UPDATE despesas SET valor=20 WHERE pago_em IS NOT NULL').run()
  assert.throws(() => fecharMes(db, admin, mes, 1, primeira, 'Ajuste'), /dados mudaram/)
  assert.throws(() => fecharMes(db, admin, mes, 1, previa(), ' '), /motivo/)
  assert.equal(fecharMes(db, admin, mes, 1, previa(), 'Correção do pagamento'), 2)
  assert.throws(() => fecharMes(db, admin, mes, 2, previa(), 'Sem mudança'), /já contém/)
  const { versoes } = conferirMes(db, 1, mes)
  assert.deepEqual(versoes.map(v => [v.versao, v.resumo.meta, v.resumo.pago, v.usuario_id]),
    [[2, 50000, 2000, 1], [1, 50000, 1099, 1]])
  assert.equal(versoes[0].motivo, 'Correção do pagamento')
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM auditoria WHERE entidade='Fechamento mensal'").get().n, 2)
})

test('confere período, empresa, perfil e conciliação antes de gravar', t => {
  const { db, previa } = base(t)
  assert.equal(mesDaLoja(new Date('2026-12-01T02:59:59Z')), '2026-11')
  assert.equal(mesAnterior('2026-01'), '2025-12')
  for (const invalido of [mesDaLoja(), '2099-01', '2025-13']) {
    assert.throws(() => fecharMes(db, admin, invalido, 0, previa(), ''), /mês já encerrado/)
  }
  assert.throws(() => fecharMes(db, { ...admin, perfil: 'operador' }, mes, 0, previa(), ''), /administradores/)
  db.prepare("INSERT INTO tenants(id,nome) VALUES(2,'Empresa B')").run()
  const b = conferirMes(db, 2, mes)
  assert.equal(b.resumo.faturamento, 0)
  assert.equal(b.resumo.recebido, 0)
  assert.throws(() => fecharMes(db, { ...admin, tenantId: 2 }, mes, 0, JSON.stringify(b.resumo), ''), /administradores/)
  const imp = db.prepare(`INSERT INTO extrato_importacoes(tenant_id,usuario_id,nome_arquivo,hash_arquivo)
    VALUES(1,1,'teste','teste')`).run().lastInsertRowid
  db.prepare(`INSERT INTO extrato_lancamentos(tenant_id,importacao_id,data_lancamento,descricao,valor)
    VALUES(1,?,'2025-11-18','Teste',100)`).run(imp)
  assert.throws(() => fecharMes(db, admin, mes, 0, previa(), ''), /pendentes/)
  assert.deepEqual(conferirMes(db, 1, mes).versoes, [])
})
