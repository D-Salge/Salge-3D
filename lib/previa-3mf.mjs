import { fromBufferPromise } from 'yauzl'
import { crc32 } from 'node:zlib'
import sharp from 'sharp'
import { TAMANHO_MAXIMO_ARQUIVO } from './arquivos-producao.mjs'

const MAX_PNG = 4 * 1024 * 1024
export const MAX_PROJETO_BAMBU = 96 * 1024 * 1024

// Índice do Bambu Studio. A capa do projeto não identifica a plate em impressão.
async function consultar(conteudo, ler, limite = TAMANHO_MAXIMO_ARQUIVO) {
  if (!Buffer.isBuffer(conteudo) || conteudo.length > limite) return null
  let zip
  try {
    zip = await fromBufferPromise(conteudo, { strictFileNames: true })
    if (zip.entryCount > 4096) return null
    const plates = new Map()
    for await (const entry of zip.eachEntry()) {
      const match = /^Metadata\/plate_([1-9]\d{0,3})(_small)?\.png$/.exec(entry.fileName)
      if (!match || entry.isEncrypted() || entry.uncompressedSize > MAX_PNG ||
          entry.uncompressedSize < 33 || entry.compressedSize > MAX_PNG) continue
      const numero = Number(match[1])
      const tipo = match[2] ? 'pequena' : 'normal'
      const opcoes = plates.get(numero) ?? {}
      if (opcoes[tipo]) return null
      opcoes[tipo] = entry
      plates.set(numero, opcoes)
    }
    return await ler(zip, plates)
  } catch {
    // Uma miniatura ausente ou corrompida não deve impedir o uso do pedido.
    return null
  } finally {
    zip?.close()
  }
}

export async function listarPlates3mf(conteudo) {
  return await consultar(conteudo, (_, plates) => [...plates.keys()].sort((a, b) => a - b)) ?? []
}

export function extrairPrevia3mf(conteudo, numero) {
  return consultar(conteudo, (zip, plates) =>
    lerPng(zip, plates.get(numero === 'capa' ? Math.min(...plates.keys()) : numero)))
}

export function extrairPreviaImpressora(conteudo, indicada) {
  return consultar(conteudo, async (zip, plates) => {
    if (!indicada && plates.size > 1) return { estado: 'varias' }
    const plate = indicada ?? plates.keys().next().value
    const png = await lerPng(zip, plates.get(plate))
    return png ? { estado: 'pronta', plate, png } : null
  }, MAX_PROJETO_BAMBU)
}

async function lerPng(zip, opcoes) {
  const entry = opcoes?.normal ?? opcoes?.pequena
  if (!entry) return null
  const stream = await zip.openReadStreamPromise(entry)
  const partes = []
  let tamanho = 0
  for await (const parte of stream) {
    tamanho += parte.length
    if (tamanho > MAX_PNG) return null
    partes.push(parte)
  }
  const bytes = Buffer.concat(partes)
  if (crc32(bytes) !== entry.crc32 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null
  // Apenas pixels da prévia, sem publicar o original, seus metadados ou G-code.
  return sharp(bytes, { limitInputPixels: 4096 * 4096, failOn: 'warning' })
    .resize(600, 600, { fit: 'inside', withoutEnlargement: true }).png().toBuffer()
}
