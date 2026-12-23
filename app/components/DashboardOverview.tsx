import Link from "next/link";
import { ArrowRight, CalendarDays, Layers, Printer } from "lucide-react";
import type { DashboardStats, PedidoResumo } from "@/app/actions/pedidos";
import type { DashboardVisual } from "@/app/actions/dashboard";
import type { PendenciaCentral } from "@/app/actions/pendencias";
import { DashboardChart } from "./DashboardChart";
import { DashboardOrders } from "./DashboardOrders";
import { CentralPendencias } from "./CentralPendencias";
import { BambuMonitor } from "./BambuMonitor";

const moeda = (n: number) => n.toLocaleString("pt-BR", {style:"currency",currency:"BRL"});

export function DashboardOverview({stats,visual,pedidos,pendencias,children}: {
  children?: React.ReactNode;
  stats: DashboardStats; visual: DashboardVisual; pedidos: PedidoResumo[]; pendencias: PendenciaCentral[];
}) {
  return <div className="sg-overview">
    {children}
    <DashboardChart visual={visual}>
      <BambuMonitor bancada={visual.impressoras}/>
    </DashboardChart>
    <DashboardOrders pedidos={pedidos}/>
    <div className="sg-shortcuts">
      <Link href="/compras" className="sg-panel"><Layers size={19}/>
        <div>Estoque físico de filamento<small>{(visual.filamentoGramas/1000).toLocaleString("pt-BR",{maximumFractionDigits:2})} kg · {stats.estoqueBaixo ? stats.estoqueBaixo+" para repor":"Sem alertas"}</small></div>
        <ArrowRight size={15}/></Link>
      <Link href="/producao" className="sg-panel"><Printer size={19}/>
        <div>Produção<small>{stats.pedidosEmProducao} em andamento</small></div>
        <ArrowRight size={15}/></Link>
      <Link href="/agenda" className="sg-panel"><CalendarDays size={19}/>
        <div>Agenda<small>{stats.pedidosAtrasados ? stats.pedidosAtrasados+" em atraso":"Sem atrasos"}</small></div>
        <ArrowRight size={15}/></Link>
    </div>
    <section className="sg-panel sg-month">
      <div className="sg-between"><h2>Resultados do mês</h2><Link href="/financeiro">Financeiro <ArrowRight size={14}/></Link></div>
      <dl>{[
        ["Faturamento bruto",moeda(stats.faturamentoBruto)],["Custos totais",moeda(stats.custosTotais)],
        ["Lucro líquido",moeda(stats.lucroLiquido)],["Margem média",stats.margemMedia.toLocaleString("pt-BR",{maximumFractionDigits:1})+"%"],
        ["Ticket médio",moeda(stats.ticketMedio)],["Recebido no mês",moeda(stats.totalRecebidoMes)],
        ["Saldo total a receber",moeda(stats.inadimplenciaTotal)],
      ].map(([label,valor])=><div key={label}><dt>{label}</dt><dd>{valor}</dd></div>)}</dl>
    </section>
    <div id="pendencias"><CentralPendencias pendencias={pendencias}/></div>
  </div>;
}
