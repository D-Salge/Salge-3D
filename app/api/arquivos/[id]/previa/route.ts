import db from '@/lib/db'
import { getSessaoAtual } from '@/lib/session'
import { TAMANHO_MAXIMO_ARQUIVO } from '@/lib/arquivos-producao.mjs'
import { extrairPrevia3mf, listarPlates3mf } from '@/lib/previa-3mf.mjs'

export const runtime = 'nodejs'

export async function GET(request: Request, context: RouteContext<'/api/arquivos/[id]/previa'>) {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
  const sessao = await getSessaoAtual()
  if (!sessao) return new Response(null, { status: 401, headers })
  const { id } = await context.params
  const plate = new URL(request.url).searchParams.get('plate')
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)) ||
      (plate !== null && plate !== 'capa' && !/^[1-9]\d{0,3}$/.test(plate))) {
    return new Response(null, { status: 400, headers })
  }
  const arquivo = db.prepare(
    "SELECT conteudo FROM arquivos_producao WHERE id = ? AND tenant_id = ? AND extensao = '.3mf' AND length(conteudo) <= ?"
  ).get(Number(id), sessao.tenantId, TAMANHO_MAXIMO_ARQUIVO) as { conteudo: Buffer } | undefined
  if (!arquivo) return new Response(null, { status: 404, headers })
  if (!plate) return Response.json({ plates: await listarPlates3mf(arquivo.conteudo) }, { headers })
  const png = await extrairPrevia3mf(arquivo.conteudo, plate === 'capa' ? 'capa' : Number(plate))
  if (!png) return new Response(null, { status: 404, headers })
  return new Response(new Uint8Array(png), { headers: { ...headers, 'Content-Type': 'image/png' } })
}
