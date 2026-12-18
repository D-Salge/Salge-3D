import db from '@/lib/db'
import { getSessaoAtual } from '@/lib/session'
import { TAMANHO_MAXIMO_ARQUIVO } from '@/lib/arquivos-producao.mjs'
import { extrairPrevia3mf, listarPlates3mf, simularCor3mf } from '@/lib/previa-3mf.mjs'
import { enquadrarCapa } from '@/lib/enquadrar-capa.mjs'

export const runtime = 'nodejs'

export async function GET(request: Request, context: RouteContext<'/api/arquivos/[id]/previa'>) {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
  const sessao = await getSessaoAtual()
  if (!sessao) return new Response(null, { status: 401, headers })
  const { id } = await context.params
  const params = new URL(request.url).searchParams
  const plate = params.get('plate')
  const cor = params.get('cor')
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)) ||
      (cor !== null && !/^[0-9a-f]{6}$/i.test(cor)) ||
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
  const previa = cor ? await simularCor3mf(png, cor) : png
  const imagem = params.get('enquadrar') === '1' ? await enquadrarCapa(previa) : previa
  return new Response(new Uint8Array(imagem), { headers: { ...headers, 'Content-Type': 'image/png' } })
}
