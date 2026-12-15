// Configuração, vínculos e cópias das imagens confirmadas pelo operador.
// It never changes production, stock, costs, payments or printer operational status.
export function listarConfiguracoesBambu(db, tenantId) {
  return db
    .prepare(
      `SELECT b.*, i.nome FROM impressoras_bambu b JOIN impressoras i
    ON i.id = b.impressora_id AND i.tenant_id = b.tenant_id
    WHERE b.tenant_id = ? AND b.ativo = 1 AND i.ativo = 1 ORDER BY i.nome`,
    )
    .all(tenantId);
}

export function salvarConfiguracaoBambu(db, tenantId, input) {
  return db
    .transaction(() => {
      if (
        !db
          .prepare(
            "SELECT id FROM impressoras WHERE id = ? AND tenant_id = ? AND ativo = 1",
          )
          .get(input.impressoraId, tenantId)
      )
        throw new Error("IMPRESSORA_NAO_ENCONTRADA");
      const duplicate = db
        .prepare(
          "SELECT impressora_id FROM impressoras_bambu WHERE tenant_id = ? AND serial = ? AND impressora_id != ?",
        )
        .get(tenantId, input.serial, input.impressoraId);
      if (duplicate) throw new Error("SERIAL_JA_VINCULADO");
      db.prepare(
        `INSERT INTO impressoras_bambu(tenant_id, impressora_id, host, serial, codigo_cifrado)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(tenant_id, impressora_id) DO UPDATE SET
      host=excluded.host, serial=excluded.serial, codigo_cifrado=excluded.codigo_cifrado, ativo=1,
      atualizado_em=strftime('%Y-%m-%dT%H:%M:%SZ','now')`,
      ).run(
        tenantId,
        input.impressoraId,
        input.host,
        input.serial,
        input.codigoCifrado,
      );
      db.prepare(
        "DELETE FROM impressoras_bambu_vinculos WHERE tenant_id = ? AND impressora_id = ?",
      ).run(tenantId, input.impressoraId);
    })
    .immediate();
}

export function opcoesLotesBambu(db, tenantId, impressoraId) {
  return db
    .prepare(
      `SELECT l.id, l.codigo, l.pedido_id AS pedidoId, p.nome_da_peca AS nome,
    l.placa_referencia AS referencia, p.numero_orcamento AS pedido
    FROM lotes_producao l JOIN pedidos p ON p.id = l.pedido_id AND p.tenant_id = l.tenant_id
    WHERE l.tenant_id = ? AND (l.impressora_id = ? OR l.impressora_id IS NULL)
    AND l.status IN ('Planejado','Imprimindo') AND p.orcamento_status = 'Aprovado'
    AND p.status NOT IN ('Finalizado','Cancelado') ORDER BY l.id DESC LIMIT 100`,
    )
    .all(tenantId, impressoraId);
}

// Apenas arquivos do pedido ou da mesma ficha técnica. A impressão fica
// vinculada ao ID daquela versão, mesmo se outro arquivo for enviado depois.
export function arquivos3mfDoLote(db, tenantId, loteId) {
  return db.prepare(`
    SELECT a.id, a.nome_original AS nome, a.versao
    FROM lotes_producao l
    JOIN pedidos p ON p.id = l.pedido_id AND p.tenant_id = l.tenant_id
    JOIN arquivos_producao a ON a.tenant_id = p.tenant_id AND (
      a.pedido_id = p.id OR (a.produto_id = p.produto_id AND a.produto_versao_id = p.produto_versao_id)
    )
    WHERE l.tenant_id = ? AND l.id = ? AND a.extensao = '.3mf' AND a.ativo = 1
    ORDER BY a.nome_original, a.id DESC
  `).all(tenantId, loteId);
}

