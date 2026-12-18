"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import type { ResumoBambu } from "@/lib/bambu-monitor";

type Arquivo = { id: number; nome: string; versao: number };
type Cor = { nome: string; hex: string };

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

export function Miniatura3mf({ arquivoId, plate, enquadrar = false, cor }: {
  arquivoId: number; plate: number | "capa"; enquadrar?: boolean; cor?: Cor;
}) {
  const [falhou, setFalhou] = useState(false);
  const legenda = plate === "capa" ? "Prévia do modelo 3MF" : `Plate ${plate} · Prévia do 3MF`;
  if (falhou) return <p className="bambu-hint" role="status">Prévia indisponível para este arquivo.</p>;
  return (
    <figure className="previa-3mf" data-colorida={cor ? "sim" : undefined}>
      <Image
        src={`/api/arquivos/${arquivoId}/previa?plate=${plate}${enquadrar ? "&enquadrar=1" : ""}${cor ? "&cor=" + cor.hex.slice(1) : ""}`}
        alt={cor ? `${legenda} em ${cor.nome}` : legenda}
        width={600} height={600} unoptimized
        onError={() => setFalhou(true)}
      />
      <figcaption>{legenda}{cor && " · Cor simulada"}</figcaption>
    </figure>
  );
}

// O componente é remontado ao trocar de arquivo. Uma resposta atrasada de
// um projeto anterior nunca pode escolher a plate do próximo.
function Plates({ id, vinculando, caminho, cores = [] }: {
  id: number; vinculando?: boolean; caminho?: string; cores?: Cor[];
}) {
  const [escolha, setEscolha] = useState<string>();
  const cor = escolha === "" ? undefined : cores.find(c => c.hex === escolha) ?? cores[0];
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

  if (vinculando) {
    if (erro) return <p className="bambu-hint" role="status">Não foi possível ler as plates.</p>;
    if (!plates) return <p className="bambu-hint" role="status">Buscando miniaturas…</p>;
    if (!plates.length) return <p className="bambu-hint">Este arquivo não tem miniaturas de plates disponíveis.</p>;
  }
  // A capa já vem no HTML do pedido. Só troca a imagem ao escolher outra mesa.
  const previa = !vinculando && (!plate || plate === plates?.[0]) ? "capa" : plate;
  return (
    <div className="seletor-3mf">
      {plates && (vinculando || plates.length > 1) && (
        <label>
          Plate do arquivo
          <select value={plate} onChange={e => setPlate(Number(e.target.value))}>
            {vinculando && <option value={0}>Usar prévia automática</option>}
            {plates.map(n => <option key={n} value={n}>Plate {n}</option>)}
          </select>
        </label>
      )}
      {vinculando && plate > 0 && <>
        <input type="hidden" name="arquivo3mf" value={id} />
        <input type="hidden" name="plate3mf" value={plate} />
      </>}
      {cores.length > 0 && (
        <label>
          Cor da prévia
          <select value={cor?.hex ?? ""} onChange={e => setEscolha(e.target.value)}>
            {cores.map(c => <option key={c.hex} value={c.hex}>{c.nome}</option>)}
            <option value="">Original do projeto</option>
          </select>
        </label>
      )}
      {previa !== 0 && <Miniatura3mf key={`${previa}-${cor?.hex}`} arquivoId={id} plate={previa} cor={cor} />}
      {erro && <p className="bambu-hint" role="status">Não foi possível listar as outras plates.</p>}
      {vinculando && <small>Confira se a imagem corresponde à impressão atual antes de vincular.</small>}
    </div>
  );
}

export function PreviaArquivoPedido({ id, ativo, cores }: { id: number; ativo: boolean; cores: Cor[] }) {
  const [aberto, setAberto] = useState(false);
  if (ativo) return <div className="arquivo-3mf"><Plates id={id} cores={cores} /></div>;
  return (
    <details className="arquivo-3mf" onToggle={e => setAberto(e.currentTarget.open)}>
      <summary>Ver prévia desta versão</summary>
      {aberto && <Plates id={id} cores={cores} />}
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
