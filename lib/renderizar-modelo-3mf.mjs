import { SaxesParser } from 'saxes'
import sharp from 'sharp'

// Apenas malhas locais do modelo principal. O 3MF pode repetir um objeto
// várias vezes na montagem, mesmo quando o XML é pequeno.
function lerMontagem(xml) {
  const objetos = new Map()
  const itens = []
  let malha, profundidade = 0, total = 0
  const parser = new SaxesParser()
  parser.on('doctype', () => { throw new Error('DTD não suportado') })
  parser.on('opentag', ({ name, attributes: a }) => {
    if (++profundidade > 32) throw new Error('XML muito profundo')
    switch (name) {
      case 'object':
        malha = { vertices: [], faces: [] }
        objetos.set(a.id, malha)
        break
      case 'vertex':
        malha.vertices.push([Number(a.x), Number(a.y), Number(a.z)])
        break
      case 'triangle':
        malha.faces.push([Number(a.v1), Number(a.v2), Number(a.v3)])
        break
      case 'item': {
        if (a.printable === '0' || a.printable === 'false') break
        const objeto = objetos.get(a.objectid)
        if (!objeto?.faces.length) throw new Error('Malha ausente')
        total += objeto.vertices.length + objeto.faces.length
        if (total > 100000) throw new Error('Montagem muito grande')
        const matriz = a.transform?.trim().split(/\s+/).map(Number)
        if (matriz && matriz.length !== 12) throw new Error('Transformação inválida')
        itens.push({ ...objeto, matriz })
      }
    }
  })
  parser.on('closetag', ({ name }) => {
    if (name === 'object') malha = undefined
    profundidade--
  })
  parser.write(xml.toString('utf8')).close()
  return itens
}

// Aplica a transformação 3MF e projeta a peça em vista oblíqua.
function projetar([x, y, z], m) {
  if (m) {
    const eixo = i => x * m[i] + y * m[i + 3] + z * m[i + 6] + m[i + 9]
    ;[x, y, z] = [eixo(0), eixo(1), eixo(2)]
  }
  const fundo = -0.342 * x + 0.94 * y
  return [0.94 * x + 0.342 * y, -0.643 * fundo - 0.766 * z, -0.766 * fundo + 0.643 * z]
}

export function renderizarModelo3mf(xml) {
  const itens = lerMontagem(xml)
  let xMin = Infinity, yMin = Infinity, xMax = -Infinity, yMax = -Infinity
  for (const item of itens) {
    item.vertices = item.vertices.map(v => projetar(v, item.matriz))
    for (const [x, y, z] of item.vertices) {
      if (![x, y, z].every(Number.isFinite)) return null
      xMin = Math.min(xMin, x)
      xMax = Math.max(xMax, x)
      yMin = Math.min(yMin, y)
      yMax = Math.max(yMax, y)
    }
  }
  const escala = 960 / Math.max(xMax - xMin, yMax - yMin)
  if (!Number.isFinite(escala) || escala <= 0) return null
  const width = Math.ceil((xMax - xMin) * escala) + 40
  const height = Math.ceil((yMax - yMin) * escala) + 40
  const rgba = Buffer.alloc(width * height * 4)
  const profundidade = new Float64Array(width * height).fill(-Infinity)
  let visivel = false
  // Limita também o trabalho de rasterização para faces grandes sobrepostas.
  let amostras = 16000000
  for (const { vertices, faces } of itens) {
    const pontos = vertices.map(([x, y, z]) => [(x - xMin) * escala + 20, (y - yMin) * escala + 20, z * escala])
    for (const [a, b, c] of faces) {
      const [x, y, z] = pontos[a]
      const [bx, by, bz] = pontos[b]
      const [cx, cy, cz] = pontos[c]
      const ux = bx - x, uy = by - y, uz = bz - z
      const vx = cx - x, vy = cy - y, vz = cz - z
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
      if (Math.abs(nz) < 1e-8) continue
      const luz = Math.sign(nz) * (-0.35 * nx - 0.5 * ny + 0.79 * nz) / Math.hypot(nx, ny, nz)
      const tom = 0.48 + 0.52 * Math.max(0, luz)
      const cor = Uint8Array.of(255 * tom, 155 * tom, 66 * tom, 255)
      const esquerda = Math.ceil(Math.min(x, bx, cx)), direita = Math.floor(Math.max(x, bx, cx))
      const topo = Math.ceil(Math.min(y, by, cy)), base = Math.floor(Math.max(y, by, cy))
      amostras -= (direita - esquerda + 1) * (base - topo + 1)
      if (amostras < 0) return null
      for (let j = topo; j <= base; j++) {
        for (let i = esquerda; i <= direita; i++) {
          // Coordenadas baricêntricas e teste de profundidade por pixel.
          const u = ((i - x) * vy - (j - y) * vx) / nz
          const v = ((j - y) * ux - (i - x) * uy) / nz
          if (u < 0 || v < 0 || u + v > 1) continue
          const p = j * width + i
          const distancia = z + u * uz + v * vz
          if (distancia <= profundidade[p]) continue
          profundidade[p] = distancia
          rgba.set(cor, p * 4)
          visivel = true
        }
      }
    }
  }
  if (!visivel) return null
  return sharp(rgba, { raw: { width, height, channels: 4 } })
    .resize(600, 600, { fit: 'inside', withoutEnlargement: true }).png().toBuffer()
}
