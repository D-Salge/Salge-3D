// O dashboard e o fechamento usam a mesma data de faturamento e os mesmos custos.
export function vendasFinalizadasMes(db, empresa, mes = null) {
  return db.prepare(`SELECT
         COUNT(*) AS pedidos_finalizados,
         COALESCE(SUM(valor_total_cobrado), 0) AS faturamento_bruto,
         COALESCE(SUM(
           custo_filamento + custo_insumos + custo_energia +
           valor_reserva_maquina + taxa_operacional + custo_embalagem + frete_pago + taxas_comissoes + custo_extra_real +
           CASE WHEN atendimento_tipo = 'Estoque' THEN COALESCE(NULLIF(custo_produto_acabado_real, 0), custo_produto_acabado_estimado) ELSE 0 END
         ), 0) AS custos_totais
       FROM pedidos
       WHERE tenant_id = ?
         AND status = 'Finalizado'
         AND orcamento_status = 'Aprovado'
         AND strftime('%Y-%m', COALESCE(data_conclusao, data_pedido)) = COALESCE(?, strftime('%Y-%m', 'now'))`).get(empresa, mes)
}

const dataLoja = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'America/Sao_Paulo',
})

export function mesDaLoja(agora = new Date()) {
  return dataLoja.format(agora).slice(0, 7)
}

export function mesValido(mes) {
  return typeof mes === 'string' && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(mes)
}

export function mesAnterior(mes) {
  const [ano, numero] = mes.split('-').map(Number)
  return new Date(Date.UTC(ano, numero - 2, 1)).toISOString().slice(0, 7)
}

export function conferirMes(db, empresa, mes) {
  if (!mesValido(mes)) throw new ErroFechamentoMensal('Mês inválido.')
  const versoes = db.prepare(`SELECT versao, resumo_json, usuario_id, responsavel, criado_em, motivo
    FROM fechamentos_mensais WHERE tenant_id = ? AND mes = ? ORDER BY versao DESC`).all(empresa, mes)
    .map(({ resumo_json, ...registro }) => ({ ...registro, resumo: JSON.parse(resumo_json) }))
  const vendas = vendasFinalizadasMes(db, empresa, mes)
  const caixa = db.prepare(`SELECT
    (SELECT COALESCE(SUM(valor), 0) FROM recebimentos WHERE tenant_id = @empresa
      AND estornado_em IS NULL AND date(data_recebimento) <= @hoje
      AND strftime('%Y-%m', data_recebimento) = @mes) AS recebido,
    (SELECT COALESCE(SUM(valor), 0) FROM despesas WHERE tenant_id = @empresa
      AND estornada_em IS NULL AND date(pago_em) <= @hoje AND strftime('%Y-%m', pago_em) = @mes) AS pago,
    COUNT(*) AS linhas, COUNT(CASE WHEN status = 'Pendente' THEN 1 END) AS pendentes
    FROM extrato_lancamentos WHERE tenant_id = @empresa AND strftime('%Y-%m', data_lancamento) = @mes`)
    .get({ empresa, mes, hoje: dataLoja.format(new Date()) })
  // A configuração é única por empresa. O primeiro fechamento fixa a meta usada naquele mês.
  const meta = versoes[0]?.resumo.meta ?? centavos(db.prepare('SELECT meta_mensal FROM tenants WHERE id = ?').get(empresa).meta_mensal)
  const resumo = { pedidos: vendas.pedidos_finalizados, faturamento: centavos(vendas.faturamento_bruto),
    custos: centavos(vendas.custos_totais), meta, recebido: centavos(caixa.recebido), pago: centavos(caixa.pago),
    linhas: caixa.linhas, pendentes: caixa.pendentes }
  return { resumo, versoes }
}

export class ErroFechamentoMensal extends Error {}

function centavos(valor) {
  return Math.round((valor + Number.EPSILON) * 100)
}

// O servidor recalcula os totais com a escrita bloqueada antes de arquivar a versão.
export function fecharMes(db, sessao, mes, versaoVista, previaVista, motivo) {
  if (sessao?.perfil !== 'admin') throw new ErroFechamentoMensal('Somente administradores podem fechar o mês.')
  if (!mesValido(mes) || mes >= mesDaLoja()) throw new ErroFechamentoMensal('Escolha um mês já encerrado.')
  if (!Number.isSafeInteger(versaoVista) || versaoVista < 0 || typeof motivo !== 'string' || motivo.trim().length > 500) {
    throw new ErroFechamentoMensal('Revise os dados do fechamento.')
  }
  return db.transaction(() => {
    const { resumo, versoes } = conferirMes(db, sessao.tenantId, mes)
    const anterior = versoes[0]
    const json = JSON.stringify(resumo)
    if (anterior?.versao === versaoVista + 1 && anterior.usuario_id === sessao.usuarioId &&
        JSON.stringify(anterior.resumo) === previaVista && anterior.motivo === motivo.trim()) return anterior.versao
    if ((anterior?.versao ?? 0) !== versaoVista || json !== previaVista) throw new ErroFechamentoMensal('Os dados mudaram. Atualize a prévia e confira os valores.')
    if (resumo.pendentes) throw new ErroFechamentoMensal('Concilie ou classifique as linhas pendentes do extrato antes de fechar.')
    if (anterior && JSON.stringify(anterior.resumo) === json) throw new ErroFechamentoMensal('O fechamento já contém estes totais.')
    if (anterior && !motivo.trim()) throw new ErroFechamentoMensal('Informe o motivo da retificação.')
    const usuario = db.prepare('SELECT nome FROM usuarios WHERE id = ? AND tenant_id = ? AND ativo = 1 AND perfil = ?')
      .get(sessao.usuarioId, sessao.tenantId, 'admin')
    if (!usuario) throw new ErroFechamentoMensal('Somente administradores podem fechar o mês.')
    const versao = versaoVista + 1
    const result = db.prepare(`INSERT INTO fechamentos_mensais
      (tenant_id, mes, versao, usuario_id, responsavel, resumo_json, motivo) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(sessao.tenantId, mes, versao, sessao.usuarioId, usuario.nome, json, motivo.trim())
    db.prepare(`INSERT INTO auditoria (tenant_id, usuario_id, entidade, entidade_id, acao, descricao)
      VALUES (?, ?, 'Fechamento mensal', ?, ?, ?)`).run(sessao.tenantId, sessao.usuarioId, result.lastInsertRowid,
        anterior ? 'RETIFICAR' : 'FECHAR', mes + ' · versão ' + versao)
    return versao
  }).immediate()
}
