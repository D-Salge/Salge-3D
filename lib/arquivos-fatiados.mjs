import JSZip from 'jszip'
import { SaxesParser } from 'saxes'
import { corFilamento } from './cores-filamento.mjs'

const MiB = 1024 * 1024
const incompleto = 'Fatie novamente e exporte com o tempo e o consumo em gramas de cada cor.'
const positivo = n => Number.isFinite(n) && n > 0

function segundos(texto = '') {
  const fator = { d: 86400, h: 3600, m: 60, s: 1 }
  let total = 0
  for (const [, n, unidade] of texto.matchAll(/(\d+(?:\.\d+)?)\s*([dhms])/gi)) {
    total += Number(n) * fator[unidade.toLowerCase()]
  }
  return total
}

function corHex(texto = '') {
  return texto.trim().match(/^(#[0-9a-f]{6})(?:[0-9a-f]{2})?$/i)?.[1].toUpperCase() ?? ''
}

export function lerGcode(texto) {
  const dados = dadosGcode(texto)
  if (!dados) throw new Error(incompleto)
  return dados
}

function dadosGcode(texto) {
  const campos = new Map()
  let tempo = 0
  for (const linha of texto.split(/\r?\n/)) {
    const comentario = linha.match(/^\s*;\s*(.*)$/)?.[1]
    if (!comentario) continue
    const duracao = comentario.match(/(?:total estimated time|estimated printing time(?: \(normal mode\))?)\s*[:=]\s*([^;]+)/i)
    if (duracao) tempo = segundos(duracao[1]) || tempo
    const campo = comentario.match(/^([^:=]+?)\s*[:=]\s*(.+)$/)
    if (campo) campos.set(campo[1].toLowerCase(), campo[2].trim())
  }
  const lista = chave => campos.get(chave)?.split(/[,;]/).map(s => s.trim()) ?? []
  const tipos = lista('filament_type')
  const cores = lista('filament_colour').map(corHex)
  let pesos = lista('filament used [g]')
  if (!pesos.length && Math.max(tipos.length, cores.length) <= 1) {
    pesos = lista('total filament used [g]')
  }
  const consumos = pesos.map((peso, i) => ({
    gramas: Number(peso), hex: cores[i] ?? '', material: tipos[i] ?? '',
  }))
  const usados = consumos.filter(c => c.gramas > 0)
  tempo ||= Number(campos.get('time'))
  if (!positivo(tempo) || !usados.length || pesos.some(p => !p || !Number.isFinite(Number(p)) || Number(p) < 0)) {
    return null
  }
  return { segundos: tempo, cores: usados }
}

function lerResumo(xml) {
  const placas = []
  let placa
  const parser = new SaxesParser()
  parser.on('doctype', () => { throw new Error('XML inválido.') })
  parser.on('opentag', ({ name, attributes: a }) => {
    if (name === 'plate') {
      placa = { segundos: 0, cores: [] }
      placas.push(placa)
    }
    if (!placa) return
    if (name === 'metadata' && a.key === 'prediction') placa.segundos = Number(a.value)
    if (name === 'filament' && Number(a.used_g) !== 0) {
      placa.cores.push({ gramas: Number(a.used_g), hex: corHex(a.color), material: a.type ?? '' })
    }
  })
  parser.on('closetag', ({ name }) => { if (name === 'plate') placa = undefined })
  parser.write(xml).close()
  return placas
}

// Lê somente comentários nas extremidades do G-code, mesmo dentro do ZIP.
// O limite de expansão é compartilhado por todas as placas do mesmo projeto.
async function extrair(entrada, limite, bordas = false) {
  const janela = 512 * 1024
  const decoder = new TextDecoder()
  return new Promise((resolve, reject) => {
    let inicio = '', final = ''
    const stream = entrada.internalStream('uint8array')
    stream.on('data', bloco => {
      limite.bytes -= bloco.length
      if (limite.bytes < 0) {
        stream.pause()
        reject(new Error('O conteúdo descompactado excede o limite.'))
        return
      }
      const texto = decoder.decode(bloco, { stream: true })
      if (!bordas) inicio += texto
      else {
        if (inicio.length < janela) inicio += texto
        final += texto
        if (final.length > janela * 2) final = final.slice(-janela)
      }
    })
    stream.on('error', reject)
    stream.on('end', () => resolve(inicio + (bordas ? '\n' + final : '') + decoder.decode()))
    stream.resume()
  })
}

async function abrir3mf(arquivo) {
  if (!/\.3mf$/i.test(arquivo.name)) throw new Error('Escolha um G-code ou 3MF fatiado.')
  if (arquivo.size > 96 * MiB) throw new Error('O limite para 3MF é de 96 MB por arquivo.')
  const dados = await arquivo.arrayBuffer()
  return JSZip.loadAsync(dados).catch(() => { throw new Error('Arquivo 3MF inválido.') })
}

// Limita a expansão antes de decodificar a imagem. Não lê modelos nem texturas.
function extrairPng(entrada) {
  return new Promise((resolve, reject) => {
    const partes = []
    let tamanho = 0
    const stream = entrada.internalStream('uint8array')
    stream.on('data', bloco => {
      tamanho += bloco.length
      if (tamanho > 4 * MiB) {
        stream.pause()
        reject(new Error('Prévia muito grande.'))
      } else partes.push(bloco)
    })
    stream.on('error', reject)
    stream.on('end', () => resolve(new Blob(partes, { type: 'image/png' })))
    stream.resume()
  })
}

async function reduzirPrevia(png) {
  const imagem = await createImageBitmap(png)
  try {
    const tela = document.createElement('canvas')
    const ctx = tela.getContext('2d')
    if (!ctx) return null
    // As placas costumam ter margens transparentes grandes ao redor do charm.
    const escala = Math.min(1, 512 / Math.max(imagem.width, imagem.height))
    const w = tela.width = Math.max(1, Math.round(imagem.width * escala))
    const h = tela.height = Math.max(1, Math.round(imagem.height * escala))
    ctx.drawImage(imagem, 0, 0, w, h)
    const pixels = ctx.getImageData(0, 0, w, h).data
    let x0 = w, y0 = h, x1 = -1, y1 = -1
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (pixels[(y * w + x) * 4 + 3] < 8) continue
        x0 = Math.min(x0, x); x1 = Math.max(x1, x)
        y0 = Math.min(y0, y); y1 = Math.max(y1, y)
      }
    }
    if (x1 < 0) return null
    const largura = (x1 - x0 + 1) * imagem.width / w
    const altura = (y1 - y0 + 1) * imagem.height / h
    // Mantém até 100 imagens dentro do limite da ação de salvamento.
    for (const lado of [160, 112, 80, 56]) {
      const fator = Math.min(1, lado / Math.max(largura, altura))
      tela.width = Math.max(1, Math.round(largura * fator))
      tela.height = Math.max(1, Math.round(altura * fator))
      ctx.drawImage(imagem, x0 * imagem.width / w, y0 * imagem.height / h, largura, altura, 0, 0, tela.width, tela.height)
      const url = tela.toDataURL('image/webp', 0.82)
      if (url.length <= 6000 && url.startsWith('data:image/webp;base64,')) return url
    }
    return null
  } finally {
    imagem.close()
  }
}

