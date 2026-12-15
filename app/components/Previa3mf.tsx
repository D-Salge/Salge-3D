"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import type { ResumoBambu } from "@/lib/bambu-monitor";

type Arquivo = { id: number; nome: string; versao: number };

const avisos = {
  aguardando: "Aguardando o nome do projeto na impressora.",
  buscando: "Buscando prévia na impressora…",
  ausente: "Projeto não encontrado. Confira a conexão com a Bambu Cloud ou salve os arquivos enviados no armazenamento externo.",
  semImagem: "A mesa atual não tem uma prévia legível no projeto.",
  varias: "Há várias mesas no projeto. Vincule a mesa correta para mostrar a prévia.",
  grande: "O projeto supera o limite de 96 MB da prévia automática.",
  acesso: "A impressora recusou o acesso aos arquivos. Confira as permissões locais.",
  indisponivel: "Não foi possível ler o projeto pela rede local.",
};

export function PreviaImpressao({ monitor, compacto = false }: { monitor: ResumoBambu; compacto?: boolean }) {
  const [falha, setFalha] = useState<string | null>(null);
  if (!monitor.dadosAtuais) return null;
  const direta = monitor.previaDireta;
  const manual = monitor.vinculo?.ativo && monitor.vinculo.previa;
  if (manual) return <Miniatura3mf key={`${monitor.jobKey}-${manual.arquivoId}-${manual.plate}`} {...manual} enquadrar={compacto}/>;
  if (!direta) return null;
  if (direta.estado === "pronta" && falha !== direta.id) return (
    <figure className="previa-3mf">
      <Image
        src={`/api/impressoras/monitoramento?impressora=${monitor.impressoraId}&previa=${direta.id}${compacto ? "&enquadrar=1" : ""}`}
        alt={`Mesa ${direta.plate} da impressão em ${monitor.nome}`}
        unoptimized width={600} height={600} onError={() => setFalha(direta.id)}
      />
      <figcaption>Mesa {direta.plate} · {direta.origem === "cloud" ? "Bambu Cloud" : "Direto da impressora"}
        {direta.gramas != null && ` · ${direta.gramas.toLocaleString("pt-BR")} g previstos`}
      </figcaption>
    </figure>
  );
  const mensagem = avisos[direta.estado === "pronta" ? "indisponivel" : direta.estado];
  return <p className="bambu-hint" role="status">
    {compacto && !["buscando", "aguardando"].includes(direta.estado) ? "Prévia indisponível" : mensagem}
  </p>;
}

export function Miniatura3mf({ arquivoId, plate, enquadrar = false }: {
  arquivoId: number; plate: number; enquadrar?: boolean;
}) {
  const [falhou, setFalhou] = useState(false);
  return (
    <figure className="previa-3mf">
      {falhou ? <p>Miniatura indisponível</p> : (
        <Image
          src={`/api/arquivos/${arquivoId}/previa?plate=${plate}${enquadrar ? "&enquadrar=1" : ""}`}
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
            {vinculando && <option value={0}>Usar prévia automática</option>}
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
  const [id, setId] = useState(0);
  if (!arquivos.length) return <p className="bambu-hint">A prévia automática usa o projeto da impressora. O anexo é opcional.</p>;
  return <>
    <label>
      Arquivo 3MF da impressão (opcional)
      <select value={id} onChange={e => setId(Number(e.target.value))}>
        <option value={0}>Usar prévia automática</option>
        {arquivos.map(a => <option key={a.id} value={a.id}>{a.nome} · v{a.versao}</option>)}
      </select>
    </label>
    {id > 0 && <Plates key={id} id={id} vinculando caminho={caminho} />}
  </>;
}
