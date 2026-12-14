"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Boxes, Box, CalendarDays, ChevronDown, Database, Factory, Landmark,
  Layers3, LayoutDashboard, Package, PackageCheck, Printer, ReceiptText,
  Settings2, ShieldAlert, ShieldCheck, ShoppingBag, ShoppingCart, TrendingUp,
  Users, Wallet, X, type LucideIcon,
} from "lucide-react";

export type MenuProps = {
  pedidosEmProducao: number;
  faturamentoMes: number;
  metaMensal: number;
  admin: boolean;
};

type Item = [string, string, LucideIcon];
const grupos: [string, Item[]][] = [
  ["Principal", [
    ["/", "Visão geral", LayoutDashboard],
    ["/pedidos", "Pedidos", ShoppingBag],
    ["/orcamentos", "Orçamentos", ReceiptText],
    ["/clientes", "Clientes", Users],
  ]],
  ["Operação", [
    ["/producao", "Produção", Layers3],
    ["/impressoras", "Impressoras", Printer],
    ["/filamentos", "Estoque", Boxes],
    ["/produtos", "Catálogo", Box],
  ]],
  ["Gestão", [
    ["/financeiro", "Financeiro", Wallet],
    ["/agenda", "Agenda", CalendarDays],
  ]],
];
const outros: Item[] = [
  ["/insumos", "Insumos", Package],
  ["/estoque", "Movimentações", Database],
  ["/estoque/produtos-acabados", "Produtos acabados", PackageCheck],
  ["/compras", "Compras", ShoppingCart],
  ["/producao/estoque", "Produzir para estoque", Factory],
  ["/atendimento", "Qualidade e entrega", ShieldAlert],
  ["/relatorios", "Relatórios", TrendingUp],
  ["/financeiro/fiscal", "Fiscal e MEI", Landmark],
];

export function Marca() {
  return <span className="sg-brand">
    <span className="sg-mark" aria-hidden="true"><i/><i/><i/></span>
    <span>salge<b>3d</b></span>
  </span>;
}

export function Sidebar({ pedidosEmProducao, faturamentoMes, metaMensal, admin, fechar }: MenuProps & { fechar?: () => void }) {
  const pathname = usePathname();
  const extra: Item[] = admin ? [...outros, ["/auditoria", "Auditoria", ShieldCheck]] : outros;
  const ativo = (href: string) => pathname === href ||
    (["/pedidos","/orcamentos","/configuracoes"].includes(href) && pathname.startsWith(href + "/")) ||
    (href === "/financeiro" && pathname === "/financeiro/conciliacao");
  const pct = metaMensal > 0 ? Math.min(100, Math.max(0, 100 * faturamentoMes / metaMensal)) : 0;
  const brl = (v: number) => v.toLocaleString("pt-BR", {style:"currency",currency:"BRL",maximumFractionDigits:0});
  function item([href, label, Icon]: Item) {
    return <Link key={href} href={href} className="sg-nav" onClick={fechar}
      aria-label={label} title={label} aria-current={ativo(href) ? "page" : undefined}>
      <Icon size={17} /><span>{label}</span>
      {href === "/producao" && pedidosEmProducao > 0 && <b>{pedidosEmProducao}</b>}
    </Link>;
  }
  return <>
    <div className="sg-brand-row">
      <Link href="/" aria-label="Salge 3D, visão geral" onClick={fechar}><Marca /></Link>
      {fechar && <button type="button" aria-label="Fechar menu" onClick={fechar}><X size={19}/></button>}
    </div>
    <div className="sg-nav-list">
      {grupos.map(([titulo, itens]) => (
        <nav key={titulo} aria-label={titulo}>
          <p>{titulo}</p>{itens.map(item)}
        </nav>
      ))}
      <details key={pathname} open={extra.some(([href]) => ativo(href))}>
        <summary className="sg-nav" title="Mais módulos" aria-label="Mais módulos"><ChevronDown size={16}/><span>Mais módulos</span></summary>
        {extra.map(item)}
      </details>
    </div>
    <div className="sg-side-foot">
      <Link className="sg-goal" href="/financeiro" onClick={fechar} title="Faturamento no mês">
        <div>Meta mensal <strong>{metaMensal > 0 ? Math.round(pct) + "%" : "—"}</strong></div>
        <div className="sg-track"><i style={{ width: pct + "%" }}/></div>
        <small>{brl(faturamentoMes)}{metaMensal > 0 && " de " + brl(metaMensal)}</small>
      </Link>
      {admin && item(["/configuracoes","Configurações",Settings2])}
    </div>
  </>;
}
