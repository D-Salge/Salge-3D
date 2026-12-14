import type { Metadata } from "next";
import { getDashboardStats, getPedidosRecentes } from "@/app/actions/pedidos";
import { getCentralPendencias } from "@/app/actions/pendencias";
import { getDespesasRecorrentes } from "@/app/actions/despesas";
import { getDashboardVisual } from "@/app/actions/dashboard";
import { DashboardOverview } from "@/app/components/DashboardOverview";
import { exigirSessao } from "@/lib/session";

export const metadata: Metadata = {
  title: "Visão Geral",
  description: "Resumo de pedidos, recebimentos e produção.",
};

export default async function VisaoGeralPage() {
  await exigirSessao();
  await getDespesasRecorrentes();
  const [stats, pedidos, pendencias, visual] = await Promise.all([
    getDashboardStats(),
    getPedidosRecentes(10),
    getCentralPendencias(),
    getDashboardVisual(),
  ]);
  return (
    <DashboardOverview
      stats={stats}
      pedidos={pedidos}
      pendencias={pendencias}
      visual={visual}
    />
  );
}
