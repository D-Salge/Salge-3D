import db from '@/lib/db'
import { getSessaoAtual } from '@/lib/session'

export const runtime = 'nodejs'

export async function GET(_request: Request, context: RouteContext<'/api/arquivos/[id]/capa'>) {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
  const sessao = await getSessaoAtual()
  if (!sessao) return new Response(null, { status: 401, headers })
  const { id } = await context.params
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) return new Response(null, { status: 400, headers })
  const foto = db.prepare('SELECT webp FROM pedido_fotos_capa WHERE tenant_id = ? AND arquivo_id = ? LIMIT 1')
    .get(sessao.tenantId, Number(id)) as { webp: Buffer } | undefined
  if (!foto) return new Response(null, { status: 404, headers })
  return new Response(new Uint8Array(foto.webp), { headers: { ...headers, 'Content-Type': 'image/webp' } })
}
