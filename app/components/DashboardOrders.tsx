"use client";

import { Fragment, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  Box,
  ChevronRight,
  CalendarDays,
  Layers,
  Search,
  UserRound,
} from "lucide-react";
import type { PedidoResumo } from "@/app/actions/pedidos";

const moeda = (n: number) =>
  n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const filtros = ["Todos", "Em produção", "Orçamentos", "Finalizados"] as const;
type Filtro = (typeof filtros)[number];
const estado = (pedido: PedidoResumo) =>
  pedido.orcamento_status === "Aprovado"
    ? pedido.status
    : pedido.orcamento_status;
const corresponde = (p: PedidoResumo, filtro: Filtro) =>
  filtro === "Todos" ||
  (filtro === "Em produção" &&
    p.orcamento_status === "Aprovado" &&
    ["Fila", "Imprimindo", "Acabamento"].includes(p.status)) ||
  (filtro === "Orçamentos" &&
    ["Rascunho", "Enviado"].includes(p.orcamento_status)) ||
  (filtro === "Finalizados" &&
    p.orcamento_status === "Aprovado" &&
    p.status === "Finalizado");
const data = (valor: string | null) =>
  valor
    ? new Date(`${valor.slice(0, 10)}T12:00:00Z`).toLocaleDateString("pt-BR", {
        day: "2-digit",
        month: "short",
        timeZone: "UTC",
      })
    : "Sem previsão";
const normalizar = (valor: string) =>
  valor
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR");
function corStatus(pedido: PedidoResumo) {
  const status = estado(pedido);
  return ["Finalizado", "Aprovado"].includes(status)
    ? "success"
    : ["Cancelado", "Recusado", "Expirado"].includes(status)
      ? "danger"
      : ["Fila", "Rascunho", "Enviado"].includes(status)
        ? "warning"
        : "accent";
}

export function DashboardOrders({ pedidos, completo = false }: { pedidos: PedidoResumo[]; completo?: boolean }) {
  const [filtro, setFiltro] = useState<Filtro>("Todos");
  const [busca, setBusca] = useState("");
  const [selecionadoId, setSelecionadoId] = useState<number | null>(null);
  const termo = normalizar(busca.trim());
  const visiveis = pedidos.filter(
    (p) =>
      corresponde(p, filtro) &&
      normalizar(
        `${p.nome_da_peca} ${p.cliente_nome} ${p.numero_orcamento ?? p.id}`,
      ).includes(termo),
  );
  // A selection must always belong to the current filter, including after a refresh.
  const selecionado =
    visiveis.find((p) => p.id === selecionadoId) ?? visiveis[0];

  const [aberto, setAberto] = useState(false);
  const [filtrando, setFiltrando] = useState(false);
  const [falhas, setFalhas] = useState<number[]>([]);
  const expandido = completo || filtrando;
  const linhas = expandido ? visiveis : visiveis.slice(0, 5);

  return (
    <section className="sg-panel sg-orders" aria-labelledby="pedidos-title">
      <div className="sg-between sg-orders-head">
        <h2 id="pedidos-title">{completo ? "Lista de pedidos" : "Pedidos recentes"}</h2>
        <div className="sg-actions">
          {!completo && <button aria-label="Filtrar pedidos recentes" aria-pressed={filtrando} onClick={()=>{
            setFiltrando(!filtrando); setBusca(""); setFiltro("Todos"); setAberto(false);
          }}><Search size={16}/></button>}
          {completo ? <Link href="/produtos?aba=vendas">Ver vendas <ArrowRight size={14}/></Link>
            : <Link href="/pedidos">Ver todos <ArrowRight size={14}/></Link>}
        </div>
      </div>
      <div className="sg-order-filters" hidden={!expandido}>
        <input type="search" value={busca} onChange={e=>setBusca(e.target.value)}
          placeholder="Pedido, produto ou cliente" aria-label="Buscar nos pedidos desta página"/>
        <div role="group" aria-label="Filtrar pedidos">
          {filtros.map(item=><button key={item} aria-pressed={filtro===item}
            onClick={()=>setFiltro(item)}>{item} <span>{pedidos.filter(p=>corresponde(p,item)).length}</span></button>)}
        </div>
      </div>
      {selecionado ? <>
        <div className="sg-order-row sg-order-labels" aria-hidden="true">
          <span>Nº</span><span>Produto</span><span>Cliente</span><span>Status</span><span>Valor</span><span/>
        </div>
        {linhas.map(p=>{
          const capa = p.capa_id ?? (!p.arquivo_3mf_id ? p.capa_produto_id : null);
          const id = capa ? -capa : p.arquivo_3mf_id;
          const ativa=aberto && selecionado.id===p.id;
          return <Fragment key={p.id}>
            <button className="sg-order-row" aria-controls="pedido-preview"
            aria-expanded={ativa} onClick={()=>{setSelecionadoId(p.id);setAberto(!ativa)}}>
            <span title={p.numero_orcamento ?? String(p.id)}>{p.numero_orcamento || "#"+p.id}</span>
            <span><i className="sg-thumb">{id&&!falhas.includes(id)?
              <Image alt="" src={capa ? `/api/impressoras/monitoramento?capaPedido=${capa}` : `/api/arquivos/${id}/previa?plate=capa`} unoptimized width={36} height={36} onError={()=>setFalhas(v=>[...v,id])}/>:
              <Box size={18}/>}</i><b>{p.nome_da_peca}</b></span>
            <span>{p.cliente_nome}</span>
            <span className={`sg-badge ${corStatus(p)}`}>{estado(p)==="Fila"?"Na fila":estado(p)}</span>
            <span>{moeda(p.valor_total_cobrado)}</span>
            <ChevronRight size={15}/>
          </button>
          {p.id === selecionado.id && <article id="pedido-preview" className="sg-preview" hidden={!aberto} aria-live="polite">
          <div className="sg-between">
            <h3>{selecionado.nome_da_peca} · {selecionado.cliente_nome}</h3>
            <Link href={`/pedidos/${selecionado.id}`}>Abrir pedido <ArrowRight size={15}/></Link>
          </div>
          <div className="sg-preview-info">
            <span><UserRound size={15}/>{selecionado.quantidade} un. · {selecionado.impressora_nome || "Impressora não atribuída"}</span>
            <span><Layers size={15}/>{selecionado.materiais || "Não informado"}</span>
            <span><CalendarDays size={15}/>{data(selecionado.data_entrega)} · {selecionado.quantidade_entregue} entregues</span>
          </div>
          <dl>
            <div><dt>Valor total</dt><dd>{moeda(selecionado.valor_total_cobrado)}</dd></div>
            <div><dt>Recebido</dt><dd>{moeda(selecionado.total_recebido)}</dd></div>
            <div><dt>{selecionado.orcamento_status==="Aprovado" && selecionado.status!=="Cancelado" ? "A receber" : "Saldo estimado"}</dt>
              <dd>{moeda(Math.max(0,selecionado.valor_total_cobrado-selecionado.total_recebido))}</dd></div>
          </dl>
          </article>}
          </Fragment>;
        })}
      </> : <div className="sg-empty">
        <Box size={24}/><p>{pedidos.length ? "Nenhum pedido recente corresponde à busca ou ao filtro." : "Cadastre seu primeiro pedido para acompanhar os detalhes por aqui."}</p>
        <Link href="/orcamentos">Novo orçamento <ArrowRight size={14}/></Link>
      </div>}
      {!completo && <Link href="/produtos?aba=vendas" className="sg-sales-link">Vendas por produto <ArrowRight size={14}/></Link>}
    </section>
  );
}