export function vincularLoteBambu(db, tenantId, input) {
  return db
    .transaction(() => {
      const config = listarConfiguracoesBambu(db, tenantId).find(
        (c) => c.impressora_id === input.impressoraId,
      );
      if (!config) throw new Error("IMPRESSORA_NAO_ENCONTRADA");
      if (input.pedidoId != null) {
        if (input.loteId != null || input.previa || !db.prepare(`SELECT 1 FROM pedidos
          WHERE tenant_id=? AND id=? AND impressora_id=? AND status='Imprimindo'
          AND orcamento_status='Aprovado'`).get(tenantId, input.pedidoId, input.impressoraId))
          throw new Error("PEDIDO_INVALIDO");
      } else if (
        !opcoesLotesBambu(db, tenantId, input.impressoraId).some(
          (l) => l.id === input.loteId,
        )
      )
        throw new Error("LOTE_INVALIDO");
      const previa = input.previa;
      if (previa && (!Number.isInteger(previa.plate) || previa.plate < 1 || previa.plate > 9999 ||
          !arquivos3mfDoLote(db, tenantId, input.loteId).some(a => a.id === previa.arquivoId))) {
        throw new Error("PREVIA_INVALIDA");
      }
      db.prepare(
        `INSERT INTO impressoras_bambu_vinculos(tenant_id, impressora_id, lote_id, referencia_execucao, job_key, arquivo_3mf_id, numero_plate, pedido_id, tarefa)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(tenant_id, impressora_id) DO UPDATE SET
      pedido_id=excluded.pedido_id, tarefa=excluded.tarefa, capa_id=NULL,
      lote_id=excluded.lote_id, referencia_execucao=excluded.referencia_execucao, job_key=excluded.job_key,
      arquivo_3mf_id=excluded.arquivo_3mf_id, numero_plate=excluded.numero_plate,
      criado_em=strftime('%Y-%m-%dT%H:%M:%SZ','now')`,
      ).run(
        tenantId,
        input.impressoraId,
        input.loteId ?? null,
        input.referencia,
        input.jobKey,
        previa?.arquivoId ?? null,
        previa?.plate ?? null,
        input.pedidoId ?? null,
        input.tarefa ?? null,
      );
    })
    .immediate();
}

export function obterVinculoBambu(db, tenantId, impressoraId) {
  return (
    db
      .prepare(
        `SELECT v.lote_id AS loteId, v.referencia_execucao AS referencia, v.job_key AS jobKey,
    v.tarefa, v.capa_id AS capaId,
    v.arquivo_3mf_id AS arquivoId, v.numero_plate AS plate,
    COALESCE(l.codigo, '#' || p.id) AS codigo, p.nome_da_peca AS nome, p.id AS pedidoId, p.numero_orcamento AS pedido
    FROM impressoras_bambu_vinculos v LEFT JOIN lotes_producao l ON l.id = v.lote_id AND l.tenant_id = v.tenant_id
    JOIN pedidos p ON p.id = COALESCE(l.pedido_id,v.pedido_id) AND p.tenant_id = v.tenant_id
    WHERE v.tenant_id = ? AND v.impressora_id = ? AND p.status != 'Cancelado' AND p.orcamento_status='Aprovado'
    AND ((v.lote_id IS NULL AND p.impressora_id=v.impressora_id)
      OR (l.status != 'Cancelado' AND (l.impressora_id = v.impressora_id OR l.impressora_id IS NULL)))`,
      )
      .get(tenantId, impressoraId) ?? null
  );
}

// A cópia pertence ao pedido mesmo após a rotação das 20 imagens na nuvem.
export function salvarCapaVinculada(db, tenantId, impressoraId, vinculo, imagem) {
  if (!Buffer.isBuffer(imagem.png) || !imagem.png.length) return null;
  return db.transaction(() => {
    const atual = obterVinculoBambu(db, tenantId, impressoraId);
    if (!atual || atual.jobKey !== vinculo.jobKey || atual.pedidoId !== vinculo.pedidoId ||
        atual.loteId !== vinculo.loteId || atual.arquivoId !== vinculo.arquivoId || atual.plate !== vinculo.plate) return null;
    if (atual.capaId) return atual.capaId;
    const result = db.prepare(`INSERT INTO pedido_capas_bambu
      (tenant_id,pedido_id,produto_id,produto_versao_id,origem,plate,png)
      SELECT tenant_id,id,produto_id,produto_versao_id,?,?,? FROM pedidos WHERE tenant_id=? AND id=?`)
      .run(imagem.origem, imagem.plate, imagem.png, tenantId, atual.pedidoId);
    if (!result.changes) return null;
    db.prepare('UPDATE impressoras_bambu_vinculos SET capa_id=? WHERE tenant_id=? AND impressora_id=?')
      .run(result.lastInsertRowid, tenantId, impressoraId);
    return result.lastInsertRowid;
  }).immediate();
}
