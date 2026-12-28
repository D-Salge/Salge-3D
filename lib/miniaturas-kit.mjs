import sharp from 'sharp'

/** @typedef {import('./orcamento.mjs').ItemKit & { miniatura?: string | null }} ItemKitInterno */
/** @typedef {import('better-sqlite3').Database} Banco */
const prefixo = 'data:image/webp;base64,'

// A composição comercial é salva separadamente e não leva imagens ao portal.
/** @param {ItemKitInterno[] | null | undefined} itens */
export async function validarMiniaturasKit(itens) {
  /** @type {Map<number, Buffer>} */
  const imagens = new Map()
  for (const [indice, item] of (itens ?? []).entries()) {
    const url = item.miniatura
    if (url == null) continue
    if (typeof url !== 'string' || url.length > 6000 || !url.startsWith(prefixo)) return null
    const bytes = Buffer.from(url.slice(prefixo.length), 'base64')
    if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') return null
    try {
      const imagem = sharp(bytes, { limitInputPixels: 160 * 160, failOn: 'warning' })
      const meta = await imagem.metadata()
      if (meta.format !== 'webp' || meta.width > 160 || meta.height > 160 || (meta.pages ?? 1) > 1) return null
      await imagem.raw().toBuffer()
      imagens.set(indice + 1, bytes)
    } catch {
      return null
    }
  }
  return imagens
}

// Executado na mesma transação que grava a ordem dos modelos.
/**
 * @param {Banco} db
 * @param {number} tenantId
 * @param {number} pedidoId
 * @param {Map<number, Buffer>} imagens
 */
export function substituirMiniaturasKit(db, tenantId, pedidoId, imagens) {
  db.prepare('DELETE FROM pedido_miniaturas_kit WHERE tenant_id = ? AND pedido_id = ?').run(tenantId, pedidoId)
  if (!imagens.size) return
  const inserir = db.prepare('INSERT INTO pedido_miniaturas_kit (tenant_id, pedido_id, ordem, webp) VALUES (?, ?, ?, ?)')
  for (const [ordem, webp] of imagens) inserir.run(tenantId, pedidoId, ordem, webp)
}

/**
 * @param {Banco} db
 * @param {number} tenantId
 * @param {number} pedidoId
 * @param {string | null} composicao
 * @returns {ItemKitInterno[] | null}
 */
export function lerKitInterno(db, tenantId, pedidoId, composicao) {
  if (!composicao) return null
  const itens = JSON.parse(composicao)
  /** @type {Array<{ordem: number, webp: Buffer}>} */
  const imagens = db.prepare('SELECT ordem, webp FROM pedido_miniaturas_kit WHERE tenant_id = ? AND pedido_id = ?')
    .all(tenantId, pedidoId)
  for (const { ordem, webp } of imagens) {
    const item = itens[ordem - 1]
    if (item) item.miniatura = prefixo + webp.toString('base64')
  }
  return itens
}
