"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Maximize2, Timer } from "lucide-react";
import type { ResumoBambu } from "@/lib/bambu-monitor";
import type { DashboardVisual } from "@/app/actions/dashboard";
import { Miniatura3mf } from "./Previa3mf";
import { PrinterGlyph } from "./PrinterGlyph";

export function ImpressaoAtual({ bancada, monitores, erro }: {
  bancada: DashboardVisual["impressoras"]; monitores: ResumoBambu[]; erro: string;
}) {
  const [id,setId] = useState<number|null>(null);
  const ativos = erro ? [] : monitores.filter(m=>m.dadosAtuais && ["RUNNING","PREPARE","SLICING","PAUSE"].includes(m.estado ?? ""));
  const maquina = bancada.find(p=>p.id===id) ?? bancada.find(p=>ativos.some(m=>m.impressoraId===p.id))
    ?? bancada.find(p=>p.trabalho?.status==="Imprimindo") ?? bancada.find(p=>p.trabalho) ?? bancada[0];
  const indice = bancada.indexOf(maquina);
  const monitor = monitores.find(m=>m.impressoraId===maquina?.id);
  const atual = ativos.find(m=>m.impressoraId===maquina?.id);
  const vinculo = atual?.vinculo?.ativo ? atual.vinculo : null;
  const lote = maquina?.trabalho;
  const minutos = atual?.dados.minutosRestantes;
  const pct = atual?.dados.progresso ?? (!monitor && lote ? Math.min(100,100*lote.produzido/Math.max(lote.planejado,1)) : undefined);
  const estado = monitor ? (erro || !monitor.dadosAtuais ? "Sem leitura" : monitor.estadoTexto)
    : lote?.status ?? (maquina?.status === "Disponivel" ? "Disponível" : maquina?.status ?? "Sem máquina");
  const titulo = atual ? vinculo?.nome || atual.dados.arquivo || "Impressão sem vínculo"
    : monitor ? (monitor.dadosAtuais && !erro ? "Sem impressão ativa" : "Aguardando a impressora")
    : lote?.projeto ?? (maquina ? "Sem impressão em andamento" : "Cadastrar impressora");
  const destino = vinculo ? "/pedidos/"+vinculo.pedidoId : !monitor && lote ? "/pedidos/"+lote.pedidoId : "/impressoras";
  return <section className="sg-panel sg-machine">
    <div className="sg-between">
      <h2>Impressão atual</h2>
      <span className={`sg-badge ${atual?.estado==="RUNNING"?"success":""}`}>{estado}</span>
    </div>
    <div className="sg-stage">
      {bancada.length>1 && <button aria-label="Impressora anterior" onClick={()=>setId(bancada[(indice+bancada.length-1)%bancada.length].id)}><ChevronLeft size={18}/></button>}
      <Link href={destino} aria-label={titulo}>
        {vinculo?.previa ? <Miniatura3mf key={`${atual?.jobKey}-${vinculo.previa.arquivoId}-${vinculo.previa.plate}`} {...vinculo.previa}/>
          : <PrinterGlyph name={maquina?.nome ?? ""}/>}
      </Link>
      {bancada.length>1 && <button aria-label="Próxima impressora" onClick={()=>setId(bancada[(indice+1)%bancada.length].id)}><ChevronRight size={18}/></button>}
      <Link className="sg-enlarge" href="/impressoras" aria-label="Abrir monitoramento"><Maximize2 size={15}/></Link>
    </div>
    <div className="sg-between"><Link className="sg-part" href={destino}>{titulo}</Link>
      {pct!=null && <strong>{Math.round(pct)}%</strong>}</div>
    <div className="sg-track"><i style={{width:(pct??0)+"%"}}/></div>
    <div className="sg-between sg-caption"><span>{maquina?.nome ?? "Bancada vazia"}</span>
      {minutos != null ? <span><Timer size={13}/>{Math.floor(minutos/60)}h {Math.round(minutos%60)}min restantes</span>
        : !monitor && lote ? <span>{lote.produzido}/{lote.planejado} peças no ERP</span> : <Link href="/impressoras">Ver impressoras</Link>}
    </div>
  </section>;
}
