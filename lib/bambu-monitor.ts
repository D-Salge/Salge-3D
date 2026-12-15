import "server-only";
import { connect } from "mqtt";
import { createHash } from "node:crypto";
import db from "@/lib/db";
import { criarMonitorBambu } from "@/lib/bambu-conexao.mjs";
import { criarPreviaBambu } from "@/lib/bambu-previa.mjs";
import { buscarNuvem, tarefaAtual } from "@/lib/bambu-cloud.mjs";
import { chaveBambu, decifrarCodigoBambu } from "@/lib/bambu-segredos.mjs";
import {
  listarConfiguracoesBambu,
  obterVinculoBambu,
  salvarCapaVinculada,
} from "@/lib/bambu-repositorio.mjs";

export interface DadosBambu {
  progresso?: number;
  minutosRestantes?: number;
  camada?: number;
  camadasTotal?: number;
  bicoAtual?: number;
  bicoAlvo?: number;
  mesaAtual?: number;
  mesaAlvo?: number;
  camaraAtual?: number;
  arquivo?: string;
  caminhoArquivo?: string;
  erroImpressao?: number;
}
export type PreviaDireta =
  | { estado: "pronta"; id: string; plate: number; origem: "local" | "cloud"; gramas: number | null }
  | { estado: "aguardando" | "buscando" | "ausente" | "semImagem" | "varias" | "grande" | "acesso" | "indisponivel" };

export interface ResumoBambu {
  previaDireta: PreviaDireta | null;
  impressoraId: number;
  nome: string;
  conexao: string;
  atualizadoEm: string | null;
  dadosAtuais: boolean;
  mensagem: string;
  estado: string | null;
  estadoTexto: string;
  jobKey: string | null;
  dados: DadosBambu;
  vinculo: {
    ativo: boolean;
    loteId: number | null;
    capaId: number | null;
    codigo: string;
    referencia: string;
    nome: string;
    pedidoId: number;
    pedido: string | null;
    previa: { arquivoId: number; plate: number } | null;
  } | null;
}
type Configuracao = {
  impressora_id: number;
  tenant_id: number;
  nome: string;
  host: string;
  serial: string;
  codigo_cifrado: string;
};
type Monitor = ReturnType<typeof criarMonitorBambu>;
type Entry = {
  monitor: Monitor;
  previa: ReturnType<typeof criarPreviaBambu>;
  signature: string;
  ultimoAcesso: number;
};

function fechar(entry: Entry) {
  entry.previa.limpar();
  entry.monitor.fechar();
}
declare global {
  var __salgeBambu:
    | { entradas: Map<string, Entry>; limpeza: ReturnType<typeof setInterval> }
    | undefined;
}

function pool() {
  if (!globalThis.__salgeBambu) {
    const entradas = new Map<string, Entry>();
    const limpeza = setInterval(() => {
      for (const [id, entry] of entradas)
        if (Date.now() - entry.ultimoAcesso > 120000) {
            fechar(entry);
          entradas.delete(id);
        }
    }, 30000);
    limpeza.unref();
    globalThis.__salgeBambu = { entradas, limpeza };
  }
  return globalThis.__salgeBambu.entradas;
}

export function desconectarMonitorBambu(
  tenantId: number,
  impressoraId: number,
) {
  const entries = pool(),
    id = `${tenantId}:${impressoraId}`;
  const entry = entries.get(id);
  if (entry) fechar(entry);
  entries.delete(id);
}

function conexaoCloud(tenantId: number) {
  const conta = db.prepare("SELECT conexao FROM bambu_cloud WHERE tenant_id=?").get(tenantId) as {conexao:string} | undefined;
  return conta?.conexao ?? null;
}

