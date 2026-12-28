/**
 * Migrações incrementais do banco do Salge 3D.
 *
 * Mantemos as alterações aqui para que instalações existentes recebam novas
 * colunas sem precisar apagar o banco. Cada migração roda uma única vez.
 */

export const migrations = [
  {
    version: 1,
    name: 'operacao_erp_completa',
    sql: `
      CREATE TABLE IF NOT EXISTS impressoras (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        nome TEXT NOT NULL,
        modelo TEXT,
        potencia_w REAL NOT NULL DEFAULT 300 CHECK (potencia_w >= 0),
        custo_hora REAL NOT NULL DEFAULT 0 CHECK (custo_hora >= 0),
        status TEXT NOT NULL DEFAULT 'Disponivel'
          CHECK (status IN ('Disponivel', 'Em uso', 'Manutencao', 'Inativa')),
        ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_impressoras_tenant ON impressoras (tenant_id, ativo);

      INSERT INTO impressoras (tenant_id, nome, modelo, potencia_w)
      SELECT 1, 'P2S', 'Bambu Lab P2S', 350
      WHERE EXISTS (SELECT 1 FROM tenants WHERE id = 1)
        AND NOT EXISTS (SELECT 1 FROM impressoras WHERE tenant_id = 1 AND nome = 'P2S');

      INSERT INTO impressoras (tenant_id, nome, modelo, potencia_w)
      SELECT 1, 'A1 Mini', 'Bambu Lab A1 Mini', 150
      WHERE EXISTS (SELECT 1 FROM tenants WHERE id = 1)
        AND NOT EXISTS (SELECT 1 FROM impressoras WHERE tenant_id = 1 AND nome = 'A1 Mini');

      ALTER TABLE pedidos ADD COLUMN numero_orcamento TEXT;
      ALTER TABLE pedidos ADD COLUMN orcamento_status TEXT NOT NULL DEFAULT 'Aprovado'
        CHECK (orcamento_status IN ('Rascunho', 'Enviado', 'Aprovado', 'Recusado', 'Expirado'));
      ALTER TABLE pedidos ADD COLUMN validade_orcamento TEXT;
      ALTER TABLE pedidos ADD COLUMN vencimento_em TEXT;
      ALTER TABLE pedidos ADD COLUMN parcelas INTEGER NOT NULL DEFAULT 1 CHECK (parcelas BETWEEN 1 AND 120);
      ALTER TABLE pedidos ADD COLUMN condicao_pagamento TEXT;
      ALTER TABLE pedidos ADD COLUMN impressora_id INTEGER REFERENCES impressoras (id) ON UPDATE CASCADE ON DELETE SET NULL;
      ALTER TABLE pedidos ADD COLUMN inicio_previsto TEXT;
      ALTER TABLE pedidos ADD COLUMN fim_previsto TEXT;
      ALTER TABLE pedidos ADD COLUMN tempo_real_horas REAL CHECK (tempo_real_horas IS NULL OR tempo_real_horas >= 0);
      ALTER TABLE pedidos ADD COLUMN custo_extra_real REAL NOT NULL DEFAULT 0 CHECK (custo_extra_real >= 0);
      ALTER TABLE pedidos ADD COLUMN falhas_impressao INTEGER NOT NULL DEFAULT 0 CHECK (falhas_impressao >= 0);

      UPDATE pedidos
      SET numero_orcamento = 'ORC-' || strftime('%Y', data_pedido) || '-' || printf('%06d', id)
      WHERE numero_orcamento IS NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_pedidos_numero_orcamento
        ON pedidos (tenant_id, numero_orcamento);
      CREATE INDEX IF NOT EXISTS idx_pedidos_orcamento_status
        ON pedidos (tenant_id, orcamento_status);
      CREATE INDEX IF NOT EXISTS idx_pedidos_impressora
        ON pedidos (tenant_id, impressora_id, inicio_previsto);

      ALTER TABLE pedido_filamentos ADD COLUMN consumo_real_gramas REAL
        CHECK (consumo_real_gramas IS NULL OR consumo_real_gramas >= 0);
      ALTER TABLE pedido_insumos ADD COLUMN consumo_real REAL
        CHECK (consumo_real IS NULL OR consumo_real >= 0);

      ALTER TABLE recebimentos ADD COLUMN estornado_em TEXT;
      ALTER TABLE recebimentos ADD COLUMN estorno_motivo TEXT;
      ALTER TABLE despesas ADD COLUMN estornada_em TEXT;
      ALTER TABLE despesas ADD COLUMN estorno_motivo TEXT;

      CREATE TABLE IF NOT EXISTS movimentos_estoque (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        tipo_item TEXT NOT NULL CHECK (tipo_item IN ('Filamento', 'Insumo')),
        item_id INTEGER NOT NULL,
        pedido_id INTEGER,
        tipo TEXT NOT NULL CHECK (tipo IN ('Entrada', 'Saida', 'Ajuste', 'Reversao')),
        quantidade REAL NOT NULL CHECK (quantidade > 0),
        saldo_anterior REAL NOT NULL,
        saldo_posterior REAL NOT NULL,
        motivo TEXT NOT NULL,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_movimentos_estoque_item
        ON movimentos_estoque (tenant_id, tipo_item, item_id, criado_em);
      CREATE INDEX IF NOT EXISTS idx_movimentos_estoque_pedido
        ON movimentos_estoque (pedido_id);

      CREATE TABLE IF NOT EXISTS historico_pedidos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        pedido_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        evento TEXT NOT NULL,
        descricao TEXT NOT NULL,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_historico_pedido
        ON historico_pedidos (pedido_id, criado_em DESC);

      CREATE TABLE IF NOT EXISTS anexos_pedido (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        pedido_id INTEGER NOT NULL,
        nome TEXT NOT NULL,
        url TEXT NOT NULL,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_anexos_pedido ON anexos_pedido (pedido_id);

      CREATE TRIGGER IF NOT EXISTS trg_impressoras_atualizado_em
      AFTER UPDATE ON impressoras FOR EACH ROW BEGIN
        UPDATE impressoras SET atualizado_em = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = OLD.id;
      END;
    `,
  },
  {
    version: 2,
    name: 'controle_avancado_estoque_financeiro_auditoria',
    sql: `
      ALTER TABLE filamentos ADD COLUMN estoque_minimo_gramas REAL NOT NULL DEFAULT 150
        CHECK (estoque_minimo_gramas >= 0);
      ALTER TABLE movimentos_estoque ADD COLUMN lote_filamento_id INTEGER
        REFERENCES lotes_filamento (id) ON UPDATE CASCADE ON DELETE SET NULL;

      CREATE TABLE IF NOT EXISTS lotes_filamento (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        filamento_id INTEGER NOT NULL,
        codigo TEXT NOT NULL,
        peso_inicial_gramas REAL NOT NULL CHECK (peso_inicial_gramas > 0),
        saldo_gramas REAL NOT NULL CHECK (saldo_gramas >= 0),
        preco_compra REAL NOT NULL DEFAULT 0 CHECK (preco_compra >= 0),
        aberto_em TEXT,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
        UNIQUE (tenant_id, codigo),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (filamento_id) REFERENCES filamentos (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_lotes_filamento_saldo
        ON lotes_filamento (tenant_id, filamento_id, ativo, saldo_gramas, criado_em);

      INSERT INTO lotes_filamento (
        tenant_id, filamento_id, codigo, peso_inicial_gramas, saldo_gramas,
        preco_compra, aberto_em
      )
      SELECT f.tenant_id, f.id, 'MIG-' || printf('%06d', f.id),
        MAX(COALESCE(f.estoque_gramas, f.peso_rolo_gramas), f.peso_rolo_gramas),
        COALESCE(f.estoque_gramas, f.peso_rolo_gramas), f.preco_rolo,
        substr(f.criado_em, 1, 10)
      FROM filamentos f
      WHERE COALESCE(f.estoque_gramas, f.peso_rolo_gramas) > 0
        AND NOT EXISTS (
          SELECT 1 FROM lotes_filamento l
          WHERE l.tenant_id = f.tenant_id AND l.filamento_id = f.id
        );

      CREATE TABLE IF NOT EXISTS parcelas_receber (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        pedido_id INTEGER NOT NULL,
        numero INTEGER NOT NULL CHECK (numero > 0),
        valor REAL NOT NULL CHECK (valor >= 0),
        vencimento_em TEXT NOT NULL,
        observacao TEXT,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        cancelada_em TEXT,
        UNIQUE (pedido_id, numero),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_parcelas_receber_vencimento
        ON parcelas_receber (tenant_id, vencimento_em, cancelada_em);

      CREATE TABLE IF NOT EXISTS recebimento_alocacoes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        recebimento_id INTEGER NOT NULL,
        parcela_id INTEGER NOT NULL,
        valor REAL NOT NULL CHECK (valor > 0),
        UNIQUE (recebimento_id, parcela_id),
        FOREIGN KEY (recebimento_id) REFERENCES recebimentos (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (parcela_id) REFERENCES parcelas_receber (id) ON UPDATE CASCADE ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_recebimento_alocacoes_parcela
        ON recebimento_alocacoes (parcela_id);

      WITH RECURSIVE numeros(n) AS (
        SELECT 1
        UNION ALL
        SELECT n + 1 FROM numeros WHERE n < 120
      )
      INSERT INTO parcelas_receber (tenant_id, pedido_id, numero, valor, vencimento_em)
      SELECT p.tenant_id, p.id, numeros.n,
        CASE
          WHEN numeros.n = p.parcelas THEN
            ROUND(p.valor_total_cobrado - ROUND(p.valor_total_cobrado / p.parcelas, 2) * (p.parcelas - 1), 2)
          ELSE ROUND(p.valor_total_cobrado / p.parcelas, 2)
        END,
        date(
          COALESCE(p.vencimento_em, substr(p.data_pedido, 1, 10)),
          printf('+%d months', numeros.n - 1)
        )
      FROM pedidos p
      JOIN numeros ON numeros.n <= p.parcelas
      WHERE p.orcamento_status = 'Aprovado'
        AND NOT EXISTS (SELECT 1 FROM parcelas_receber pr WHERE pr.pedido_id = p.id);

      INSERT INTO recebimento_alocacoes (recebimento_id, parcela_id, valor)
      SELECT r.id, pr.id, MIN(r.valor, pr.valor)
      FROM recebimentos r
      JOIN parcelas_receber pr ON pr.pedido_id = r.pedido_id AND pr.numero = 1
      WHERE r.estornado_em IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM recebimento_alocacoes ra WHERE ra.recebimento_id = r.id
        );

      ALTER TABLE despesas ADD COLUMN competencia_em TEXT;
      ALTER TABLE despesas ADD COLUMN vencimento_em TEXT;
      ALTER TABLE despesas ADD COLUMN pago_em TEXT;
      UPDATE despesas
      SET competencia_em = substr(data_despesa, 1, 10),
          vencimento_em = substr(data_despesa, 1, 10),
          pago_em = substr(data_despesa, 1, 10)
      WHERE competencia_em IS NULL;

      CREATE TABLE IF NOT EXISTS auditoria (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        entidade TEXT NOT NULL,
        entidade_id INTEGER,
        acao TEXT NOT NULL,
        descricao TEXT NOT NULL,
        dados_json TEXT,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_auditoria_entidade
        ON auditoria (tenant_id, entidade, entidade_id, criado_em DESC);

      CREATE TRIGGER IF NOT EXISTS trg_lotes_filamento_atualizado_em
      AFTER UPDATE ON lotes_filamento FOR EACH ROW BEGIN
        UPDATE lotes_filamento
        SET atualizado_em = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        WHERE id = OLD.id;
      END;
    `,
  },
  {
    version: 3,
    name: 'importacao_planilha_com_rastreabilidade',
    sql: `
      ALTER TABLE tenants ADD COLUMN saldo_inicial_caixa REAL NOT NULL DEFAULT 0;
      ALTER TABLE tenants ADD COLUMN margem_perdas_padrao REAL NOT NULL DEFAULT 0.10
        CHECK (margem_perdas_padrao BETWEEN 0 AND 1);
      ALTER TABLE tenants ADD COLUMN taxa_venda_padrao REAL NOT NULL DEFAULT 0
        CHECK (taxa_venda_padrao BETWEEN 0 AND 1);
      ALTER TABLE tenants ADD COLUMN valor_hora_trabalho REAL NOT NULL DEFAULT 0
        CHECK (valor_hora_trabalho >= 0);
      ALTER TABLE tenants ADD COLUMN fator_b2c_personalizado REAL NOT NULL DEFAULT 2
        CHECK (fator_b2c_personalizado > 0);
      ALTER TABLE tenants ADD COLUMN fator_b2c_lote REAL NOT NULL DEFAULT 1.7
        CHECK (fator_b2c_lote > 0);
      ALTER TABLE tenants ADD COLUMN fator_b2b_piloto REAL NOT NULL DEFAULT 1.8
        CHECK (fator_b2b_piloto > 0);
      ALTER TABLE tenants ADD COLUMN fator_b2b_recorrente REAL NOT NULL DEFAULT 1.5
        CHECK (fator_b2b_recorrente > 0);
      ALTER TABLE tenants ADD COLUMN pedido_minimo_b2b REAL NOT NULL DEFAULT 0
        CHECK (pedido_minimo_b2b >= 0);

      ALTER TABLE clientes ADD COLUMN codigo_externo TEXT;
      ALTER TABLE clientes ADD COLUMN tipo_cliente TEXT;
      ALTER TABLE clientes ADD COLUMN data_cadastro_origem TEXT;
      ALTER TABLE clientes ADD COLUMN ultimo_contato TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_clientes_codigo_externo
        ON clientes (tenant_id, codigo_externo) WHERE codigo_externo IS NOT NULL;

      ALTER TABLE lotes_filamento ADD COLUMN fornecedor TEXT;
      ALTER TABLE lotes_filamento ADD COLUMN comprado_em TEXT;
      ALTER TABLE lotes_filamento ADD COLUMN status_origem TEXT;
      ALTER TABLE lotes_filamento ADD COLUMN observacoes TEXT;
      ALTER TABLE pedido_filamentos ADD COLUMN lote_filamento_id INTEGER
        REFERENCES lotes_filamento (id) ON UPDATE CASCADE ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_pf_lote ON pedido_filamentos (lote_filamento_id);

      ALTER TABLE insumos ADD COLUMN codigo_externo TEXT;
      ALTER TABLE insumos ADD COLUMN categoria TEXT;
      ALTER TABLE insumos ADD COLUMN quantidade_inicial REAL;
      ALTER TABLE insumos ADD COLUMN valor_total_pago REAL;
      ALTER TABLE insumos ADD COLUMN comprado_em TEXT;
      ALTER TABLE insumos ADD COLUMN status_origem TEXT;
      ALTER TABLE insumos ADD COLUMN fornecedor TEXT;
      ALTER TABLE insumos ADD COLUMN observacoes_origem TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_insumos_codigo_externo
        ON insumos (tenant_id, codigo_externo) WHERE codigo_externo IS NOT NULL;

      ALTER TABLE pedidos ADD COLUMN codigo_externo TEXT;
      ALTER TABLE pedidos ADD COLUMN status_origem TEXT;
      ALTER TABLE pedidos ADD COLUMN tipo_venda TEXT;
      ALTER TABLE pedidos ADD COLUMN categoria_origem TEXT;
      ALTER TABLE pedidos ADD COLUMN quantidade REAL NOT NULL DEFAULT 1 CHECK (quantidade > 0);
      ALTER TABLE pedidos ADD COLUMN preco_unitario REAL;
      ALTER TABLE pedidos ADD COLUMN canal TEXT;
      ALTER TABLE pedidos ADD COLUMN taxas_comissoes REAL NOT NULL DEFAULT 0;
      ALTER TABLE pedidos ADD COLUMN custo_total_origem REAL;
      ALTER TABLE pedidos ADD COLUMN lucro_estimado_origem REAL;
      ALTER TABLE pedidos ADD COLUMN margem_origem REAL;
      ALTER TABLE pedidos ADD COLUMN situacao_financeira_origem TEXT;
      ALTER TABLE pedidos ADD COLUMN tempo_impressao_informado INTEGER NOT NULL DEFAULT 1
        CHECK (tempo_impressao_informado IN (0, 1));
      CREATE UNIQUE INDEX IF NOT EXISTS idx_pedidos_codigo_externo
        ON pedidos (tenant_id, codigo_externo) WHERE codigo_externo IS NOT NULL;

      ALTER TABLE recebimentos ADD COLUMN codigo_externo TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_recebimentos_codigo_externo
        ON recebimentos (tenant_id, codigo_externo) WHERE codigo_externo IS NOT NULL;

      ALTER TABLE despesas ADD COLUMN codigo_externo TEXT;
      ALTER TABLE despesas ADD COLUMN fornecedor TEXT;
      ALTER TABLE despesas ADD COLUMN tipo_origem TEXT;
      ALTER TABLE despesas ADD COLUMN forma_pagamento_origem TEXT;
      ALTER TABLE despesas ADD COLUMN status_origem TEXT;
      ALTER TABLE despesas ADD COLUMN pedido_id INTEGER
        REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE SET NULL;
      ALTER TABLE despesas ADD COLUMN observacoes_origem TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_despesas_codigo_externo
        ON despesas (tenant_id, codigo_externo) WHERE codigo_externo IS NOT NULL;

      ALTER TABLE fluxo_capital ADD COLUMN codigo_externo TEXT;
      ALTER TABLE fluxo_capital ADD COLUMN afeta_caixa INTEGER NOT NULL DEFAULT 1
        CHECK (afeta_caixa IN (0, 1));
      ALTER TABLE fluxo_capital ADD COLUMN forma_origem_destino TEXT;
      ALTER TABLE fluxo_capital ADD COLUMN observacoes TEXT;
      ALTER TABLE fluxo_capital ADD COLUMN pedido_id INTEGER
        REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE SET NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_fluxo_codigo_externo
        ON fluxo_capital (tenant_id, codigo_externo) WHERE codigo_externo IS NOT NULL;

      CREATE TABLE IF NOT EXISTS importacoes_planilha (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        nome_arquivo TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        arquivo_original BLOB NOT NULL,
        status TEXT NOT NULL DEFAULT 'Pendente'
          CHECK (status IN ('Pendente', 'Importando', 'Concluida', 'Falhou')),
        relatorio_json TEXT NOT NULL,
        erro TEXT,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        concluido_em TEXT,
        UNIQUE (tenant_id, sha256),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_importacoes_planilha_status
        ON importacoes_planilha (tenant_id, status, criado_em DESC);

      CREATE TABLE IF NOT EXISTS importacao_linhas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        importacao_id INTEGER NOT NULL,
        aba TEXT NOT NULL,
        linha INTEGER NOT NULL,
        codigo_externo TEXT,
        entidade TEXT,
        entidade_id INTEGER,
        dados_json TEXT NOT NULL,
        UNIQUE (importacao_id, aba, linha),
        FOREIGN KEY (importacao_id) REFERENCES importacoes_planilha (id) ON UPDATE CASCADE ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_importacao_linhas_entidade
        ON importacao_linhas (importacao_id, entidade, entidade_id);
    `,
  },
  {
    version: 4,
    name: 'parcelamento_contas_pagar',
    sql: `
      ALTER TABLE despesas ADD COLUMN grupo_parcelamento TEXT;
      ALTER TABLE despesas ADD COLUMN numero_parcela INTEGER NOT NULL DEFAULT 1
        CHECK (numero_parcela > 0);
      ALTER TABLE despesas ADD COLUMN total_parcelas INTEGER NOT NULL DEFAULT 1
        CHECK (total_parcelas BETWEEN 1 AND 120);
      ALTER TABLE despesas ADD COLUMN forma_pagamento TEXT;

      CREATE INDEX IF NOT EXISTS idx_despesas_parcelamento
        ON despesas (tenant_id, grupo_parcelamento, numero_parcela);
      CREATE INDEX IF NOT EXISTS idx_despesas_vencimento
        ON despesas (tenant_id, vencimento_em, pago_em, estornada_em);
    `,
  },
  {
    version: 5,
    name: 'modelos_orcamento',
    sql: `
      CREATE TABLE IF NOT EXISTS modelos_orcamento (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        pedido_id INTEGER NOT NULL,
        nome TEXT NOT NULL,
        ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (tenant_id, nome COLLATE NOCASE),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_modelos_orcamento_tenant
        ON modelos_orcamento (tenant_id, ativo, atualizado_em DESC);

      CREATE TRIGGER IF NOT EXISTS trg_modelos_orcamento_atualizado_em
      AFTER UPDATE ON modelos_orcamento FOR EACH ROW BEGIN
        UPDATE modelos_orcamento
        SET atualizado_em = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        WHERE id = OLD.id;
      END;
    `,
  },
  {
    version: 6,
    name: 'entradas_calculo_orcamento',
    sql: `
      ALTER TABLE pedidos ADD COLUMN materiais_avulsos_por_unidade REAL NOT NULL DEFAULT 0
        CHECK (materiais_avulsos_por_unidade >= 0);
      ALTER TABLE pedidos ADD COLUMN horas_trabalho_ativo REAL NOT NULL DEFAULT 0
        CHECK (horas_trabalho_ativo >= 0);
      ALTER TABLE pedidos ADD COLUMN setup_projeto REAL NOT NULL DEFAULT 0
        CHECK (setup_projeto >= 0);
      ALTER TABLE pedidos ADD COLUMN margem_perdas REAL NOT NULL DEFAULT 0.1
        CHECK (margem_perdas BETWEEN 0 AND 1);
    `,
  },
  {
    version: 7,
    name: 'manutencao_qualidade_impressoras',
    sql: `
      ALTER TABLE impressoras ADD COLUMN bico_atual TEXT;
      ALTER TABLE impressoras ADD COLUMN horas_base REAL NOT NULL DEFAULT 0
        CHECK (horas_base >= 0);
      ALTER TABLE impressoras ADD COLUMN intervalo_manutencao_horas REAL NOT NULL DEFAULT 250
        CHECK (intervalo_manutencao_horas > 0);

      CREATE TABLE IF NOT EXISTS manutencoes_impressora (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        impressora_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        despesa_id INTEGER,
        tipo TEXT NOT NULL CHECK (tipo IN (
          'Preventiva', 'Limpeza', 'Lubrificacao', 'Troca de bico',
          'Calibracao', 'Corretiva', 'Outro'
        )),
        descricao TEXT,
        custo REAL NOT NULL DEFAULT 0 CHECK (custo >= 0),
        horas_no_momento REAL NOT NULL CHECK (horas_no_momento >= 0),
        realizada_em TEXT NOT NULL,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (impressora_id) REFERENCES impressoras (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (despesa_id) REFERENCES despesas (id) ON UPDATE CASCADE ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_manutencoes_impressora_data
        ON manutencoes_impressora (tenant_id, impressora_id, realizada_em DESC, id DESC);
    `,
  },
  {
    version: 8,
    name: 'despesas_recorrentes_e_central_pendencias',
    sql: `
      CREATE TABLE IF NOT EXISTS despesas_recorrentes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        categoria TEXT NOT NULL CHECK (categoria IN (
          'Filamentos', 'Insumos', 'Equipamento', 'Energia', 'Marketing',
          'Software', 'Manutencao', 'Embalagens', 'Frete', 'Outros'
        )),
        descricao TEXT NOT NULL,
        valor REAL NOT NULL CHECK (valor > 0),
        dia_vencimento INTEGER NOT NULL CHECK (dia_vencimento BETWEEN 1 AND 31),
        forma_pagamento TEXT NOT NULL,
        paga_automaticamente INTEGER NOT NULL DEFAULT 0 CHECK (paga_automaticamente IN (0, 1)),
        inicia_em TEXT NOT NULL,
        termina_em TEXT,
        ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_despesas_recorrentes_ativas
        ON despesas_recorrentes (tenant_id, ativo, inicia_em, termina_em);

      ALTER TABLE despesas ADD COLUMN despesa_recorrente_id INTEGER
        REFERENCES despesas_recorrentes (id) ON UPDATE CASCADE ON DELETE SET NULL;
      ALTER TABLE despesas ADD COLUMN competencia_chave TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_despesas_recorrencia_competencia
        ON despesas (despesa_recorrente_id, competencia_chave)
        WHERE despesa_recorrente_id IS NOT NULL AND competencia_chave IS NOT NULL;

      CREATE TRIGGER IF NOT EXISTS trg_despesas_recorrentes_atualizado_em
      AFTER UPDATE ON despesas_recorrentes FOR EACH ROW BEGIN
        UPDATE despesas_recorrentes
        SET atualizado_em = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        WHERE id = OLD.id;
      END;
    `,
  },
  {
    version: 9,
    name: 'metas_e_relatorios_gerenciais',
    sql: `
      ALTER TABLE tenants ADD COLUMN meta_lucro_mensal REAL NOT NULL DEFAULT 0
        CHECK (meta_lucro_mensal >= 0);
      ALTER TABLE tenants ADD COLUMN meta_pedidos_mensal INTEGER NOT NULL DEFAULT 0
        CHECK (meta_pedidos_mensal >= 0);
      ALTER TABLE tenants ADD COLUMN dias_cliente_inativo INTEGER NOT NULL DEFAULT 60
        CHECK (dias_cliente_inativo BETWEEN 1 AND 3650);
    `,
  },
  {
    version: 10,
    name: 'agenda_followup_e_pos_venda',
    sql: `
      ALTER TABLE tenants ADD COLUMN dias_followup_orcamento INTEGER NOT NULL DEFAULT 2
        CHECK (dias_followup_orcamento BETWEEN 1 AND 30);
      ALTER TABLE tenants ADD COLUMN dias_pos_venda INTEGER NOT NULL DEFAULT 3
        CHECK (dias_pos_venda BETWEEN 1 AND 90);

      CREATE TABLE IF NOT EXISTS tarefas_agenda (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        pedido_id INTEGER,
        cliente_id INTEGER,
        tipo TEXT NOT NULL DEFAULT 'Outro'
          CHECK (tipo IN ('Entrega', 'Cobranca', 'Follow-up', 'Pos-venda', 'Outro')),
        titulo TEXT NOT NULL,
        descricao TEXT,
        vencimento_em TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'Pendente'
          CHECK (status IN ('Pendente', 'Concluida', 'Cancelada')),
        concluida_em TEXT,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE SET NULL,
        FOREIGN KEY (cliente_id) REFERENCES clientes (id) ON UPDATE CASCADE ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tarefas_agenda_pendentes
        ON tarefas_agenda (tenant_id, status, vencimento_em, id);

      CREATE TABLE IF NOT EXISTS avaliacoes_pedido (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        pedido_id INTEGER NOT NULL,
        nota INTEGER NOT NULL CHECK (nota BETWEEN 1 AND 5),
        comentario TEXT,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (tenant_id, pedido_id),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_avaliacoes_pedido_nota
        ON avaliacoes_pedido (tenant_id, nota, criado_em DESC);

      CREATE TRIGGER IF NOT EXISTS trg_tarefas_agenda_atualizado_em
      AFTER UPDATE ON tarefas_agenda FOR EACH ROW BEGIN
        UPDATE tarefas_agenda SET atualizado_em = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        WHERE id = OLD.id;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_avaliacoes_pedido_atualizado_em
      AFTER UPDATE ON avaliacoes_pedido FOR EACH ROW BEGIN
        UPDATE avaliacoes_pedido SET atualizado_em = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        WHERE id = OLD.id;
      END;
    `,
  },
  {
    version: 11,
    name: 'producao_e_entregas_parciais',
    sql: `
      ALTER TABLE pedidos ADD COLUMN quantidade_produzida REAL NOT NULL DEFAULT 0
        CHECK (quantidade_produzida >= 0);
      UPDATE pedidos SET quantidade_produzida = quantidade WHERE status = 'Finalizado';

      CREATE TABLE IF NOT EXISTS entregas_pedido (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        pedido_id INTEGER NOT NULL,
        recebimento_id INTEGER,
        quantidade REAL NOT NULL CHECK (quantidade > 0),
        valor_referente REAL NOT NULL DEFAULT 0 CHECK (valor_referente >= 0),
        entregue_em TEXT NOT NULL,
        observacao TEXT,
        cancelada_em TEXT,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (recebimento_id) REFERENCES recebimentos (id) ON UPDATE CASCADE ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_entregas_pedido
        ON entregas_pedido (pedido_id, cancelada_em, entregue_em, id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_entregas_recebimento
        ON entregas_pedido (recebimento_id) WHERE recebimento_id IS NOT NULL;
    `,
  },
  {
    version: 12,
    name: 'compras_e_fornecedores',
    sql: `
      CREATE TABLE IF NOT EXISTS fornecedores (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        nome TEXT NOT NULL,
        documento TEXT,
        telefone TEXT,
        email TEXT,
        site TEXT,
        observacoes TEXT,
        ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (tenant_id, nome),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_fornecedores_tenant ON fornecedores (tenant_id, ativo, nome);

      CREATE TABLE IF NOT EXISTS compras (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        fornecedor_id INTEGER NOT NULL,
        numero TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'Pedido'
          CHECK (status IN ('Pedido', 'Recebido', 'Cancelado')),
        pedido_em TEXT NOT NULL,
        previsao_entrega TEXT,
        recebido_em TEXT,
        frete REAL NOT NULL DEFAULT 0 CHECK (frete >= 0),
        desconto REAL NOT NULL DEFAULT 0 CHECK (desconto >= 0),
        forma_pagamento TEXT NOT NULL,
        vencimento_em TEXT NOT NULL,
        pago_em TEXT,
        observacoes TEXT,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (tenant_id, numero),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (fornecedor_id) REFERENCES fornecedores (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_compras_status ON compras (tenant_id, status, pedido_em DESC);

      CREATE TABLE IF NOT EXISTS compra_itens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        compra_id INTEGER NOT NULL,
        tipo_item TEXT NOT NULL CHECK (tipo_item IN ('Filamento', 'Insumo')),
        item_id INTEGER NOT NULL,
        quantidade_volumes REAL NOT NULL CHECK (quantidade_volumes > 0),
        quantidade_estoque REAL NOT NULL CHECK (quantidade_estoque > 0),
        valor_total REAL NOT NULL CHECK (valor_total > 0),
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        FOREIGN KEY (compra_id) REFERENCES compras (id) ON UPDATE CASCADE ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_compra_itens_item
        ON compra_itens (tipo_item, item_id, compra_id);

      ALTER TABLE despesas ADD COLUMN compra_id INTEGER
        REFERENCES compras (id) ON UPDATE CASCADE ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_despesas_compra ON despesas (compra_id);

      CREATE TRIGGER IF NOT EXISTS trg_fornecedores_atualizado_em
      AFTER UPDATE ON fornecedores FOR EACH ROW BEGIN
        UPDATE fornecedores SET atualizado_em = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = OLD.id;
      END;
      CREATE TRIGGER IF NOT EXISTS trg_compras_atualizado_em
      AFTER UPDATE ON compras FOR EACH ROW BEGIN
        UPDATE compras SET atualizado_em = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = OLD.id;
      END;
    `,
  },
  {
    version: 13,
    name: 'compras_parceladas_e_fornecedores_legados',
    sql: `
      ALTER TABLE compras ADD COLUMN parcelas INTEGER NOT NULL DEFAULT 1
        CHECK (parcelas BETWEEN 1 AND 120);

      INSERT OR IGNORE INTO fornecedores (tenant_id, usuario_id, nome)
      SELECT tenant_id, 1, TRIM(fornecedor) FROM filamentos
      WHERE fornecedor IS NOT NULL AND TRIM(fornecedor) <> '';
      INSERT OR IGNORE INTO fornecedores (tenant_id, usuario_id, nome)
      SELECT tenant_id, 1, TRIM(fornecedor) FROM insumos
      WHERE fornecedor IS NOT NULL AND TRIM(fornecedor) <> '';
      INSERT OR IGNORE INTO fornecedores (tenant_id, usuario_id, nome)
      SELECT tenant_id, 1, TRIM(fornecedor) FROM despesas
      WHERE fornecedor IS NOT NULL AND TRIM(fornecedor) <> '';
    `,
  },
  {
    version: 14,
    name: 'catalogo_qualidade_e_expedicao',
    sql: `
      CREATE TABLE IF NOT EXISTS produtos_catalogo (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        codigo TEXT NOT NULL,
        nome TEXT NOT NULL,
        nome_chave TEXT NOT NULL,
        categoria TEXT,
        descricao TEXT,
        ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (tenant_id, codigo),
        UNIQUE (tenant_id, nome_chave),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_produtos_catalogo ON produtos_catalogo (tenant_id, ativo, nome);

      CREATE TABLE IF NOT EXISTS produto_versoes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        produto_id INTEGER NOT NULL,
        versao INTEGER NOT NULL CHECK (versao > 0),
        preco_base_unitario REAL NOT NULL DEFAULT 0 CHECK (preco_base_unitario >= 0),
        tempo_impressao_horas_unidade REAL NOT NULL DEFAULT 0 CHECK (tempo_impressao_horas_unidade >= 0),
        observacoes TEXT,
        pedido_origem_id INTEGER,
        ativa INTEGER NOT NULL DEFAULT 1 CHECK (ativa IN (0, 1)),
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (produto_id, versao),
        FOREIGN KEY (produto_id) REFERENCES produtos_catalogo (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (pedido_origem_id) REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_produto_versoes_ativa ON produto_versoes (produto_id, ativa, versao DESC);

      CREATE TABLE IF NOT EXISTS produto_versao_itens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        versao_id INTEGER NOT NULL,
        tipo_item TEXT NOT NULL CHECK (tipo_item IN ('Filamento', 'Insumo')),
        item_id INTEGER NOT NULL,
        quantidade_por_unidade REAL NOT NULL CHECK (quantidade_por_unidade > 0),
        UNIQUE (versao_id, tipo_item, item_id),
        FOREIGN KEY (versao_id) REFERENCES produto_versoes (id) ON UPDATE CASCADE ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_produto_versao_itens ON produto_versao_itens (versao_id, tipo_item);

      ALTER TABLE pedidos ADD COLUMN produto_id INTEGER
        REFERENCES produtos_catalogo (id) ON UPDATE CASCADE ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_pedidos_produto ON pedidos (tenant_id, produto_id, data_pedido DESC);

      INSERT OR IGNORE INTO produtos_catalogo (
        tenant_id, usuario_id, codigo, nome, nome_chave, categoria
      )
      SELECT p.tenant_id, 1, 'PRD-' || printf('%06d', MIN(p.id)), TRIM(p.nome_da_peca),
        LOWER(TRIM(p.nome_da_peca)), 'Personalizado'
      FROM pedidos p
      WHERE TRIM(p.nome_da_peca) <> ''
      GROUP BY p.tenant_id, LOWER(TRIM(p.nome_da_peca));

      UPDATE pedidos SET produto_id = (
        SELECT pc.id FROM produtos_catalogo pc
        WHERE pc.tenant_id = pedidos.tenant_id
          AND pc.nome_chave = LOWER(TRIM(pedidos.nome_da_peca))
      ) WHERE produto_id IS NULL;

      INSERT INTO produto_versoes (
        produto_id, versao, preco_base_unitario, tempo_impressao_horas_unidade,
        observacoes, pedido_origem_id
      )
      SELECT pc.id, 1, COALESCE(p.preco_unitario, p.valor_total_cobrado / MAX(p.quantidade, 1)),
        p.tempo_impressao_horas / MAX(p.quantidade, 1),
        'Ficha inicial criada automaticamente pelo histórico de pedidos', p.id
      FROM produtos_catalogo pc
      JOIN pedidos p ON p.id = (
        SELECT p2.id FROM pedidos p2
        WHERE p2.tenant_id = pc.tenant_id AND p2.produto_id = pc.id
        ORDER BY p2.data_pedido DESC, p2.id DESC LIMIT 1
      )
      WHERE NOT EXISTS (SELECT 1 FROM produto_versoes pv WHERE pv.produto_id = pc.id);

      INSERT OR IGNORE INTO produto_versao_itens (versao_id, tipo_item, item_id, quantidade_por_unidade)
      SELECT pv.id, 'Filamento', pf.filamento_id, pf.peso_gasto_gramas / MAX(p.quantidade, 1)
      FROM produto_versoes pv
      JOIN pedidos p ON p.id = pv.pedido_origem_id
      JOIN pedido_filamentos pf ON pf.pedido_id = p.id;
      INSERT OR IGNORE INTO produto_versao_itens (versao_id, tipo_item, item_id, quantidade_por_unidade)
      SELECT pv.id, 'Insumo', pi.insumo_id, pi.quantidade / MAX(p.quantidade, 1)
      FROM produto_versoes pv
      JOIN pedidos p ON p.id = pv.pedido_origem_id
      JOIN pedido_insumos pi ON pi.pedido_id = p.id;

      CREATE TABLE IF NOT EXISTS ocorrencias_qualidade (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        pedido_id INTEGER NOT NULL,
        tipo TEXT NOT NULL CHECK (tipo IN ('Falha de impressão', 'Defeito', 'Devolução', 'Garantia', 'Reimpressão', 'Outro')),
        status TEXT NOT NULL DEFAULT 'Aberta' CHECK (status IN ('Aberta', 'Em análise', 'Resolvida', 'Cancelada')),
        acao TEXT NOT NULL DEFAULT 'Sem ação' CHECK (acao IN ('Reimprimir', 'Trocar', 'Estornar', 'Crédito', 'Sem ação')),
        quantidade REAL NOT NULL DEFAULT 1 CHECK (quantidade > 0),
        custo_estimado REAL NOT NULL DEFAULT 0 CHECK (custo_estimado >= 0),
        descricao TEXT NOT NULL,
        resolucao TEXT,
        prazo_em TEXT,
        resolvida_em TEXT,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_ocorrencias_qualidade ON ocorrencias_qualidade (tenant_id, status, prazo_em, id DESC);

      CREATE TABLE IF NOT EXISTS expedicoes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        pedido_id INTEGER NOT NULL,
        entrega_id INTEGER,
        modalidade TEXT NOT NULL CHECK (modalidade IN ('Retirada', 'Entrega local', 'Transportadora', 'Correios', 'Outro')),
        transportadora TEXT,
        codigo_rastreio TEXT,
        url_rastreio TEXT,
        status TEXT NOT NULL DEFAULT 'Preparando' CHECK (status IN ('Preparando', 'Postado', 'Em trânsito', 'Entregue', 'Cancelada')),
        postado_em TEXT,
        previsao_entrega TEXT,
        entregue_em TEXT,
        custo REAL NOT NULL DEFAULT 0 CHECK (custo >= 0),
        observacoes TEXT,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (entrega_id) REFERENCES entregas_pedido (id) ON UPDATE CASCADE ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_expedicoes_status ON expedicoes (tenant_id, status, previsao_entrega, id DESC);

      CREATE TRIGGER IF NOT EXISTS trg_produtos_catalogo_atualizado_em
      AFTER UPDATE ON produtos_catalogo FOR EACH ROW BEGIN
        UPDATE produtos_catalogo SET atualizado_em = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = OLD.id;
      END;
      CREATE TRIGGER IF NOT EXISTS trg_ocorrencias_qualidade_atualizado_em
      AFTER UPDATE ON ocorrencias_qualidade FOR EACH ROW BEGIN
        UPDATE ocorrencias_qualidade SET atualizado_em = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = OLD.id;
      END;
      CREATE TRIGGER IF NOT EXISTS trg_expedicoes_atualizado_em
      AFTER UPDATE ON expedicoes FOR EACH ROW BEGIN
        UPDATE expedicoes SET atualizado_em = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = OLD.id;
      END;
    `,
  },
  {
    version: 15,
    name: 'tarefas_de_reimpressao',
    sql: `
      ALTER TABLE ocorrencias_qualidade ADD COLUMN tarefa_id INTEGER
        REFERENCES tarefas_agenda (id) ON UPDATE CASCADE ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_ocorrencias_tarefa ON ocorrencias_qualidade (tarefa_id);
    `,
  },
  {
    version: 16,
    name: 'lotes_portal_conciliacao_e_inventario',
    sql: `
      CREATE TABLE IF NOT EXISTS lotes_producao (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        pedido_id INTEGER NOT NULL,
        impressora_id INTEGER,
        codigo TEXT NOT NULL,
        quantidade_planejada REAL NOT NULL CHECK (quantidade_planejada > 0),
        quantidade_produzida REAL NOT NULL DEFAULT 0 CHECK (quantidade_produzida >= 0),
        status TEXT NOT NULL DEFAULT 'Planejado'
          CHECK (status IN ('Planejado', 'Imprimindo', 'Concluído', 'Cancelado')),
        placa_referencia TEXT,
        inicio_em TEXT,
        fim_em TEXT,
        tempo_real_horas REAL CHECK (tempo_real_horas IS NULL OR tempo_real_horas >= 0),
        observacoes TEXT,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (tenant_id, codigo),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (impressora_id) REFERENCES impressoras (id) ON UPDATE CASCADE ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_lotes_producao_pedido
        ON lotes_producao (tenant_id, pedido_id, status, criado_em DESC);

      CREATE TABLE IF NOT EXISTS portal_links (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        pedido_id INTEGER NOT NULL,
        token TEXT NOT NULL UNIQUE,
        expira_em TEXT NOT NULL,
        revogado_em TEXT,
        visualizado_em TEXT,
        respondido_em TEXT,
        resposta TEXT CHECK (resposta IS NULL OR resposta IN ('Aprovado', 'Recusado')),
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_portal_links_pedido
        ON portal_links (tenant_id, pedido_id, revogado_em, criado_em DESC);

      CREATE TABLE IF NOT EXISTS extrato_importacoes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        nome_arquivo TEXT NOT NULL,
        hash_arquivo TEXT NOT NULL,
        quantidade_lancamentos INTEGER NOT NULL DEFAULT 0 CHECK (quantidade_lancamentos >= 0),
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (tenant_id, hash_arquivo),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );

      CREATE TABLE IF NOT EXISTS extrato_lancamentos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        importacao_id INTEGER NOT NULL,
        identificador_externo TEXT,
        data_lancamento TEXT NOT NULL,
        descricao TEXT NOT NULL,
        valor REAL NOT NULL CHECK (valor <> 0),
        status TEXT NOT NULL DEFAULT 'Pendente'
          CHECK (status IN ('Pendente', 'Conciliado', 'Ignorado')),
        entidade_tipo TEXT CHECK (entidade_tipo IS NULL OR entidade_tipo IN ('Recebimento', 'Despesa')),
        entidade_id INTEGER,
        conciliado_em TEXT,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (importacao_id, identificador_externo, data_lancamento, valor),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (importacao_id) REFERENCES extrato_importacoes (id) ON UPDATE CASCADE ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_extrato_lancamentos_status
        ON extrato_lancamentos (tenant_id, status, data_lancamento DESC);

      CREATE TABLE IF NOT EXISTS inventarios (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        codigo TEXT NOT NULL,
        descricao TEXT,
        status TEXT NOT NULL DEFAULT 'Em contagem'
          CHECK (status IN ('Em contagem', 'Concluído', 'Cancelado')),
        iniciado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        concluido_em TEXT,
        UNIQUE (tenant_id, codigo),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );

      CREATE TABLE IF NOT EXISTS inventario_itens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        inventario_id INTEGER NOT NULL,
        tipo_item TEXT NOT NULL CHECK (tipo_item IN ('Filamento', 'Insumo')),
        item_id INTEGER NOT NULL,
        codigo_item TEXT NOT NULL,
        saldo_sistema REAL NOT NULL CHECK (saldo_sistema >= 0),
        saldo_contado REAL CHECK (saldo_contado IS NULL OR saldo_contado >= 0),
        contado_em TEXT,
        UNIQUE (inventario_id, tipo_item, item_id),
        UNIQUE (inventario_id, codigo_item),
        FOREIGN KEY (inventario_id) REFERENCES inventarios (id) ON UPDATE CASCADE ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_inventario_itens_codigo
        ON inventario_itens (inventario_id, codigo_item);

      CREATE TRIGGER IF NOT EXISTS trg_lotes_producao_atualizado_em
      AFTER UPDATE ON lotes_producao FOR EACH ROW BEGIN
        UPDATE lotes_producao SET atualizado_em = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = OLD.id;
      END;
    `,
  },
  {
    version: 17,
    name: 'autenticacao_backups_e_privacidade',
    sql: `
      ALTER TABLE usuarios ADD COLUMN ultimo_acesso_em TEXT;
      ALTER TABLE usuarios ADD COLUMN senha_alterada_em TEXT;
      ALTER TABLE clientes ADD COLUMN anonimizado_em TEXT;
      ALTER TABLE tenants ADD COLUMN retencao_backups INTEGER NOT NULL DEFAULT 10
        CHECK (retencao_backups BETWEEN 3 AND 100);

      CREATE TABLE IF NOT EXISTS sessoes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        expira_em TEXT NOT NULL,
        ultimo_uso_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_sessoes_validade ON sessoes (token_hash, expira_em);

      CREATE TABLE IF NOT EXISTS tentativas_login (
        chave TEXT PRIMARY KEY,
        tentativas INTEGER NOT NULL DEFAULT 0 CHECK (tentativas >= 0),
        bloqueado_ate TEXT,
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      );

      CREATE TABLE IF NOT EXISTS backups_registro (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER,
        tipo TEXT NOT NULL CHECK (tipo IN ('Automático', 'Manual', 'Pré-migração', 'Pré-importação')),
        arquivo TEXT NOT NULL UNIQUE,
        tamanho_bytes INTEGER NOT NULL CHECK (tamanho_bytes >= 0),
        sha256 TEXT NOT NULL,
        integridade TEXT NOT NULL DEFAULT 'Válido' CHECK (integridade IN ('Válido', 'Inválido', 'Ausente')),
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_backups_registro_data ON backups_registro (tenant_id, criado_em DESC);
    `,
  },
  {
    version: 18,
    name: 'whatsapp_oficial_fiscal_backup_externo_e_prontidao',
    sql: `
      ALTER TABLE tenants ADD COLUMN mei_inicio_em TEXT;
      ALTER TABLE tenants ADD COLUMN mei_limite_anual REAL NOT NULL DEFAULT 81000
        CHECK (mei_limite_anual > 0);
      ALTER TABLE tenants ADD COLUMN mei_natureza_padrao TEXT NOT NULL DEFAULT 'Venda'
        CHECK (mei_natureza_padrao IN ('Venda', 'Serviço'));

      ALTER TABLE backups_registro ADD COLUMN externo_status TEXT NOT NULL DEFAULT 'Não configurado'
        CHECK (externo_status IN ('Não configurado', 'Copiado', 'Falhou'));
      ALTER TABLE backups_registro ADD COLUMN externo_destino TEXT;
      ALTER TABLE backups_registro ADD COLUMN externo_em TEXT;

      CREATE TABLE IF NOT EXISTS receitas_fiscais (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        recebimento_id INTEGER UNIQUE,
        data_competencia TEXT NOT NULL,
        natureza TEXT NOT NULL CHECK (natureza IN ('Venda', 'Serviço')),
        origem TEXT NOT NULL DEFAULT 'ERP' CHECK (origem IN ('ERP', 'Externa')),
        descricao TEXT NOT NULL,
        valor REAL NOT NULL CHECK (valor > 0),
        nota_fiscal_emitida INTEGER NOT NULL DEFAULT 0 CHECK (nota_fiscal_emitida IN (0, 1)),
        numero_documento TEXT,
        cancelada_em TEXT,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (recebimento_id) REFERENCES recebimentos (id) ON UPDATE CASCADE ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_receitas_fiscais_competencia
        ON receitas_fiscais (tenant_id, data_competencia, cancelada_em);

      INSERT OR IGNORE INTO receitas_fiscais (
        tenant_id, usuario_id, recebimento_id, data_competencia, natureza,
        origem, descricao, valor
      )
      SELECT r.tenant_id, p.usuario_id, r.id, substr(r.data_recebimento, 1, 10),
        t.mei_natureza_padrao, 'ERP',
        'Recebimento ' || COALESCE(p.numero_orcamento, '#' || p.id) || ' — ' || p.nome_da_peca,
        r.valor
      FROM recebimentos r
      JOIN pedidos p ON p.id = r.pedido_id AND p.tenant_id = r.tenant_id
      JOIN tenants t ON t.id = r.tenant_id
      WHERE r.estornado_em IS NULL;

      CREATE TABLE IF NOT EXISTS obrigacoes_fiscais (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        tipo TEXT NOT NULL CHECK (tipo IN ('DAS', 'Relatório mensal', 'DASN')),
        competencia TEXT NOT NULL,
        vencimento_em TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'Pendente'
          CHECK (status IN ('Pendente', 'Pago', 'Entregue', 'Dispensado')),
        valor REAL CHECK (valor IS NULL OR valor >= 0),
        concluido_em TEXT,
        observacoes TEXT,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (tenant_id, tipo, competencia),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_obrigacoes_fiscais_vencimento
        ON obrigacoes_fiscais (tenant_id, status, vencimento_em);

      CREATE TABLE IF NOT EXISTS whatsapp_envios (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        pedido_id INTEGER NOT NULL,
        cliente_id INTEGER NOT NULL,
        telefone TEXT NOT NULL,
        tipo TEXT NOT NULL,
        mensagem TEXT NOT NULL,
        template_nome TEXT NOT NULL,
        template_idioma TEXT NOT NULL DEFAULT 'pt_BR',
        status TEXT NOT NULL DEFAULT 'Fila'
          CHECK (status IN ('Fila', 'Enviando', 'Enviado', 'Entregue', 'Lido', 'Falhou')),
        wamid TEXT UNIQUE,
        tentativas INTEGER NOT NULL DEFAULT 0 CHECK (tentativas >= 0),
        erro TEXT,
        enviado_em TEXT,
        entregue_em TEXT,
        lido_em TEXT,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (cliente_id) REFERENCES clientes (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_whatsapp_envios_status
        ON whatsapp_envios (tenant_id, status, criado_em DESC);

      CREATE TRIGGER IF NOT EXISTS trg_receitas_fiscais_atualizado_em
      AFTER UPDATE ON receitas_fiscais FOR EACH ROW BEGIN
        UPDATE receitas_fiscais SET atualizado_em = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = OLD.id;
      END;
      CREATE TRIGGER IF NOT EXISTS trg_obrigacoes_fiscais_atualizado_em
      AFTER UPDATE ON obrigacoes_fiscais FOR EACH ROW BEGIN
        UPDATE obrigacoes_fiscais SET atualizado_em = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = OLD.id;
      END;
      CREATE TRIGGER IF NOT EXISTS trg_whatsapp_envios_atualizado_em
      AFTER UPDATE ON whatsapp_envios FOR EACH ROW BEGIN
        UPDATE whatsapp_envios SET atualizado_em = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = OLD.id;
      END;
    `,
  },
  {
    version: 19,
    name: 'arquivos_versionados_checklists_e_desvios_operacionais',
    sql: `
      CREATE TABLE IF NOT EXISTS arquivos_producao (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        pedido_id INTEGER NOT NULL,
        produto_id INTEGER,
        produto_versao_id INTEGER,
        nome_logico TEXT NOT NULL,
        nome_chave TEXT NOT NULL,
        nome_original TEXT NOT NULL,
        extensao TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        tamanho_bytes INTEGER NOT NULL CHECK (tamanho_bytes > 0),
        sha256 TEXT NOT NULL,
        versao INTEGER NOT NULL CHECK (versao > 0),
        observacoes TEXT,
        conteudo BLOB NOT NULL,
        ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (produto_id) REFERENCES produtos_catalogo (id) ON UPDATE CASCADE ON DELETE SET NULL,
        FOREIGN KEY (produto_versao_id) REFERENCES produto_versoes (id) ON UPDATE CASCADE ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_arquivos_producao_pedido
        ON arquivos_producao (tenant_id, pedido_id, nome_chave, versao DESC);
      CREATE INDEX IF NOT EXISTS idx_arquivos_producao_produto
        ON arquivos_producao (tenant_id, produto_id, nome_chave, versao DESC);

      CREATE TABLE IF NOT EXISTS produto_checklist_itens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        produto_id INTEGER NOT NULL,
        etapa TEXT NOT NULL CHECK (etapa IN ('Produção', 'Qualidade')),
        texto TEXT NOT NULL,
        ordem INTEGER NOT NULL DEFAULT 0,
        ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (produto_id) REFERENCES produtos_catalogo (id) ON UPDATE CASCADE ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_produto_checklist_itens
        ON produto_checklist_itens (tenant_id, produto_id, etapa, ordem);

      CREATE TABLE IF NOT EXISTS pedido_checklist_respostas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        pedido_id INTEGER NOT NULL,
        checklist_item_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        concluido INTEGER NOT NULL DEFAULT 0 CHECK (concluido IN (0, 1)),
        concluido_em TEXT,
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (pedido_id, checklist_item_id),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (checklist_item_id) REFERENCES produto_checklist_itens (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_pedido_checklist_respostas
        ON pedido_checklist_respostas (tenant_id, pedido_id, concluido);
    `,
  },
  {
    version: 20,
    name: 'perfil_tecnico_de_impressao_por_produto',
    sql: `
      ALTER TABLE produto_versoes ADD COLUMN impressora_preferida_id INTEGER
        REFERENCES impressoras (id) ON UPDATE CASCADE ON DELETE SET NULL;
      ALTER TABLE produto_versoes ADD COLUMN diametro_bico_mm REAL
        CHECK (diametro_bico_mm IS NULL OR (diametro_bico_mm > 0 AND diametro_bico_mm <= 2));
      ALTER TABLE produto_versoes ADD COLUMN altura_camada_mm REAL
        CHECK (altura_camada_mm IS NULL OR (altura_camada_mm > 0 AND altura_camada_mm <= 1));
      ALTER TABLE produto_versoes ADD COLUMN unidades_por_placa INTEGER
        CHECK (unidades_por_placa IS NULL OR unidades_por_placa > 0);
      ALTER TABLE produto_versoes ADD COLUMN perfil_fatiamento TEXT;
      ALTER TABLE produto_versoes ADD COLUMN placa_referencia TEXT;
      CREATE INDEX IF NOT EXISTS idx_produto_versoes_impressora
        ON produto_versoes (impressora_preferida_id, ativa);
    `,
  },
  {
    version: 21,
    name: 'versao_tecnica_fixada_no_pedido',
    sql: `
      ALTER TABLE pedidos ADD COLUMN produto_versao_id INTEGER
        REFERENCES produto_versoes (id) ON UPDATE CASCADE ON DELETE SET NULL;
      UPDATE pedidos SET produto_versao_id = (
        SELECT pv.id FROM produto_versoes pv
        WHERE pv.produto_id = pedidos.produto_id AND pv.ativa = 1
        ORDER BY pv.versao DESC LIMIT 1
      ) WHERE produto_id IS NOT NULL AND produto_versao_id IS NULL;
      CREATE INDEX IF NOT EXISTS idx_pedidos_produto_versao
        ON pedidos (tenant_id, produto_versao_id, data_pedido DESC);
    `,
  },
  {
    version: 22,
    name: 'prioridades_bloqueios_e_intervalos_de_producao',
    sql: `
      ALTER TABLE pedidos ADD COLUMN prioridade_producao TEXT NOT NULL DEFAULT 'Normal'
        CHECK (prioridade_producao IN ('Normal', 'Alta', 'Urgente'));
      ALTER TABLE pedidos ADD COLUMN ordem_fila INTEGER;
      UPDATE pedidos SET ordem_fila = id WHERE ordem_fila IS NULL;
      CREATE INDEX IF NOT EXISTS idx_pedidos_fila_prioridade
        ON pedidos (tenant_id, status, prioridade_producao, ordem_fila);

      ALTER TABLE impressoras ADD COLUMN intervalo_entre_trabalhos_minutos INTEGER NOT NULL DEFAULT 15
        CHECK (intervalo_entre_trabalhos_minutos BETWEEN 0 AND 1440);

      CREATE TABLE IF NOT EXISTS bloqueios_impressora (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        impressora_id INTEGER NOT NULL,
        inicio_em TEXT NOT NULL,
        fim_em TEXT NOT NULL,
        motivo TEXT NOT NULL,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        CHECK (fim_em > inicio_em),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (impressora_id) REFERENCES impressoras (id) ON UPDATE CASCADE ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_bloqueios_impressora_periodo
        ON bloqueios_impressora (tenant_id, impressora_id, inicio_em, fim_em);
    `,
  },
  {
    version: 23,
    name: 'cobrancas_mercado_pago',
    sql: `
      ALTER TABLE recebimentos ADD COLUMN mercado_pago_pagamento_id TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_recebimentos_mercado_pago
        ON recebimentos (mercado_pago_pagamento_id)
        WHERE mercado_pago_pagamento_id IS NOT NULL;

      CREATE TABLE IF NOT EXISTS mercado_pago_cobrancas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        pedido_id INTEGER NOT NULL,
        preference_id TEXT NOT NULL UNIQUE,
        external_reference TEXT NOT NULL UNIQUE,
        init_point TEXT NOT NULL,
        sandbox_init_point TEXT,
        valor REAL NOT NULL CHECK (valor > 0),
        status TEXT NOT NULL DEFAULT 'Pendente'
          CHECK (status IN ('Pendente', 'Aprovado', 'Rejeitado', 'Cancelado', 'Expirado', 'Reembolsado', 'Erro')),
        pagamento_id TEXT,
        status_detalhe TEXT,
        forma_pagamento TEXT,
        pago_em TEXT,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_mp_cobrancas_pedido
        ON mercado_pago_cobrancas (tenant_id, pedido_id, criado_em DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_mp_cobrancas_pagamento
        ON mercado_pago_cobrancas (pagamento_id) WHERE pagamento_id IS NOT NULL;

      CREATE TABLE IF NOT EXISTS mercado_pago_eventos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        evento_chave TEXT NOT NULL UNIQUE,
        recurso_id TEXT NOT NULL,
        tipo TEXT NOT NULL,
        acao TEXT,
        payload_json TEXT,
        processado_em TEXT,
        erro TEXT,
        recebido_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      );
    `,
  },
  {
    version: 24,
    name: 'mercado_pago_cobranca_parcial_e_taxas',
    sql: `
      ALTER TABLE mercado_pago_cobrancas ADD COLUMN valor_liquido REAL
        CHECK (valor_liquido IS NULL OR valor_liquido >= 0);
      ALTER TABLE mercado_pago_cobrancas ADD COLUMN taxa_valor REAL
        CHECK (taxa_valor IS NULL OR taxa_valor >= 0);
      ALTER TABLE mercado_pago_cobrancas ADD COLUMN despesa_taxa_id INTEGER
        REFERENCES despesas (id) ON UPDATE CASCADE ON DELETE SET NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_mp_cobrancas_despesa_taxa
        ON mercado_pago_cobrancas (despesa_taxa_id)
        WHERE despesa_taxa_id IS NOT NULL;
    `,
  },
  {
    version: 25,
    name: 'contas_financeiras_e_transferencias',
    sql: `
      CREATE TABLE IF NOT EXISTS contas_financeiras (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        nome TEXT NOT NULL,
        instituicao TEXT NOT NULL,
        tipo TEXT NOT NULL DEFAULT 'Conta digital'
          CHECK (tipo IN ('Conta digital', 'Conta bancaria', 'Dinheiro', 'Reserva')),
        saldo_inicial REAL NOT NULL DEFAULT 0,
        padrao_recebimento INTEGER NOT NULL DEFAULT 0 CHECK (padrao_recebimento IN (0, 1)),
        padrao_pagamento INTEGER NOT NULL DEFAULT 0 CHECK (padrao_pagamento IN (0, 1)),
        ativa INTEGER NOT NULL DEFAULT 1 CHECK (ativa IN (0, 1)),
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (tenant_id, nome),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_contas_financeiras_ativas
        ON contas_financeiras (tenant_id, ativa, nome);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_conta_padrao_recebimento
        ON contas_financeiras (tenant_id) WHERE padrao_recebimento = 1;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_conta_padrao_pagamento
        ON contas_financeiras (tenant_id) WHERE padrao_pagamento = 1;

      INSERT OR IGNORE INTO contas_financeiras (
        tenant_id, usuario_id, nome, instituicao, tipo,
        padrao_recebimento, padrao_pagamento
      )
      SELECT t.id, (SELECT MIN(u.id) FROM usuarios u WHERE u.tenant_id = t.id),
        'Mercado Pago', 'Mercado Pago', 'Conta digital', 1, 1
      FROM tenants t
      WHERE EXISTS (SELECT 1 FROM usuarios u WHERE u.tenant_id = t.id);

      INSERT OR IGNORE INTO contas_financeiras (
        tenant_id, usuario_id, nome, instituicao, tipo
      )
      SELECT t.id, (SELECT MIN(u.id) FROM usuarios u WHERE u.tenant_id = t.id),
        'Nubank PJ', 'Nubank', 'Conta bancaria'
      FROM tenants t
      WHERE EXISTS (SELECT 1 FROM usuarios u WHERE u.tenant_id = t.id);

      ALTER TABLE recebimentos ADD COLUMN conta_financeira_id INTEGER
        REFERENCES contas_financeiras (id) ON UPDATE CASCADE ON DELETE RESTRICT;
      ALTER TABLE despesas ADD COLUMN conta_financeira_id INTEGER
        REFERENCES contas_financeiras (id) ON UPDATE CASCADE ON DELETE RESTRICT;
      ALTER TABLE fluxo_capital ADD COLUMN conta_financeira_id INTEGER
        REFERENCES contas_financeiras (id) ON UPDATE CASCADE ON DELETE RESTRICT;
      ALTER TABLE extrato_importacoes ADD COLUMN conta_financeira_id INTEGER
        REFERENCES contas_financeiras (id) ON UPDATE CASCADE ON DELETE RESTRICT;

      UPDATE recebimentos SET conta_financeira_id = (
        SELECT cf.id FROM contas_financeiras cf
        WHERE cf.tenant_id = recebimentos.tenant_id AND cf.padrao_recebimento = 1
      ) WHERE conta_financeira_id IS NULL;
      UPDATE despesas SET conta_financeira_id = (
        SELECT cf.id FROM contas_financeiras cf
        WHERE cf.tenant_id = despesas.tenant_id AND cf.padrao_pagamento = 1
      ) WHERE conta_financeira_id IS NULL;
      UPDATE fluxo_capital SET conta_financeira_id = (
        SELECT cf.id FROM contas_financeiras cf
        WHERE cf.tenant_id = fluxo_capital.tenant_id AND cf.padrao_pagamento = 1
      ) WHERE conta_financeira_id IS NULL;
      UPDATE extrato_importacoes SET conta_financeira_id = (
        SELECT cf.id FROM contas_financeiras cf
        WHERE cf.tenant_id = extrato_importacoes.tenant_id AND cf.padrao_recebimento = 1
      ) WHERE conta_financeira_id IS NULL;

      CREATE INDEX IF NOT EXISTS idx_recebimentos_conta
        ON recebimentos (tenant_id, conta_financeira_id, data_recebimento);
      CREATE INDEX IF NOT EXISTS idx_despesas_conta
        ON despesas (tenant_id, conta_financeira_id, pago_em);
      CREATE INDEX IF NOT EXISTS idx_fluxo_capital_conta
        ON fluxo_capital (tenant_id, conta_financeira_id, data_movimentacao);
      CREATE INDEX IF NOT EXISTS idx_extrato_importacoes_conta
        ON extrato_importacoes (tenant_id, conta_financeira_id);

      CREATE TABLE IF NOT EXISTS transferencias_financeiras (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        conta_origem_id INTEGER NOT NULL,
        conta_destino_id INTEGER NOT NULL,
        valor REAL NOT NULL CHECK (valor > 0),
        data_transferencia TEXT NOT NULL,
        descricao TEXT,
        estornada_em TEXT,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        CHECK (conta_origem_id <> conta_destino_id),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (conta_origem_id) REFERENCES contas_financeiras (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (conta_destino_id) REFERENCES contas_financeiras (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_transferencias_financeiras_data
        ON transferencias_financeiras (tenant_id, data_transferencia DESC);

      CREATE TRIGGER IF NOT EXISTS trg_contas_financeiras_atualizado_em
      AFTER UPDATE ON contas_financeiras FOR EACH ROW BEGIN
        UPDATE contas_financeiras
        SET atualizado_em = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        WHERE id = OLD.id;
      END;
      CREATE TRIGGER IF NOT EXISTS trg_recebimentos_conta_padrao
      AFTER INSERT ON recebimentos FOR EACH ROW WHEN NEW.conta_financeira_id IS NULL BEGIN
        UPDATE recebimentos SET conta_financeira_id = (
          SELECT id FROM contas_financeiras
          WHERE tenant_id = NEW.tenant_id AND padrao_recebimento = 1 LIMIT 1
        ) WHERE id = NEW.id;
      END;
      CREATE TRIGGER IF NOT EXISTS trg_despesas_conta_padrao
      AFTER INSERT ON despesas FOR EACH ROW WHEN NEW.conta_financeira_id IS NULL BEGIN
        UPDATE despesas SET conta_financeira_id = (
          SELECT id FROM contas_financeiras
          WHERE tenant_id = NEW.tenant_id AND padrao_pagamento = 1 LIMIT 1
        ) WHERE id = NEW.id;
      END;
      CREATE TRIGGER IF NOT EXISTS trg_fluxo_capital_conta_padrao
      AFTER INSERT ON fluxo_capital FOR EACH ROW WHEN NEW.conta_financeira_id IS NULL BEGIN
        UPDATE fluxo_capital SET conta_financeira_id = (
          SELECT id FROM contas_financeiras
          WHERE tenant_id = NEW.tenant_id AND padrao_pagamento = 1 LIMIT 1
        ) WHERE id = NEW.id;
      END;
    `,
  },
  {
    version: 26,
    name: 'sinal_de_pedidos_e_tipo_de_recebimento',
    sql: `
      ALTER TABLE pedidos ADD COLUMN sinal_percentual REAL NOT NULL DEFAULT 0
        CHECK (sinal_percentual BETWEEN 0 AND 100);
      ALTER TABLE recebimentos ADD COLUMN tipo_recebimento TEXT NOT NULL DEFAULT 'Parcial'
        CHECK (tipo_recebimento IN ('Sinal', 'Parcial', 'Quitacao'));
      CREATE INDEX IF NOT EXISTS idx_recebimentos_tipo
        ON recebimentos (tenant_id, pedido_id, tipo_recebimento);
    `,
  },
  {
    version: 27,
    name: 'conciliacao_mercado_pago_e_cofrinho',
    sql: `
      INSERT OR IGNORE INTO contas_financeiras (
        tenant_id, usuario_id, nome, instituicao, tipo
      )
      SELECT t.id, (SELECT MIN(u.id) FROM usuarios u WHERE u.tenant_id = t.id),
        'Cofrinho Salge 3D', 'Mercado Pago', 'Reserva'
      FROM tenants t
      WHERE EXISTS (SELECT 1 FROM usuarios u WHERE u.tenant_id = t.id);

      ALTER TABLE extrato_lancamentos ADD COLUMN classificacao TEXT
        CHECK (classificacao IS NULL OR classificacao IN (
          'Venda', 'Aporte', 'Despesa', 'Transferencia', 'Pessoal'
        ));
      ALTER TABLE extrato_lancamentos ADD COLUMN transferencia_financeira_id INTEGER
        REFERENCES transferencias_financeiras (id) ON UPDATE CASCADE ON DELETE SET NULL;
      ALTER TABLE extrato_lancamentos ADD COLUMN fluxo_capital_id INTEGER
        REFERENCES fluxo_capital (id) ON UPDATE CASCADE ON DELETE SET NULL;

      CREATE INDEX IF NOT EXISTS idx_extrato_lancamentos_referencia
        ON extrato_lancamentos (tenant_id, identificador_externo);
      CREATE INDEX IF NOT EXISTS idx_extrato_lancamentos_transferencia
        ON extrato_lancamentos (transferencia_financeira_id)
        WHERE transferencia_financeira_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_extrato_lancamentos_fluxo
        ON extrato_lancamentos (fluxo_capital_id)
        WHERE fluxo_capital_id IS NOT NULL;
    `,
  },
  {
    version: 28,
    name: 'conciliacao_de_multiplos_registros',
    sql: `
      CREATE TABLE IF NOT EXISTS extrato_conciliacoes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        extrato_lancamento_id INTEGER NOT NULL,
        entidade_tipo TEXT NOT NULL CHECK (entidade_tipo IN ('Recebimento', 'Despesa')),
        entidade_id INTEGER NOT NULL,
        valor_vinculado REAL NOT NULL CHECK (valor_vinculado > 0),
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (extrato_lancamento_id, entidade_tipo, entidade_id),
        UNIQUE (tenant_id, entidade_tipo, entidade_id),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (extrato_lancamento_id) REFERENCES extrato_lancamentos (id)
          ON UPDATE CASCADE ON DELETE CASCADE
      );

      INSERT OR IGNORE INTO extrato_conciliacoes (
        tenant_id, extrato_lancamento_id, entidade_tipo, entidade_id, valor_vinculado
      )
      SELECT tenant_id, id, entidade_tipo, entidade_id, ABS(valor)
      FROM extrato_lancamentos
      WHERE status = 'Conciliado'
        AND entidade_tipo IN ('Recebimento', 'Despesa')
        AND entidade_id IS NOT NULL;

      CREATE INDEX IF NOT EXISTS idx_extrato_conciliacoes_lancamento
        ON extrato_conciliacoes (tenant_id, extrato_lancamento_id);
    `,
  },
  {
    version: 29,
    name: 'idempotencia_das_entregas_parciais',
    sql: `
      ALTER TABLE entregas_pedido ADD COLUMN operacao_id TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_entregas_operacao
        ON entregas_pedido (tenant_id, operacao_id)
        WHERE operacao_id IS NOT NULL;
    `,
  },
  {
    version: 30,
    name: 'composicao_de_orcamentos_por_plates',
    sql: `
      ALTER TABLE pedidos ADD COLUMN modo_calculo TEXT NOT NULL DEFAULT 'Tradicional'
        CHECK (modo_calculo IN ('Tradicional', 'Plates'));

      CREATE TABLE IF NOT EXISTS pedido_plates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        pedido_id INTEGER NOT NULL,
        ordem INTEGER NOT NULL CHECK (ordem > 0),
        nome TEXT NOT NULL CHECK (length(trim(nome)) BETWEEN 1 AND 120),
        quantidade_pecas INTEGER NOT NULL CHECK (quantidade_pecas > 0),
        repeticoes INTEGER NOT NULL DEFAULT 1 CHECK (repeticoes > 0),
        tempo_execucao_minutos INTEGER NOT NULL CHECK (tempo_execucao_minutos > 0),
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (pedido_id, ordem),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_pedido_plates_pedido
        ON pedido_plates (tenant_id, pedido_id, ordem);

      CREATE TABLE IF NOT EXISTS pedido_plate_filamentos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        plate_id INTEGER NOT NULL,
        filamento_id INTEGER NOT NULL,
        gramas_por_execucao REAL NOT NULL CHECK (gramas_por_execucao > 0),
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (plate_id, filamento_id),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (plate_id) REFERENCES pedido_plates (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (filamento_id) REFERENCES filamentos (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_plate_filamentos_plate
        ON pedido_plate_filamentos (tenant_id, plate_id);
    `,
  },
  {
    version: 31,
    name: 'dimensionamento_automatico_de_plates',
    sql: `
      ALTER TABLE pedidos ADD COLUMN plates_dimensionamento TEXT NOT NULL DEFAULT 'Manual'
        CHECK (plates_dimensionamento IN ('Manual', 'Automatico'));

      ALTER TABLE pedido_plates ADD COLUMN capacidade_comercial INTEGER
        CHECK (capacidade_comercial IS NULL OR capacidade_comercial > 0);
      ALTER TABLE pedido_plates ADD COLUMN parcial_quantidade_comercial INTEGER
        CHECK (parcial_quantidade_comercial IS NULL OR parcial_quantidade_comercial > 0);
      ALTER TABLE pedido_plates ADD COLUMN parcial_tempo_segundos INTEGER
        CHECK (parcial_tempo_segundos IS NULL OR parcial_tempo_segundos > 0);

      ALTER TABLE pedido_plate_filamentos ADD COLUMN gramas_parcial REAL
        CHECK (gramas_parcial IS NULL OR gramas_parcial > 0);
    `,
  },
  {
    version: 32,
    name: 'producao_e_estoque_de_produtos_acabados',
    sql: `
      CREATE TABLE IF NOT EXISTS ordens_producao_estoque (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        produto_id INTEGER NOT NULL,
        produto_versao_id INTEGER NOT NULL,
        impressora_id INTEGER,
        codigo TEXT NOT NULL,
        identificacao_lote TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'Planejada'
          CHECK (status IN ('Planejada', 'Em produção', 'Conferência', 'Concluída', 'Cancelada', 'Falhou')),
        quantidade_planejada INTEGER NOT NULL CHECK (quantidade_planejada > 0),
        quantidade_por_plate INTEGER NOT NULL CHECK (quantidade_por_plate > 0),
        execucoes_planejadas INTEGER NOT NULL CHECK (execucoes_planejadas > 0),
        tempo_estimado_execucao_horas REAL NOT NULL CHECK (tempo_estimado_execucao_horas >= 0),
        data_prevista TEXT,
        observacoes TEXT,
        arquivos_referencia TEXT,
        quantidade_fabricada INTEGER,
        quantidade_aprovada INTEGER,
        quantidade_reprovada INTEGER,
        tempo_real_horas REAL,
        horas_trabalho_real REAL NOT NULL DEFAULT 0,
        desperdicios_observacoes TEXT,
        falhas INTEGER NOT NULL DEFAULT 0 CHECK (falhas >= 0),
        custos_adicionais REAL NOT NULL DEFAULT 0 CHECK (custos_adicionais >= 0),
        custo_materiais_real REAL,
        custo_energia_real REAL,
        custo_maquina_real REAL,
        custo_trabalho_real REAL,
        custo_total_real REAL,
        custo_unitario_real REAL,
        operacao_conclusao_id TEXT,
        iniciada_em TEXT,
        conferencia_em TEXT,
        concluida_em TEXT,
        cancelada_em TEXT,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (tenant_id, codigo),
        UNIQUE (tenant_id, identificacao_lote),
        UNIQUE (tenant_id, operacao_conclusao_id),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (produto_id) REFERENCES produtos_catalogo (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (produto_versao_id) REFERENCES produto_versoes (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (impressora_id) REFERENCES impressoras (id) ON UPDATE CASCADE ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ordens_producao_estoque_status
        ON ordens_producao_estoque (tenant_id, status, data_prevista);

      ALTER TABLE movimentos_estoque ADD COLUMN ordem_producao_estoque_id INTEGER
        REFERENCES ordens_producao_estoque (id) ON UPDATE CASCADE ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_movimentos_estoque_ordem_interna
        ON movimentos_estoque (tenant_id, ordem_producao_estoque_id);

      CREATE TABLE IF NOT EXISTS ordem_producao_estoque_filamentos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        ordem_id INTEGER NOT NULL,
        filamento_id INTEGER NOT NULL,
        gramas_previstas REAL NOT NULL DEFAULT 0 CHECK (gramas_previstas >= 0),
        gramas_reais REAL CHECK (gramas_reais IS NULL OR gramas_reais >= 0),
        custo_real REAL,
        UNIQUE (ordem_id, filamento_id),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (ordem_id) REFERENCES ordens_producao_estoque (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (filamento_id) REFERENCES filamentos (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );
      CREATE TABLE IF NOT EXISTS ordem_producao_estoque_insumos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        ordem_id INTEGER NOT NULL,
        insumo_id INTEGER NOT NULL,
        quantidade_prevista REAL NOT NULL DEFAULT 0 CHECK (quantidade_prevista >= 0),
        quantidade_real REAL CHECK (quantidade_real IS NULL OR quantidade_real >= 0),
        custo_unitario_real REAL,
        custo_real REAL,
        UNIQUE (ordem_id, insumo_id),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (ordem_id) REFERENCES ordens_producao_estoque (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (insumo_id) REFERENCES insumos (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );

      CREATE TABLE IF NOT EXISTS lotes_produtos_acabados (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        ordem_id INTEGER NOT NULL UNIQUE,
        produto_id INTEGER NOT NULL,
        produto_versao_id INTEGER NOT NULL,
        codigo TEXT NOT NULL,
        quantidade_produzida INTEGER NOT NULL CHECK (quantidade_produzida >= 0),
        quantidade_aprovada INTEGER NOT NULL CHECK (quantidade_aprovada > 0),
        quantidade_reprovada INTEGER NOT NULL DEFAULT 0 CHECK (quantidade_reprovada >= 0),
        custo_total REAL NOT NULL CHECK (custo_total >= 0),
        custo_unitario REAL NOT NULL CHECK (custo_unitario >= 0),
        fabricado_em TEXT NOT NULL,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (tenant_id, codigo),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (ordem_id) REFERENCES ordens_producao_estoque (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (produto_id) REFERENCES produtos_catalogo (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (produto_versao_id) REFERENCES produto_versoes (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_lotes_produtos_acabados_fifo
        ON lotes_produtos_acabados (tenant_id, produto_id, produto_versao_id, fabricado_em, id);

      CREATE TABLE IF NOT EXISTS reservas_produtos_acabados (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        pedido_id INTEGER NOT NULL,
        lote_id INTEGER NOT NULL,
        quantidade_reservada INTEGER NOT NULL CHECK (quantidade_reservada > 0),
        quantidade_saida INTEGER NOT NULL DEFAULT 0 CHECK (quantidade_saida >= 0),
        liberada_em TEXT,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (pedido_id, lote_id),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (lote_id) REFERENCES lotes_produtos_acabados (id) ON UPDATE CASCADE ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_reservas_produtos_acabados_pedido
        ON reservas_produtos_acabados (tenant_id, pedido_id, liberada_em);

      CREATE TABLE IF NOT EXISTS movimentos_produtos_acabados (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        usuario_id INTEGER NOT NULL,
        lote_id INTEGER NOT NULL,
        pedido_id INTEGER,
        entrega_id INTEGER,
        tipo TEXT NOT NULL CHECK (tipo IN ('Entrada', 'Saída', 'Perda', 'Ajuste entrada', 'Ajuste saída', 'Devolução')),
        quantidade INTEGER NOT NULL CHECK (quantidade > 0),
        custo_unitario REAL NOT NULL CHECK (custo_unitario >= 0),
        custo_total REAL NOT NULL CHECK (custo_total >= 0),
        operacao_id TEXT,
        motivo TEXT NOT NULL,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (tenant_id, operacao_id),
        FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (lote_id) REFERENCES lotes_produtos_acabados (id) ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON UPDATE CASCADE ON DELETE SET NULL,
        FOREIGN KEY (entrega_id) REFERENCES entregas_pedido (id) ON UPDATE CASCADE ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_movimentos_produtos_acabados_lote
        ON movimentos_produtos_acabados (tenant_id, lote_id, criado_em, id);
      CREATE INDEX IF NOT EXISTS idx_movimentos_produtos_acabados_pedido
        ON movimentos_produtos_acabados (tenant_id, pedido_id, criado_em, id);

      ALTER TABLE pedidos ADD COLUMN atendimento_tipo TEXT NOT NULL DEFAULT 'Encomenda'
        CHECK (atendimento_tipo IN ('Encomenda', 'Estoque'));
      ALTER TABLE pedidos ADD COLUMN custo_produto_acabado_estimado REAL NOT NULL DEFAULT 0
        CHECK (custo_produto_acabado_estimado >= 0);
      ALTER TABLE pedidos ADD COLUMN custo_produto_acabado_real REAL NOT NULL DEFAULT 0
        CHECK (custo_produto_acabado_real >= 0);

      CREATE TRIGGER IF NOT EXISTS trg_ordens_producao_estoque_atualizado_em
      AFTER UPDATE ON ordens_producao_estoque FOR EACH ROW BEGIN
        UPDATE ordens_producao_estoque
        SET atualizado_em = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        WHERE id = OLD.id;
      END;
    `,
  },
  {
    version: 33,
    name: 'custos_exatos_e_origem_devolucao_produto_acabado',
    sql: `
      ALTER TABLE lotes_produtos_acabados ADD COLUMN custo_total_centavos INTEGER NOT NULL DEFAULT 0
        CHECK (custo_total_centavos >= 0);
      UPDATE lotes_produtos_acabados
      SET custo_total_centavos = CAST(ROUND(custo_total * 100) AS INTEGER);

      ALTER TABLE movimentos_produtos_acabados ADD COLUMN custo_total_centavos INTEGER NOT NULL DEFAULT 0
        CHECK (custo_total_centavos >= 0);
      ALTER TABLE movimentos_produtos_acabados ADD COLUMN movimento_origem_id INTEGER
        REFERENCES movimentos_produtos_acabados (id) ON UPDATE CASCADE ON DELETE RESTRICT;
      UPDATE movimentos_produtos_acabados
      SET custo_total_centavos = CAST(ROUND(custo_total * 100) AS INTEGER);
      CREATE INDEX IF NOT EXISTS idx_movimentos_produtos_acabados_origem
        ON movimentos_produtos_acabados (tenant_id, movimento_origem_id);
    `,
  },
  {
    version: 34,
    name: 'monitoramento_local_bambu',
    sql: `
      CREATE TABLE IF NOT EXISTS impressoras_bambu (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
        impressora_id INTEGER NOT NULL REFERENCES impressoras(id) ON DELETE CASCADE,
        host TEXT NOT NULL,
        serial TEXT NOT NULL,
        codigo_cifrado TEXT NOT NULL,
        ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0,1)),
        atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (tenant_id, impressora_id),
        UNIQUE (tenant_id, serial)
      );
      CREATE TABLE IF NOT EXISTS impressoras_bambu_vinculos (
        tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
        impressora_id INTEGER NOT NULL REFERENCES impressoras(id) ON DELETE CASCADE,
        lote_id INTEGER NOT NULL REFERENCES lotes_producao(id) ON DELETE CASCADE,
        referencia_execucao TEXT NOT NULL CHECK (length(trim(referencia_execucao)) BETWEEN 1 AND 120),
        job_key TEXT NOT NULL,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        PRIMARY KEY (tenant_id, impressora_id)
      );
    `,
  },
  {
    version: 35,
    name: 'fechamentos_mensais_gerenciais',
    sql: `
      CREATE TABLE IF NOT EXISTS fechamentos_mensais (
        id INTEGER PRIMARY KEY,
        tenant_id INTEGER NOT NULL REFERENCES tenants(id),
        mes TEXT NOT NULL,
        versao INTEGER NOT NULL CHECK (versao > 0),
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
        responsavel TEXT NOT NULL,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        resumo_json TEXT NOT NULL CHECK (json_valid(resumo_json)),
        motivo TEXT NOT NULL,
        UNIQUE (tenant_id, mes, versao)
      );
    `,
  },
  {
    version: 36,
    name: 'custos_realizados_no_fechamento_do_pedido',
    sql: `
      CREATE TABLE pedido_custos_fechamento (
        pedido_id INTEGER PRIMARY KEY REFERENCES pedidos(id) ON DELETE CASCADE,
        registrado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        filamento REAL NOT NULL, insumos REAL NOT NULL, energia REAL NOT NULL, maquina REAL NOT NULL
      );
      CREATE TABLE pedido_filamentos_fechamento (
        linha_id INTEGER PRIMARY KEY REFERENCES pedido_filamentos(id) ON DELETE CASCADE,
        gramas REAL NOT NULL, preco_por_grama REAL NOT NULL
      );

      CREATE VIEW vw_custo_filamentos_pedido AS
      SELECT linha.*, CASE WHEN status = 'Finalizado' THEN
        COALESCE(fc.gramas * fc.preco_por_grama, linha.custo_calculado)
        ELSE gramas_utilizadas * preco_por_grama_atual END AS custo_real_calculado
      FROM (
        SELECT pf.*, f.ativo AS filamento_ativo, f.material || ' ' || f.cor AS nome, p.status,
          COALESCE(pf.consumo_real_gramas, pf.peso_gasto_gramas) AS gramas_utilizadas,
          f.preco_rolo / f.peso_rolo_gramas AS preco_por_grama_atual
        FROM pedido_filamentos pf JOIN pedidos p ON p.id = pf.pedido_id
        JOIN filamentos f ON f.id = pf.filamento_id AND f.tenant_id = p.tenant_id
      ) linha LEFT JOIN pedido_filamentos_fechamento fc ON fc.linha_id = linha.id;

      -- Base operacional vigente para pedidos abertos e para o instante da finalização.
      CREATE VIEW vw_custo_producao_pedido AS
      SELECT p.id AS pedido_id,
        COALESCE((SELECT SUM(gramas_utilizadas * preco_por_grama_atual)
          FROM vw_custo_filamentos_pedido WHERE pedido_id = p.id), 0) AS filamento,
        COALESCE((SELECT SUM(COALESCE(consumo_real, quantidade) * custo_unitario_snap)
          FROM pedido_insumos WHERE pedido_id = p.id), 0) AS insumos,
        CASE WHEN p.atendimento_tipo = 'Estoque' THEN 0 ELSE COALESCE(p.tempo_real_horas, p.tempo_impressao_horas)
          * COALESCE(i.potencia_w, t.potencia_impressora_w) / 1000 * t.tarifa_energia_kwh END AS energia,
        CASE WHEN p.atendimento_tipo = 'Estoque' THEN 0 ELSE COALESCE(p.tempo_real_horas, p.tempo_impressao_horas)
          * CASE WHEN i.custo_hora > 0 THEN i.custo_hora ELSE t.custo_hora_maquina END END AS maquina
      FROM pedidos p JOIN tenants t ON t.id = p.tenant_id
      LEFT JOIN impressoras i ON i.id = p.impressora_id AND i.tenant_id = p.tenant_id;

      -- A transição ocorre após a revisão e a baixa, na mesma transação, inclusive na entrega de estoque.
      CREATE TRIGGER trg_pedido_congelar_custos AFTER UPDATE OF status ON pedidos
      WHEN NEW.status = 'Finalizado' AND OLD.status <> 'Finalizado'
      BEGIN
        INSERT OR REPLACE INTO pedido_filamentos_fechamento (linha_id, gramas, preco_por_grama)
          SELECT id, gramas_utilizadas, preco_por_grama_atual FROM vw_custo_filamentos_pedido WHERE pedido_id = NEW.id;
        INSERT OR REPLACE INTO pedido_custos_fechamento (pedido_id, filamento, insumos, energia, maquina)
          SELECT pedido_id, filamento, insumos, energia, maquina FROM vw_custo_producao_pedido WHERE pedido_id = NEW.id;
      END;

      -- Sem registro de fechamento (legado/importação), conservar a base gravada no próprio pedido.
      CREATE VIEW vw_pedidos_custeados AS
      SELECT base.*, custo_producao_gerencial + adicionais +
        CASE WHEN status = 'Finalizado' THEN taxa_efetiva ELSE taxas_comissoes END AS custo_gerencial
      FROM (
        SELECT p.*, cf.registrado_em AS custo_congelado_em,
          COALESCE(cf.filamento + cf.insumos + cf.energia + cf.maquina,
            p.custo_filamento + p.custo_insumos + p.custo_energia + p.valor_reserva_maquina) AS custo_producao_gerencial,
          p.taxa_operacional + p.custo_embalagem + p.frete_pago + p.custo_extra_real +
            CASE WHEN p.atendimento_tipo = 'Estoque' THEN
              COALESCE(NULLIF(p.custo_produto_acabado_real, 0), p.custo_produto_acabado_estimado) ELSE 0 END AS adicionais,
          COALESCE((SELECT SUM(mc.taxa_valor) FROM mercado_pago_cobrancas mc
            WHERE mc.pedido_id = p.id AND mc.tenant_id = p.tenant_id AND mc.status IN ('Aprovado', 'Reembolsado')
          ), p.taxas_comissoes) AS taxa_efetiva
        FROM pedidos p LEFT JOIN pedido_custos_fechamento cf ON cf.pedido_id = p.id AND p.status = 'Finalizado'
      ) base;
    `,
  },
  {
    version: 37,
    name: 'previa_3mf_da_impressao_vinculada',
    sql: `
      ALTER TABLE impressoras_bambu_vinculos ADD COLUMN arquivo_3mf_id INTEGER
        REFERENCES arquivos_producao(id) ON DELETE SET NULL;
      ALTER TABLE impressoras_bambu_vinculos ADD COLUMN numero_plate INTEGER
        CHECK (numero_plate BETWEEN 1 AND 9999);
    `,
  },
  {
    version: 38,
    name: 'bambu_cloud_e_historico_de_previas',
    sql: `
      CREATE TABLE bambu_cloud (
        tenant_id INTEGER PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
        conexao TEXT NOT NULL UNIQUE,
        token_cifrado TEXT NOT NULL,
        expirada INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE bambu_cloud_previas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL REFERENCES bambu_cloud(tenant_id) ON DELETE CASCADE,
        impressora_id INTEGER NOT NULL REFERENCES impressoras(id) ON DELETE CASCADE,
        tarefa TEXT NOT NULL,
        nome TEXT NOT NULL,
        plate INTEGER NOT NULL,
        gramas REAL,
        png BLOB NOT NULL,
        criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(tenant_id, impressora_id, tarefa)
      );
    `,
  },
  {
    version: 39,
    name: 'capas_permanentes_e_vinculo_direto_do_kanban',
    sql: `
      CREATE TABLE pedido_capas_bambu (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL REFERENCES tenants(id),
        pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
        produto_id INTEGER,
        produto_versao_id INTEGER,
        origem TEXT NOT NULL CHECK (origem IN ('cloud','local','manual')),
        plate INTEGER NOT NULL CHECK (plate BETWEEN 1 AND 9999),
        png BLOB NOT NULL,
        criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX idx_capa_pedido ON pedido_capas_bambu(tenant_id,pedido_id,id DESC);
      CREATE INDEX idx_capa_produto ON pedido_capas_bambu(tenant_id,produto_id,produto_versao_id,id DESC);

      ALTER TABLE impressoras_bambu_vinculos RENAME TO vinculos_antes_kanban;
      CREATE TABLE impressoras_bambu_vinculos (
        tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
        impressora_id INTEGER NOT NULL REFERENCES impressoras(id) ON DELETE CASCADE,
        lote_id INTEGER REFERENCES lotes_producao(id) ON DELETE CASCADE,
        pedido_id INTEGER REFERENCES pedidos(id) ON DELETE CASCADE,
        referencia_execucao TEXT NOT NULL CHECK (length(trim(referencia_execucao)) BETWEEN 1 AND 120),
        job_key TEXT NOT NULL,
        tarefa TEXT,
        capa_id INTEGER REFERENCES pedido_capas_bambu(id) ON DELETE SET NULL,
        criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
        arquivo_3mf_id INTEGER REFERENCES arquivos_producao(id) ON DELETE SET NULL,
        numero_plate INTEGER CHECK (numero_plate BETWEEN 1 AND 9999),
        CHECK ((lote_id IS NULL) <> (pedido_id IS NULL)),
        PRIMARY KEY (tenant_id, impressora_id)
      );
      INSERT INTO impressoras_bambu_vinculos
        (tenant_id,impressora_id,lote_id,referencia_execucao,job_key,criado_em,arquivo_3mf_id,numero_plate)
      SELECT tenant_id,impressora_id,lote_id,referencia_execucao,job_key,criado_em,arquivo_3mf_id,numero_plate
        FROM vinculos_antes_kanban;
      DROP TABLE vinculos_antes_kanban;

      CREATE VIEW vw_capas_pedidos AS
      SELECT p.id AS pedido_id, p.tenant_id,
        (SELECT c.id FROM pedido_capas_bambu c WHERE c.tenant_id=p.tenant_id AND c.pedido_id=p.id
          ORDER BY c.id DESC LIMIT 1) AS capa_id,
        (SELECT c.id FROM pedido_capas_bambu c WHERE c.tenant_id=p.tenant_id
          AND c.produto_id=p.produto_id AND c.produto_versao_id IS p.produto_versao_id
          ORDER BY c.id DESC LIMIT 1) AS capa_produto_id
      FROM pedidos p;
    `,
  },
  {
    version: 40,
    name: 'foto_de_capa_por_pedido',
    sql: `
      CREATE TABLE pedido_fotos_capa (
        pedido_id INTEGER PRIMARY KEY REFERENCES pedidos(id) ON DELETE CASCADE,
        tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        arquivo_id INTEGER NOT NULL REFERENCES arquivos_producao(id) ON DELETE CASCADE,
        webp BLOB NOT NULL
      );
      CREATE INDEX idx_foto_capa_arquivo ON pedido_fotos_capa(tenant_id, arquivo_id);
    `,
  },
  {
    version: 41,
    name: 'composicao_kit_por_pedido',
    sql: 'ALTER TABLE pedidos ADD COLUMN composicao_kit TEXT;',
  },
  {
    version: 42,
    name: 'impressao_por_peca_do_kit',
    sql: 'ALTER TABLE pedidos ADD COLUMN impressao_por_peca INTEGER NOT NULL DEFAULT 0 CHECK (impressao_por_peca IN (0, 1));',
  },
  {
    version: 43,
    name: 'miniaturas_internas_kit',
    sql: `
      CREATE TABLE pedido_miniaturas_kit (
        pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
        tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        ordem INTEGER NOT NULL CHECK (ordem BETWEEN 1 AND 100),
        webp BLOB NOT NULL CHECK (length(webp) BETWEEN 1 AND 4500),
        PRIMARY KEY (pedido_id, ordem)
      );
    `,
  },
]

/** @param {import('better-sqlite3').Database} db */
export function applyMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    )
  `)

  const applied = db.prepare('SELECT 1 FROM schema_migrations WHERE version = ?')
  const markApplied = db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)')

  const applyOne = db.transaction((migration) => {
      // Revalida já sob bloqueio de escrita para evitar corrida entre workers.
      if (applied.get(migration.version)) return
      db.exec(migration.sql)
      markApplied.run(migration.version, migration.name)
  })

  for (const migration of migrations) {
    applyOne.immediate(migration)
  }
}