async function previaDoProjeto(zip) {
  const placas = zip.file(/^Metadata\/plate_[1-9]\d{0,3}(?:_small)?\.png$/i)
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
  const numero = placas[0]?.name.match(/plate_(\d+)/i)?.[1]
  const primeira = placas.filter(p => p.name.match(/plate_(\d+)/i)?.[1] === numero)
    .sort((a, b) => a.name.length - b.name.length)
  const capa = zip.file(/^(?:Metadata\/thumbnail|Auxiliaries\/\.thumbnails\/thumbnail_3mf)\.png$/i)
  for (const entrada of [...primeira, ...capa].slice(0, 4)) {
    try {
      const png = await extrairPng(entrada)
      const header = new DataView(await png.slice(0, 24).arrayBuffer())
      if (header.byteLength !== 24 || header.getUint32(0) !== 0x89504e47 ||
          header.getUint32(4) !== 0x0d0a1a0a || header.getUint32(12) !== 0x49484452 ||
          header.getUint32(16) > 4096 || header.getUint32(20) > 4096) continue
      const imagem = await reduzirPrevia(png)
      if (imagem) return imagem
    } catch {
      // Uma prévia ausente ou corrompida não invalida a ficha de impressão.
    }
  }
  return null
}

export async function lerMiniaturaKit(arquivo) {
  return previaDoProjeto(await abrir3mf(arquivo))
}

/** @returns {Promise<{ segundos: number, cores: Array<{gramas: number, hex: string, material: string}>, miniatura?: string | null }>} */
export async function lerFatiado(arquivo, comPrevia = false) {
  if (/\.gcode$/i.test(arquivo.name)) {
    const n = 512 * 1024
    if (arquivo.size <= 2 * n) return lerGcode(await arquivo.text())
    return lerGcode(await arquivo.slice(0, n).text() + '\n' + await arquivo.slice(-n).text())
  }
  const zip = await abrir3mf(arquivo)
  const dados = await lerPlacas(zip)
  if (!dados) throw new Error(incompleto)
  return { ...dados, ...(comPrevia ? { miniatura: await previaDoProjeto(zip) } : {}) }
}