export function obterMonitoramentoBambu(tenantId: number): ResumoBambu[] {
  const conexao = conexaoCloud(tenantId);
  const configs = listarConfiguracoesBambu(db, tenantId) as Configuracao[];
  const entries = pool(),
    validos = new Set(configs.map((c) => `${tenantId}:${c.impressora_id}`));
  for (const [id, entry] of entries)
    if (id.startsWith(`${tenantId}:`) && !validos.has(id)) {
      fechar(entry);
      entries.delete(id);
    }
  return configs.map((config) => {
    const id = `${tenantId}:${config.impressora_id}`;
    const signature = createHash("sha256")
      .update(`${config.host}|${config.serial}|${config.codigo_cifrado}`)
      .digest("hex");
    try {
      let entry = entries.get(id);
      if (entry && entry.signature !== signature) {
        fechar(entry);
        entries.delete(id);
        entry = undefined;
      }
      if (!entry) {
        const accessCode = decifrarCodigoBambu(
          config.codigo_cifrado,
          chaveBambu(db.name),
          id,
        );
        const credenciais = { host: config.host, serial: config.serial, accessCode };
        entry = {
          monitor: criarMonitorBambu(credenciais, { conectar: connect }),
          previa: criarPreviaBambu(credenciais, undefined, Date.now,
            (conta: string, dados: DadosBambu, mesa: number | undefined, signal: AbortSignal) =>
              buscarNuvem(db, tenantId, config.impressora_id, config.serial, conta, dados, mesa, signal)),
          signature,
          ultimoAcesso: Date.now(),
        };
        entries.set(id, entry);
      }
      entry.ultimoAcesso = Date.now();
      const snapshot = entry.monitor.snapshot();
      const link = obterVinculoBambu(db, tenantId, config.impressora_id);
      const previaDireta = entry.previa.atualizar(snapshot, conexao);
      const ativo = Boolean(link && snapshot.dadosAtuais &&
        ["RUNNING", "PREPARE", "SLICING", "PAUSE"].includes(snapshot.estado ?? "") &&
        (link.tarefa ? link.tarefa === tarefaAtual(snapshot.dados) : snapshot.jobKey === link.jobKey));
      if (ativo && !link.capaId && !link.arquivoId && previaDireta?.estado === "pronta") {
        const png = entry.previa.imagem(snapshot, previaDireta.id, conexao);
        if (png) link.capaId = salvarCapaVinculada(db, tenantId, config.impressora_id, link, {
          png, plate: previaDireta.plate, origem: previaDireta.origem,
        });
      }
      return {
        impressoraId: config.impressora_id,
        nome: config.nome,
        ...snapshot,
        previaDireta,
        vinculo: link
          ? {
              loteId: link.loteId,
              capaId: link.capaId,
              codigo: link.codigo,
              referencia: link.referencia,
              nome: link.nome,
              pedidoId: link.pedidoId,
              pedido: link.pedido,
              previa: link.arquivoId && link.plate && ativo
                ? { arquivoId: link.arquivoId, plate: link.plate }
                : null,
              ativo,
            }
          : null,
      } as ResumoBambu;
    } catch {
      return {
        impressoraId: config.impressora_id,
        nome: config.nome,
        conexao: "Erro",
        previaDireta: null,
        atualizadoEm: null,
        dadosAtuais: false,
        mensagem:
          "Reconfigure o código de acesso local em Impressoras. A chave local pode ter sido movida ou restaurada separadamente.",
        estado: null,
        estadoTexto: "Sem dados",
        jobKey: null,
        dados: {},
        vinculo: null,
      };
    }
  });
}

export function obterImagemBambu(tenantId: number, impressoraId: number, id: string): Buffer | null {
  const resumo = obterMonitoramentoBambu(tenantId).find(m => m.impressoraId === impressoraId);
  if (resumo?.previaDireta?.estado !== "pronta" || resumo.previaDireta.id !== id) return null;
  const entry = pool().get(`${tenantId}:${impressoraId}`);
  return entry?.previa.imagem(entry.monitor.snapshot(), id, conexaoCloud(tenantId)) ?? null;
}
