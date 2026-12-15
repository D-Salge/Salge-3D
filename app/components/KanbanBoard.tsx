"use client";

/**
 * app/components/KanbanBoard.tsx
 * Quadro Kanban interativo para gerenciar o status de produção.
 */

import { useContext, useEffect, useState, useTransition } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock3,
  Flag,
  Link2,
  Loader2,
  PackageCheck,
  Play,
} from "lucide-react";
import type { PedidoResumo } from "@/app/actions/pedidos";
import { atualizarStatusPedido } from "@/app/actions/pedidos";
import {
  atualizarPrioridadeProducao,
  moverPedidoNaFila,
} from "@/app/actions/planejamento";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CapaProduto } from "./CapaProduto";
import { LeiturasKanban } from "./BambuMonitor";
import { vincularImpressaoBambu } from "@/app/actions/bambu";
import type { ResumoBambu } from "@/lib/bambu-monitor";

interface KanbanBoardProps {
  pedidos: PedidoResumo[];
}

const COLUNAS = [
  { id: "Fila", label: "Na fila", dot: "bg-amber-400" },
  { id: "Imprimindo", label: "Imprimindo", dot: "bg-accent" },
  { id: "Acabamento", label: "Acabamento", dot: "bg-warning" },
  { id: "Finalizado", label: "Finalizado", dot: "bg-success" },
];

function duracao(minutos: number) {
  const total = Math.max(0, Math.round(minutos));
  const horas = Math.floor(total / 60);
  return horas ? `${horas}h ${String(total % 60).padStart(2, "0")}min` : `${total} min`;
}

function Progresso({ monitor }: { monitor: ResumoBambu }) {
  const { progresso, minutosRestantes } = monitor.dados;
  const pausa = monitor.estado === "PAUSE";
  return <div className="sg-job-live">
    <div><span>{monitor.nome} · {pausa ? "Pausada" : monitor.estadoTexto}</span>
      <b>{progresso != null ? `${Math.round(progresso)}%` : "—"}</b>
    </div>
    {progresso != null && <div className="sg-track" role="progressbar" aria-label={`Impressão em ${monitor.nome}`}
      aria-valuenow={progresso} aria-valuemin={0} aria-valuemax={100}><i style={{width: progresso + "%"}}/></div>}
    <span><Clock3 size={12}/>{minutosRestantes != null ? `Restam ${duracao(minutosRestantes)}` : "Tempo restante indisponível"}</span>
  </div>;
}

