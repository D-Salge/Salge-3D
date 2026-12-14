"use client";

import { useRef, useState, type ReactNode } from "react";
import { Bell, LogOut, PanelLeft, Menu } from "lucide-react";
import Link from "next/link";
import { BuscaGlobal } from "./BuscaGlobal";
import { ThemeToggle } from "./ThemeToggle";
import { Marca, Sidebar, type MenuProps } from "./Sidebar";

export function DashboardHeader({ nome, alertas, children, ...menu }: MenuProps & {
  nome: string; alertas: number; children: ReactNode;
}) {
  const [compacto, setCompacto] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <div className={`erp-workspace sg-shell ${compacto ? "sg-compact" : ""}`}>
      <a href="#conteudo" className="sg-skip">Ir para o conteúdo</a>
      <aside className="sg-sidebar" id="menu-lateral" aria-label="Menu principal">
        <Sidebar {...menu}/>
      </aside>
      <dialog ref={dialog} className="sg-drawer" aria-label="Todos os módulos"
        onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
        <div><Sidebar {...menu} fechar={() => dialog.current?.close()} /></div>
      </dialog>
      <div className="sg-body">
        <header className="sg-topbar">
          <button className="sg-collapse" type="button" aria-controls="menu-lateral" aria-expanded={!compacto}
            aria-label={compacto ? "Expandir menu" : "Recolher menu"} onClick={() => setCompacto(!compacto)}>
            <PanelLeft size={18}/>
          </button>
          <button className="sg-mobile" type="button" aria-label="Abrir menu" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}><Menu size={20}/></button>
          <Link className="sg-mobile" href="/" aria-label="Salge 3D"><Marca /></Link>
          <span className="sg-divider"/>
          <BuscaGlobal/>
          <ThemeToggle/>
          <Link href="/#pendencias" aria-label="Central de pendências" title="Central de pendências" className={alertas ? "sg-alert" : ""}><Bell size={18}/></Link>
          <span className="sg-divider"/>
          <span className="sg-avatar" title={nome} aria-label={nome}>
            {nome.trim().split(/\s+/).slice(0, 2).map(parte => parte[0]).join("").toUpperCase()}
          </span>
          <a href="/logout" title="Sair" aria-label="Sair"><LogOut size={16}/></a>
        </header>
        <main id="conteudo" className="studio-content">{children}</main>
      </div>
    </div>
  );
}