async function lerPlacas(zip) {
  const resumo = zip.file(/^Metadata\/slice_info\.config$/i)[0]
  const gcodes = zip.file(/(?:^|\/)[^/]+\.gcode$/i)
  let placas = resumo ? lerResumo(await extrair(resumo, { bytes: 2 * MiB })) : []
  if (!placas.length || placas.length < gcodes.length || placas.some(p =>
    !positivo(p.segundos) || !p.cores.length || p.cores.some(c => !positivo(c.gramas)))) {
    if (!gcodes.length || gcodes.length < placas.length) return null
    const limite = { bytes: 512 * MiB }
    placas = []
    for (const entrada of gcodes) {
      const dados = dadosGcode(await extrair(entrada, limite, true))
      if (!dados) return null
      placas.push(dados)
    }
  }
  return {
    segundos: placas.reduce((s, p) => s + p.segundos, 0),
    cores: placas.flatMap(p => p.cores),
  }
}

function rgb(hex) {
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
}

export function sugerirMaterial({ material, hex }, filamentos) {
  const tipo = material.trim().toUpperCase()
  const possiveis = filamentos.filter(f => !tipo || f.material.toUpperCase() === tipo)
  if (!hex) return tipo && possiveis.length === 1 ? possiveis[0].id : 0
  const alvo = rgb(hex)
  const candidatos = possiveis.flatMap(f => {
    const cor = corFilamento(f.cor)
    if (!cor) return []
    const primaria = { vermelho: '#FF0000', azul: '#0000FF', verde: '#00FF00', amarelo: '#FFFF00' }[f.cor.trim().toLowerCase()]
    const distancia = Math.min(...[cor, primaria || cor].map(tom => Math.hypot(...rgb(tom).map((v, i) => v - alvo[i]))))
    return distancia <= 110 ? [{ id: f.id, distancia }] : []
  }).sort((a, b) => a.distancia - b.distancia)
  if (!candidatos.length || candidatos[1]?.distancia === candidatos[0].distancia) return 0
  return candidatos[0].id
}

/**
 * Um arquivo corresponde a uma unidade do modelo ou à mesa inteira.
 * Consolida as placas antes de arredondar para os campos do orçamento.
 * @param {File} arquivo
 * @param {Array<{id: number, material: string, cor: string}>} filamentos
 * @param {'peca' | 'mesa' | 'modelo'} modo
 */
export async function lerImpressaoKit(arquivo, filamentos, modo = 'peca') {
  const nome = arquivo.name.replace(/(?:\.gcode)?\.3mf$|\.gcode$/i, '').replace(/_/g, ' ').trim().slice(0, 80)
  const zip = /\.3mf$/i.test(arquivo.name) ? await abrir3mf(arquivo) : null
  const miniatura = zip && modo !== 'mesa' ? await previaDoProjeto(zip) : null
  const dados = modo === 'modelo' ? null : (zip ? await lerPlacas(zip) : await lerFatiado(arquivo))
  if (!dados) {
    // Um projeto salvo pode ter só o cabeçalho do fatiador, sem nenhuma placa calculada.
    if (modo === 'mesa') throw new Error('Esta mesa não tem dados de impressão completos. Informe os totais ou exporte o 3MF fatiado da mesa.')
    if (!zip || (!miniatura && !zip.file(/^3D\/.+\.model$/i).length)) throw new Error(incompleto)
    return { nome, miniatura, minutos: null, segundos: null, cores: [] }
  }
  const { segundos, cores } = dados
  if (!positivo(segundos) || segundos > 36000000 || !cores.length || cores.length > 100) {
    throw new Error('Revise o tempo ou a quantidade de cores do arquivo.')
  }
  /** @type {Map<string, {filamento: string, gramas: number, origem: string, hex: string}>} */
  const porCor = new Map()
  for (const [indice, cor] of cores.entries()) {
    const id = sugerirMaterial(cor, filamentos)
    const chave = id ? String(id) : JSON.stringify([cor.material, cor.hex || indice])
    const origem = [cor.material, cor.hex].filter(Boolean).join(' ') || `Cor ${indice + 1}`
    const atual = porCor.get(chave)
    if (atual) {
      atual.gramas += cor.gramas
      if (!atual.origem.split(' + ').includes(origem)) atual.origem += ' + ' + origem
    } else {
      porCor.set(chave, { filamento: id ? String(id) : '', gramas: cor.gramas, origem, hex: cor.hex })
    }
  }
  const materiais = Array.from(porCor.values())
  for (const material of materiais) {
    material.gramas = Math.round(material.gramas * 1000) / 1000
    if (!positivo(material.gramas) || material.gramas > 100000) {
      throw new Error('Consumo de filamento fora do intervalo de 0,001 a 100.000 g.')
    }
  }
  return {
    nome,
    segundos,
    minutos: Math.max(1, Math.round(segundos / 60)),
    cores: materiais,
    miniatura: miniatura ?? null,
  }
}
