"use client";

import Image from "next/image";
import { Box } from "lucide-react";
import { useState } from "react";

export function CapaProduto({ arquivoId, capaId, capaProdutoId, cor, fotoId, compacta }: {
  arquivoId?: number | null; capaId?: number | null; capaProdutoId?: number | null; cor?: string;
  fotoId?: number | null; compacta?: boolean;
}) {
  const [falhas, setFalhas] = useState<string[]>([]);
  const parametroCor = cor ? `&cor=${cor.slice(1)}` : "";
  const foto = fotoId && `/api/arquivos/${fotoId}/capa`;
  const capa = (id: number) => `/api/impressoras/monitoramento?capaPedido=${id}&enquadrar=1${parametroCor}`;
  const src = [
    foto,
    capaId && capa(capaId),
    arquivoId && `/api/arquivos/${arquivoId}/previa?plate=capa${parametroCor}`,
    capaProdutoId && capa(capaProdutoId),
  ].find(url => url && !falhas.includes(url));
  return src
    ? <Image className={compacta ? undefined : "sg-cover"} data-colorida={cor && src !== foto ? "sim" : undefined}
        alt={compacta ? "" : src === foto ? "Foto de capa do pedido" : "Prévia do produto"} src={src}
        width={compacta ? 36 : 176} height={compacta ? 36 : 112} unoptimized onError={()=>setFalhas(v=>[...v,src])}/>
    : <Box size={compacta ? 18 : 46} strokeWidth={1.2} aria-hidden="true"/>;
}
