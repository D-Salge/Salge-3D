"use client";

import Image from "next/image";
import { Box } from "lucide-react";
import { useState } from "react";

export function CapaProduto({ arquivoId }: { arquivoId?: number | null }) {
  const [falha,setFalha]=useState<number>();
  return arquivoId && falha!==arquivoId
    ? <Image className="sg-cover" alt="Prévia do produto" src={`/api/arquivos/${arquivoId}/previa?plate=capa`}
        width={176} height={112} unoptimized onError={()=>setFalha(arquivoId)}/>
    : <Box size={46} strokeWidth={1.2} aria-hidden="true"/>;
}
