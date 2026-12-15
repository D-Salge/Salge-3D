"use client";

import Image from "next/image";
import { Box } from "lucide-react";
import { useState } from "react";

export function CapaProduto({ arquivoId, capaId, capaProdutoId }: {
  arquivoId?: number | null; capaId?: number | null; capaProdutoId?: number | null;
}) {
  const [falhas, setFalhas] = useState<string[]>([]);
  const capa = (id: number) => `/api/impressoras/monitoramento?capaPedido=${id}&enquadrar=1`;
  const src = [
    capaId && capa(capaId),
    arquivoId && `/api/arquivos/${arquivoId}/previa?plate=capa`,
    capaProdutoId && capa(capaProdutoId),
  ].find(url => url && !falhas.includes(url));
  return src
    ? <Image className="sg-cover" alt="Prévia do produto" src={src}
        width={176} height={112} unoptimized onError={()=>setFalhas(v=>[...v,src])}/>
    : <Box size={46} strokeWidth={1.2} aria-hidden="true"/>;
}
