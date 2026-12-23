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
    throw new Error(incompleto)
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

/** @returns {Promise<{ segundos: number, cores: Array<{gramas: number, hex: string, material: string}> }>} */
export async function lerFatiado(arquivo) {
  if (/\.gcode$/i.test(arquivo.name)) {
    const n = 512 * 1024
    if (arquivo.size <= 2 * n) return lerGcode(await arquivo.text())
    return lerGcode(await arquivo.slice(0, n).text() + '\n' + await arquivo.slice(-n).text())
  }
  if (!/\.3mf$/i.test(arquivo.name)) throw new Error('Escolha um G-code ou 3MF fatiado.')
  if (arquivo.size > 96 * MiB) throw new Error('O limite para 3MF é de 96 MB por arquivo.')
  const dados = await arquivo.arrayBuffer()
  const zip = await JSZip.loadAsync(dados).catch(() => { throw new Error('Arquivo 3MF inválido.') })
  const resumo = zip.file(/^Metadata\/slice_info\.config$/i)[0]
  const gcodes = zip.file(/(?:^|\/)[^/]+\.gcode$/i)
  let placas = resumo ? lerResumo(await extrair(resumo, { bytes: 2 * MiB })) : []
  if (!placas.length || placas.length < gcodes.length || placas.some(p =>
    !positivo(p.segundos) || !p.cores.length || p.cores.some(c => !positivo(c.gramas)))) {
    if (!gcodes.length || gcodes.length < placas.length) throw new Error(incompleto)
    const limite = { bytes: 512 * MiB }
    placas = []
    for (const entrada of gcodes) placas.push(lerGcode(await extrair(entrada, limite, true)))
  }
  return { segundos: placas.reduce((s, p) => s + p.segundos, 0), cores: placas.flatMap(p => p.cores) }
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
