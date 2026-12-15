"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { Cloud, History, X } from "lucide-react";
import { gerenciarBambuCloud } from "@/app/actions/bambu-cloud";

export type EstadoCloud = "conectada" | "desconectada" | "expirada";
type Item = { id: number; nome: string; impressora: string; data: string; plate: number; gramas: number | null };

export function BambuCloud({ estado, admin, atualizar }: {
  estado: EstadoCloud; admin: boolean; atualizar: () => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [etapa, setEtapa] = useState<"inicio" | "email" | "tfa" | "sair">("inicio");
  const [desafio, setDesafio] = useState("");
  const [senha, setSenha] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState("");
  const [aberto, setAberto] = useState(false);
  const [historico, setHistorico] = useState<Item[] | null>(null);
  const conectada = estado === "conectada";

  function abrir(sair = false) {
    setEtapa(sair ? "sair" : "inicio");
    setDesafio("");
    setSenha(false);
    setAviso("");
    setAberto(true);
    if (!dialog.current?.open) dialog.current?.showModal();
  }

  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (ocupado) return;
    setOcupado(true);
    const form = e.currentTarget;
    const dados = new FormData(form);
    const valor = (nome: string) => String(dados.get(nome) ?? "");
    try {
      const resposta = await gerenciarBambuCloud(etapa === "inicio"
        ? { acao: "iniciar", email: valor("email"), senha: valor("senha") }
        : etapa === "sair" ? { acao: "desconectar" }
          : { acao: "confirmar", codigo: valor("codigo").trim(), desafio });
      setAviso(resposta.mensagem);
      if (resposta.etapa === "erro") return;
      form.reset();
      if (resposta.etapa === "email" || resposta.etapa === "tfa") {
        setDesafio(resposta.desafio ?? "");
        setEtapa(resposta.etapa);
      } else {
        setHistorico(null);
        dialog.current?.close();
        await atualizar();
      }
    } catch {
      setAviso("Falha de comunicação com o ERP. Tente novamente.");
    } finally {
      setOcupado(false);
    }
  }

  async function verHistorico() {
    if (historico) return setHistorico(null);
    setOcupado(true);
    try {
      const res = await fetch("/api/impressoras/monitoramento?historico=lista", { cache: "no-store" });
      if (!res.ok) throw Error();
      setHistorico(await res.json());
    } catch { setAviso("Não foi possível abrir o histórico."); }
    finally { setOcupado(false); }
  }

  return <>
    <div className="bambu-cloud">
      <Cloud size={19} aria-hidden/>
      <div>
        <strong>Bambu Cloud</strong>
        <p className="bambu-hint" role="status">{conectada ? "Conectada · Prévia automática e consumo previsto"
          : estado === "expirada" ? "Sessão expirada. Reconecte a conta."
            : "Busque a imagem da peça sem depender do pendrive."}</p>
      </div>
      {estado !== "desconectada" && <button type="button" className="ops-text-link" onClick={verHistorico}
        aria-expanded={!!historico} disabled={ocupado}><History size={15}/> Histórico</button>}
      {admin && !conectada && <button className="studio-button" type="button" disabled={ocupado} onClick={() => abrir()}>
        {estado === "expirada" ? "Reconectar" : "Conectar Bambu Cloud"}</button>}
      {admin && estado !== "desconectada" && <button className="ops-text-link" type="button" disabled={ocupado}
        onClick={() => abrir(true)}>Desconectar</button>}
    </div>
    {aviso && !aberto && <p className="bambu-hint" role="status">{aviso}</p>}
    {historico && estado !== "desconectada" && <div className="bambu-cloud-history">
      {!historico.length && <p className="bambu-hint">As prévias recebidas da nuvem durante uma impressão aparecerão aqui.</p>}
      {historico.map(item => <figure key={item.id}>
        <Image unoptimized width={80} height={80} alt={item.nome} src={`/api/impressoras/monitoramento?historico=${item.id}`}/>
        <figcaption><strong>{item.nome}</strong><br/>{item.impressora} · Mesa {item.plate}
          {item.gramas !== null && ` · ${item.gramas.toLocaleString("pt-BR")} g previstos`}
          <br/>{new Date(item.data.replace(" ", "T") + "Z").toLocaleString("pt-BR")}</figcaption>
      </figure>)}
    </div>}
    {admin && <dialog className="bambu-modal bambu-cloud-dialog" ref={dialog}
      aria-label="Bambu Cloud" onCancel={e => { if (ocupado) e.preventDefault(); }}
      onClose={() => { dialog.current?.querySelector("form")?.reset(); setDesafio(""); setAberto(false); setAviso(""); }}>
      <form onSubmit={enviar}>
        <header><div><h2>{etapa === "sair" ? "Desconectar Bambu Cloud?" : "Conectar Bambu Cloud"}</h2>
          <p>{etapa === "sair" ? "O ERP vai apagar a sessão e o histórico da nuvem desta empresa. As imagens salvas nos pedidos serão mantidas. A impressão continua normalmente."
            : "Use a conta das impressoras. A empresa verá as prévias. O ERP guarda a sessão cifrada e as 20 últimas imagens."}</p></div>
          <button type="button" disabled={ocupado} aria-label="Fechar" onClick={() => dialog.current?.close()}><X size={18}/></button>
        </header>
        {etapa === "inicio" && <>
          <label>E-mail da conta Bambu<input type="email" name="email" autoComplete="username" required maxLength={254}/></label>
          {senha && <label>Senha da Bambu<input name="senha" type="password" required maxLength={256} autoComplete="current-password"/></label>}
          <button type="button" className="ops-text-link mt-3" disabled={ocupado} onClick={() => setSenha(!senha)}>
            {senha ? "Usar código por e-mail" : "Entrar com senha"}</button>
          <small>A senha e os códigos são usados somente para autenticar na Bambu. Use o ERP por HTTPS ou em localhost.</small>
        </>}
        {(etapa === "tfa" || etapa === "email") && <>
          <label key={etapa}>{etapa === "tfa" ? "Código do autenticador" : "Código do e-mail"}
            <input name="codigo" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,8}" maxLength={8} required/>
          </label>
          <button type="button" disabled={ocupado} className="ops-text-link mt-3" onClick={() => abrir()}>Recomeçar</button>
        </>}
        {aviso && <p className="bambu-notice" role="status">{aviso}</p>}
        <button type="submit" className="studio-button" disabled={ocupado}>
          {ocupado ? "Aguarde…" : etapa === "sair" ? "Desconectar e apagar prévias" :
            etapa === "inicio" ? (senha ? "Entrar" : "Enviar código por e-mail") : "Confirmar código"}</button>
      </form>
    </dialog>}
  </>;
}
