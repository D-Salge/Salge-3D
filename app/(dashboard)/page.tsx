import type { Metadata } from "next";
import { getDashboardStats, getPedidosRecentes } from "@/app/actions/pedidos";
import { getCentralPendencias } from "@/app/actions/pendencias";
import { getDespesasRecorrentes } from "@/app/actions/despesas";
import { getDashboardVisual } from "@/app/actions/dashboard";
import { DashboardOverview } from "@/app/components/DashboardOverview";
import { exigirSessao } from "@/lib/session";
import { PrimeirosPassos } from "@/app/components/PrimeirosPassos";
import { getFilamentosLista } from "@/app/actions/filamentos";
import { getConfiguracoes } from "@/app/actions/configuracoes";
import db from "@/lib/db";

export const metadata: Metadata = {
  title: "Visão Geral",
  description: "Resumo de pedidos, recebimentos e produção.",
};

export default async function VisaoGeralPage() {
  const { perfil, tenantId } = await exigirSessao();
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
    >
      {perfil !== "visualizador" && <Assistente tenantId={tenantId} admin={perfil === "admin"} />}
    </DashboardOverview>
  );
}

async function Assistente({ tenantId, admin }: { tenantId: number; admin: boolean }) {
  const filamentos = await getFilamentosLista();
  const temPecas = !!db.prepare("SELECT 1 FROM produtos_catalogo WHERE tenant_id = ? AND ativo = 1 LIMIT 1").get(tenantId);
  const config = admin ? await getConfiguracoes() : null;
  const base = config && {
    tarifa_energia_kwh: config.tarifa_energia_kwh,
    potencia_impressora_w: config.potencia_impressora_w,
    custo_hora_maquina: config.custo_hora_maquina,
    valor_hora_trabalho: config.valor_hora_trabalho,
  };
  const precoPendente = !!base && (!base.valor_hora_trabalho || !base.tarifa_energia_kwh ||
    !base.potencia_impressora_w || !base.custo_hora_maquina) &&
    !db.prepare("SELECT 1 FROM auditoria WHERE tenant_id = ? AND acao = 'BASE_PRECO' LIMIT 1").get(tenantId);
  return <PrimeirosPassos filamentos={filamentos} base={base} temPecas={temPecas} precoPendente={precoPendente} />;
}
