import { fromBufferPromise } from 'yauzl'
import { crc32 } from 'node:zlib'
import sharp from 'sharp'
import { TAMANHO_MAXIMO_ARQUIVO } from './arquivos-producao.mjs'
import { renderizarModelo3mf } from './renderizar-modelo-3mf.mjs'

const MAX_ENTRADA = 4 * 1024 * 1024
export const MAX_PROJETO_BAMBU = 96 * 1024 * 1024

// Índice do Bambu Studio. A capa do projeto não identifica a plate em impressão.
async function consultar(conteudo, ler, limite = TAMANHO_MAXIMO_ARQUIVO) {
  if (!Buffer.isBuffer(conteudo) || conteudo.length > limite) return null
  let zip
  try {
    zip = await fromBufferPromise(conteudo, { strictFileNames: true })
    if (zip.entryCount > 4096) return null
    const plates = new Map()
    const projeto = {}
    for await (const entry of zip.eachEntry()) {
      if (entry.isEncrypted() || entry.uncompressedSize > MAX_ENTRADA ||
          entry.uncompressedSize < 33 || entry.compressedSize > MAX_ENTRADA) continue
      if (/^Metadata\/thumbnail\.png$/i.test(entry.fileName)) projeto.capa = entry
      if (/^3D\/3dmodel\.model$/i.test(entry.fileName)) projeto.modelo = entry
      const match = /^Metadata\/plate_([1-9]\d{0,3})(_small)?\.png$/.exec(entry.fileName)
      if (!match) continue
      const numero = Number(match[1])
      const tipo = match[2] ? 'pequena' : 'normal'
      const opcoes = plates.get(numero) ?? {}
      if (opcoes[tipo]) return null
      opcoes[tipo] = entry
      plates.set(numero, opcoes)
    }
    return await ler(zip, plates, projeto)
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

// Simula um filamento sobre a imagem já limitada a 600 px, preservando
// transparência, sombras e reflexos da peça, inclusive em modelos escuros.
export async function simularCor3mf(png, hex) {
  if (!/^[0-9a-f]{6}$/i.test(hex)) return png
  const { data, info: { width, height } } = await sharp(png, { limitInputPixels: 600 * 600 })
    .toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const rgb = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16))
  const histograma = new Uint32Array(256)
  const intensidade = i => Math.max(data[i], data[i + 1], data[i + 2])
  let pixels = 0
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue
    histograma[intensidade(i)]++
    pixels++
  }
  if (!pixels) return png
  // O percentil 90 evita que um pequeno brilho deixe toda a peça escura.
  let referencia = 0, acumulado = histograma[0]
  while (acumulado < pixels * 0.9) acumulado += histograma[++referencia]
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue
    const luz = referencia ? intensidade(i) / referencia : 1
    const sombra = 0.18 + 0.82 * Math.min(1, luz)
    const brilho = Math.min(0.45, Math.max(0, luz - 1) * 0.5)
    for (let c = 0; c < 3; c++) {
      data[i + c] = Math.round(rgb[c] * sombra + (255 - rgb[c]) * brilho)
    }
  }
  return sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer()
}

export function extrairPrevia3mf(conteudo, numero) {
  return consultar(conteudo, async (zip, plates, projeto) => {
    if (numero !== 'capa') return lerPng(zip, plates.get(numero))
    if (plates.size) return lerPng(zip, plates.get(Math.min(...plates.keys())))
    // Uma vista geral nunca deve ser oferecida como uma mesa da impressora.
    const capa = await lerPng(zip, { normal: projeto.capa })
    if (capa || !projeto.modelo) return capa
    const xml = await lerEntrada(zip, projeto.modelo)
    return xml && renderizarModelo3mf(xml)
  })
}

export function extrairPreviaImpressora(conteudo, indicada) {
  return consultar(conteudo, async (zip, plates) => {
    if (!indicada && plates.size > 1) return { estado: 'varias' }
    const plate = indicada ?? plates.keys().next().value
    const png = await lerPng(zip, plates.get(plate))
    return png ? { estado: 'pronta', plate, png } : null
  }, MAX_PROJETO_BAMBU)
}

async function lerEntrada(zip, entry) {
  const stream = await zip.openReadStreamPromise(entry)
  const partes = []
  let tamanho = 0
  for await (const parte of stream) {
    tamanho += parte.length
    if (tamanho > MAX_ENTRADA) return null
    partes.push(parte)
  }
  const bytes = Buffer.concat(partes)
  return crc32(bytes) === entry.crc32 ? bytes : null
}

async function lerPng(zip, opcoes) {
  const entry = opcoes?.normal ?? opcoes?.pequena
  if (!entry) return null
  const bytes = await lerEntrada(zip, entry)
  if (!bytes || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null
  // Apenas pixels da prévia, sem publicar o original, seus metadados ou G-code.
  return sharp(bytes, { limitInputPixels: 4096 * 4096, failOn: 'warning' })
    .resize(600, 600, { fit: 'inside', withoutEnlargement: true }).png().toBuffer()
}
