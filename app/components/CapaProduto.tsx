"use client";

import Image from "next/image";
import { Box } from "lucide-react";
import { useState } from "react";

export function CapaProduto({ arquivoId, capaId, capaProdutoId, cor }: {
  arquivoId?: number | null; capaId?: number | null; capaProdutoId?: number | null; cor?: string;
}) {
  const [falhas, setFalhas] = useState<string[]>([]);
  const parametroCor = cor ? `&cor=${cor.slice(1)}` : "";
  const capa = (id: number) => `/api/impressoras/monitoramento?capaPedido=${id}&enquadrar=1${parametroCor}`;
  const src = [
    capaId && capa(capaId),
    arquivoId && `/api/arquivos/${arquivoId}/previa?plate=capa${parametroCor}`,
    capaProdutoId && capa(capaProdutoId),
  ].find(url => url && !falhas.includes(url));
  return src
    ? <Image className="sg-cover" data-colorida={cor ? "sim" : undefined} alt="Prévia do produto" src={src}
        width={176} height={112} unoptimized onError={()=>setFalhas(v=>[...v,src])}/>
    : <Box size={46} strokeWidth={1.2} aria-hidden="true"/>;
}