function VincularCartao({ pedido, monitor }: { pedido: PedidoResumo; monitor: ResumoBambu }) {
  const leituras = useContext(LeiturasKanban);
  const [confirmando, setConfirmando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  async function salvar() {
    if (!monitor.jobKey || !leituras || enviando) return;
    setEnviando(true);
    try {
      const r = await vincularImpressaoBambu({
        pedidoId: pedido.id, impressoraId: monitor.impressoraId, jobKey: monitor.jobKey,
        referencia: (monitor.dados.arquivo || monitor.nome).slice(0,120),
      });
      if (!r.success) setErro(r.message);
      await leituras.atualizar();
    } catch { setErro("Não foi possível confirmar a impressão. Atualize e tente de novo."); }
    finally { setEnviando(false); }
  }
  return <div className="sg-job-link">
    {!confirmando ? <button onClick={()=>setConfirmando(true)}><Link2 size={14}/> Vincular impressão</button> :
      <>
        <p>Salvar a imagem de <strong>{monitor.dados.arquivo || monitor.nome}</strong> no pedido #{pedido.id} e acompanhar a impressão?</p>
        {erro && <p role="alert">{erro}</p>}
        <div><button disabled={enviando} onClick={salvar}>{enviando ? "Vinculando…" : "Confirmar"}</button>
        <button disabled={enviando} onClick={()=>setConfirmando(false)}>Cancelar</button></div>
      </>}
  </div>;
}

export function KanbanBoard({ pedidos }: KanbanBoardProps) {
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  const leituras = useContext(LeiturasKanban);
  const monitores = leituras?.monitores ?? [];
  const ativos = monitores.filter(m => m.dadosAtuais && m.jobKey &&
    ["RUNNING","PAUSE","PREPARE","SLICING"].includes(m.estado ?? ""));
  const novasCapas = monitores.some(m => m.vinculo?.capaId && pedidos.some(p =>
    p.id === m.vinculo?.pedidoId && (p.capa_id ?? 0) < m.vinculo.capaId!));
  useEffect(() => {
    if (novasCapas) router.refresh();
  }, [novasCapas, router]);

  function handleAvancarStatus(pedidoId: number, statusAtual: string) {
    let proximo = "";
    if (statusAtual === "Fila") proximo = "Imprimindo";
    else if (statusAtual === "Imprimindo") proximo = "Acabamento";
    else if (statusAtual === "Acabamento") proximo = "Finalizado";

    if (!proximo) return;

    startTransition(async () => {
      const result = await atualizarStatusPedido(pedidoId, proximo);
      if (!result.success) alert(result.message);
      else router.refresh();
    });
  }

  function alterarPrioridade(
    pedidoId: number,
    prioridade: PedidoResumo["prioridade_producao"],
  ) {
    startTransition(async () => {
      const result = await atualizarPrioridadeProducao(pedidoId, prioridade);
      if (!result.success) alert(result.message);
      router.refresh();
    });
  }

  function mover(pedidoId: number, direcao: "subir" | "descer") {
    startTransition(async () => {
      const result = await moverPedidoNaFila(pedidoId, direcao);
      if (!result.success && !result.message.includes("limite"))
        alert(result.message);
      router.refresh();
    });
  }

  // Agrupa os pedidos por status
  const agrupados = COLUNAS.map((col) => ({
    ...col,
    items: pedidos.filter((p) => p.status === col.id),
  }));

  return (
    <div className="ops-kanban">
      {agrupados.map((col) => (
        <div key={col.id} className="ops-kanban-column">
          {/* Header da coluna */}
          <div className="ops-kanban-column-heading">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <span className={`size-2 rounded-full ${col.dot}`} />
              {col.label}
              {col.id === "Finalizado" && (
                <span className="ops-kanban-recent">Últimos 5</span>
              )}
            </div>
            <span className="rounded-full bg-subtle px-2 py-0.5 text-xs font-medium text-muted-foreground">
              {col.items.length}
            </span>
          </div>

          {/* Cards */}
          <div className="ops-kanban-list">
            {col.items.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center text-muted-foreground">
                <span className="text-xs">Nenhum pedido</span>
              </div>
            ) : (
              col.items.map((pedido) => {
                const vinculados = ativos.filter(m => m.vinculo?.ativo && m.vinculo.pedidoId === pedido.id);
                const maquina = ativos.find(m => m.impressoraId === pedido.impressora_id);
                const aoVivo = pedido.status === "Imprimindo" && vinculados.length > 0;
                const impressora = monitores.find(m => m.impressoraId === pedido.impressora_id);
                const aguardando = pedido.status === "Imprimindo" && !aoVivo && pedido.impressora_id != null &&
                  (leituras?.iniciando.includes(pedido.impressora_id) || impressora?.conexao === "Conectando" ||
                    impressora?.conexao === "Aguardando dados");
                return (
                <div key={pedido.id} className="ops-job-card">
                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <span className="text-[10px] font-mono text-muted-foreground">
                        #{pedido.id}
                      </span>
                      <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                        <Clock3 size={11} />
                        {duracao(pedido.tempo_impressao_horas * 60)}
                      </div>
                    </div>
                    <Link href={`/pedidos/${pedido.id}`}
                      className={pedido.status === "Imprimindo" ? "sg-job-picture sg-job-printing" : "sg-job-picture"}
                      aria-label={pedido.nome_da_peca}>
                      <CapaProduto arquivoId={pedido.arquivo_3mf_id} capaId={pedido.capa_id}
                        capaProdutoId={pedido.capa_produto_id}/>
                    </Link>
                    <Link
                      href={`/pedidos/${pedido.id}`}
                      className="text-sm font-semibold text-foreground leading-tight hover:text-accent"
                    >
                      {pedido.nome_da_peca}
                    </Link>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {pedido.cliente_nome}
                    </p>
                    {aguardando && <p className="sg-job-wait" role="status">
                      <Loader2 size={13} aria-hidden="true" className="motion-safe:animate-spin"/>
                      Aguardando dados da {pedido.impressora_nome || "impressora"}…
                    </p>}
                    {!aoVivo && !aguardando && <p className="mt-1 text-[10px] text-muted-foreground">
                      {pedido.impressora_nome || "Impressora não atribuída"}
                    </p>}
                    {aoVivo && vinculados.map(m => <Progresso monitor={m} key={m.impressoraId}/>)}
                    {!aoVivo && pedido.status === "Imprimindo" && maquina && !maquina.vinculo?.ativo && leituras?.podeVincular &&
                      <VincularCartao pedido={pedido} monitor={maquina} key={maquina.jobKey}/>}
                    <div className="mt-3 flex items-center gap-2">
                      <Flag
                        size={11}
                        className={
                          pedido.prioridade_producao === "Urgente"
                            ? "text-destructive"
                            : pedido.prioridade_producao === "Alta"
                              ? "text-warning"
                              : "text-muted-foreground"
                        }
                      />
                      <select
                        disabled={isPending || pedido.status === "Finalizado"}
                        value={pedido.prioridade_producao}
                        onChange={(event) =>
                          alterarPrioridade(
                            pedido.id,
                            event.target
                              .value as PedidoResumo["prioridade_producao"],
                          )
                        }
                        className="h-7 flex-1 rounded-md border border-border bg-background px-2 text-[10px] text-secondary-foreground disabled:opacity-40"
                      >
                        <option>Normal</option>
                        <option>Alta</option>
                        <option>Urgente</option>
                      </select>
                      {pedido.status === "Fila" && (
                        <div className="flex">
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => mover(pedido.id, "subir")}
                            className="rounded-l-md border border-border p-1.5 text-muted-foreground hover:text-foreground"
                            aria-label="Subir na fila"
                          >
                            <ChevronUp size={11} />
                          </button>
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => mover(pedido.id, "descer")}
                            className="rounded-r-md border border-l-0 border-border p-1.5 text-muted-foreground hover:text-foreground"
                            aria-label="Descer na fila"
                          >
                            <ChevronDown size={11} />
                          </button>
                        </div>
                      )}
                    </div>
                    {pedido.quantidade > 1 && (
                      <div className="mt-3 space-y-2 rounded-lg bg-subtle p-2.5">
                        <div>
                          <div className="mb-1 flex justify-between text-[9px] text-muted-foreground">
                            <span>Produzido</span>
                            <span>
                              {pedido.quantidade_produzida}/{pedido.quantidade}
                            </span>
                          </div>
                          <div className="h-1 overflow-hidden rounded bg-subtle">
                            <div
                              className="h-full bg-blue-400"
                              style={{
                                width: `${Math.min(100, (pedido.quantidade_produzida / pedido.quantidade) * 100)}%`,
                              }}
                            />
                          </div>
                        </div>
                        <div>
                          <div className="mb-1 flex justify-between text-[9px] text-muted-foreground">
                            <span>Entregue</span>
                            <span>
                              {pedido.quantidade_entregue}/{pedido.quantidade}
                            </span>
                          </div>
                          <div className="h-1 overflow-hidden rounded bg-subtle">
                            <div
                              className="h-full bg-accent"
                              style={{
                                width: `${Math.min(100, (pedido.quantidade_entregue / pedido.quantidade) * 100)}%`,
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Materiais - Badges com verificação de estoque */}
                  <div className="flex flex-wrap gap-1.5">
                    {pedido.materiais
                      .split("///")
                      .filter((m) => m !== "")
                      .map((matRaw, i) => {
                        const [nome, pesoStr, estoqueStr] = matRaw.split("|");
                        const peso = Number(pesoStr) || 0;
                        const estoque = Number(estoqueStr) || 0;
                        const semEstoque = estoque < peso;

                        return (
                          <div
                            key={i}
                            className={`flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wider ${
                              semEstoque
                                ? "border-red-500/30 bg-red-500/10 text-destructive"
                                : "border-border bg-subtle text-secondary-foreground"
                            }`}
                          >
                            <span>{nome}</span>
                            {semEstoque && (
                              <span
                                className="size-1.5 rounded-full bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.8)]"
                                title={`Estoque insuficiente (${estoque}g disponíveis, ${peso}g necessários)`}
                              />
                            )}
                          </div>
                        );
                      })}
                  </div>

                  {/* Ação (Avançar status) */}
                  {col.id !== "Finalizado" && (
                    <div className="mt-1 flex items-center justify-between">
                      <Link
                        href={`/pedidos/${pedido.id}`}
                        className="text-[10px] text-muted-foreground hover:text-accent"
                      >
                        Detalhes
                      </Link>
                      {col.id === "Acabamento" ? (
                        <Link
                          href={`/pedidos/${pedido.id}#fechamento`}
                          className="flex items-center gap-1.5 rounded-md bg-accent/10 px-2.5 py-1.5 text-[11px] font-medium text-accent transition hover:bg-accent/20"
                        >
                          <PackageCheck size={12} /> Revisar e finalizar
                        </Link>
                      ) : (
                        <button
                          onClick={() =>
                            handleAvancarStatus(pedido.id, pedido.status)
                          }
                          disabled={isPending}
                          className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-medium transition disabled:opacity-50
                            ${col.id === "Fila" ? "bg-blue-500/10 text-info hover:bg-blue-500/20" : ""}
                            ${col.id === "Imprimindo" ? "bg-accent/10 text-accent hover:bg-accent/20" : ""}
                          `}
                        >
                          {col.id === "Fila" && (
                            <>
                              <Play size={12} /> Iniciar Impressão
                            </>
                          )}
                          {col.id === "Imprimindo" && (
                            <>
                              <CheckCircle2 size={12} /> Concluir Impressão
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  )}
                </div>
                );
              })
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
