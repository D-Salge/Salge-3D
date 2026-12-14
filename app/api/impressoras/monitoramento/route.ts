import { NextResponse } from "next/server";
import { getSessaoAtual } from "@/lib/session";
import { obterImagemBambu, obterMonitoramentoBambu } from "@/lib/bambu-monitor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await getSessaoAtual();
  if (!session)
    return NextResponse.json({ erro: "Não autorizado" }, { status: 401 });
  const params = new URL(request.url).searchParams;
  if (params.has("previa")) {
    const id = params.get("previa") ?? "";
    const impressora = Number(params.get("impressora"));
    const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
    if (!/^[a-f0-9-]{36}$/.test(id) || !Number.isSafeInteger(impressora) || impressora < 1)
      return new Response(null, { status: 400, headers });
    const imagem = obterImagemBambu(session.tenantId, impressora, id);
    if (!imagem) return new Response(null, { status: 404, headers });
    return new Response(new Uint8Array(imagem), { headers: { ...headers, "Content-Type": "image/png" } });
  }
  const monitors = obterMonitoramentoBambu(session.tenantId);
  return NextResponse.json(
    { impressoras: monitors },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } },
  );
}
