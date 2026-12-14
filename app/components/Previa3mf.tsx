"use client";

import Image from "next/image";
import { useEffect, useState } from "react";

type Arquivo = { id: number; nome: string; versao: number };

export function Miniatura3mf({ arquivoId, plate }: { arquivoId: number; plate: number }) {
  const [falhou, setFalhou] = useState(false);
  return (
    <figure className="previa-3mf">
      {falhou ? <p>Miniatura indisponível</p> : (
        <Image
          src={`/api/arquivos/${arquivoId}/previa?plate=${plate}`}
          alt={`Prévia da plate ${plate} no arquivo 3MF`}
          width={600} height={600} unoptimized
          onError={() => setFalhou(true)}
        />
      )}
      <figcaption>Plate {plate} · Prévia do 3MF</figcaption>
    </figure>
  );
}

// O componente é remontado ao trocar de arquivo. Uma resposta atrasada de
// um projeto anterior nunca pode escolher a plate do próximo.
function Plates({ id, vinculando, caminho }: { id: number; vinculando?: boolean; caminho?: string }) {
  const [plates, setPlates] = useState<number[] | null>(null);
  const [plate, setPlate] = useState(0);
  const [erro, setErro] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function carregar() {
      try {
        const response = await fetch(`/api/arquivos/${id}/previa`, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const dados: { plates: number[] } = await response.json();
        if (controller.signal.aborted) return;
        const lista = dados.plates;
        const indicada = Number(caminho?.split(/[\\/]/).pop()?.match(/^plate_(\d+)\.gcode$/i)?.[1]);
        const sugestao = indicada ? (lista.includes(indicada) ? indicada : 0)
          : lista.length === 1 || !vinculando ? lista[0] : 0;
        setPlate(sugestao || 0);
        setPlates(lista);
      } catch {
        if (!controller.signal.aborted) setErro(true);
      }
    }
    void carregar();
    return () => controller.abort();
  }, [id, caminho, vinculando]);

  if (erro) return <p className="bambu-hint" role="status">Não foi possível ler as plates.</p>;
  if (!plates) return <p className="bambu-hint" role="status">Buscando miniaturas…</p>;
  if (!plates.length) return <p className="bambu-hint">Este arquivo não tem miniaturas de plates disponíveis.</p>;
  return (
    <div className="seletor-3mf">
      {(vinculando || plates.length > 1) && (
        <label>
          Plate do arquivo
          <select value={plate} onChange={e => setPlate(Number(e.target.value))}>
            {vinculando && <option value={0}>Sem prévia</option>}
            {plates.map(n => <option key={n} value={n}>Plate {n}</option>)}
          </select>
        </label>
      )}
      {plate > 0 && <>
        {vinculando && <>
          <input type="hidden" name="arquivo3mf" value={id} />
          <input type="hidden" name="plate3mf" value={plate} />
        </>}
        <Miniatura3mf key={plate} arquivoId={id} plate={plate} />
      </>}
      {vinculando && <small>Confira se a imagem corresponde à impressão atual antes de vincular.</small>}
    </div>
  );
}

export function PreviaArquivoPedido({ id }: { id: number }) {
  const [aberto, setAberto] = useState(false);
  return (
    <details className="arquivo-3mf" onToggle={e => setAberto(e.currentTarget.open)}>
      <summary>Ver plates do 3MF</summary>
      {aberto && <Plates id={id} />}
    </details>
  );
}

export function EscolherPrevia({ arquivos, caminho }: { arquivos: Arquivo[]; caminho?: string }) {
  const [id, setId] = useState(arquivos.length === 1 ? arquivos[0].id : 0);
  if (!arquivos.length) return <p className="bambu-hint">Para exibir a peça, anexe um 3MF ao pedido. Você pode vincular sem prévia.</p>;
  return <>
    <label>
      Arquivo 3MF da impressão (opcional)
      <select value={id} onChange={e => setId(Number(e.target.value))}>
        <option value={0}>Sem arquivo</option>
        {arquivos.map(a => <option key={a.id} value={a.id}>{a.nome} · v{a.versao}</option>)}
      </select>
    </label>
    {id > 0 && <Plates key={id} id={id} vinculando caminho={caminho} />}
  </>;
}
