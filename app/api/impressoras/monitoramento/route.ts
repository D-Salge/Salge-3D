import { NextResponse } from "next/server";
import { getSessaoAtual } from "@/lib/session";
import db from "@/lib/db";
import { estadoCloud, listarHistorico } from "@/lib/bambu-cloud.mjs";
import { enquadrarCapa } from "@/lib/enquadrar-capa.mjs";
import { simularCor3mf } from "@/lib/previa-3mf.mjs";
import { obterImagemBambu, obterMonitoramentoBambu } from "@/lib/bambu-monitor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await getSessaoAtual();
  if (!session)
    return NextResponse.json({ erro: "Não autorizado" }, { status: 401 });
  const params = new URL(request.url).searchParams;
  if (params.has("capaPedido")) {
    const id = Number(params.get("capaPedido"));
    const cor = params.get("cor");
    const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
    if (!Number.isSafeInteger(id) || id < 1 || (cor !== null && !/^[0-9a-f]{6}$/i.test(cor)))
      return new Response(null, { status: 400, headers });
    const capa = db.prepare("SELECT png FROM pedido_capas_bambu WHERE tenant_id=? AND id=?")
      .get(session.tenantId, id) as { png: Buffer } | undefined;
    if (!capa) return new Response(null, { status: 404, headers });
    const previa = cor ? await simularCor3mf(capa.png, cor) : capa.png;
    const png = params.get("enquadrar") === "1" ? await enquadrarCapa(previa) : previa;
    return new Response(new Uint8Array(png), { headers: { ...headers, "Content-Type": "image/png" } });
  }
  if (params.has("historico")) {
    const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
    const valor = params.get("historico");
    if (valor === "lista") return NextResponse.json(listarHistorico(db, session.tenantId), { headers });
    const id = Number(valor);
    if (!Number.isSafeInteger(id) || id < 1) return new Response(null, { status: 400, headers });
    const registro = db.prepare("SELECT png FROM bambu_cloud_previas WHERE tenant_id=? AND id=?")
      .get(session.tenantId,id) as {png:Buffer} | undefined;
    if (!registro) return new Response(null, { status: 404, headers });
    return new Response(new Uint8Array(registro.png), { headers: { ...headers, "Content-Type": "image/png" } });
  }
  if (params.has("previa")) {
    const id = params.get("previa") ?? "";
    const impressora = Number(params.get("impressora"));
    const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
    if (!/^[a-f0-9-]{36}$/.test(id) || !Number.isSafeInteger(impressora) || impressora < 1)
      return new Response(null, { status: 400, headers });
    const imagem = obterImagemBambu(session.tenantId, impressora, id);
    if (!imagem) return new Response(null, { status: 404, headers });
    const png = params.get("enquadrar") === "1" ? await enquadrarCapa(imagem) : imagem;
    return new Response(new Uint8Array(png), { headers: { ...headers, "Content-Type": "image/png" } });
  }
  const monitors = obterMonitoramentoBambu(session.tenantId);
  return NextResponse.json(
    { impressoras: monitors, cloud: estadoCloud(db, session.tenantId) },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } },
  );
}
