import sharp from 'sharp'

// As prévias já foram normalizadas para até 600 × 600 na importação.
// Usa apenas o canal alfa para preservar peças claras e detalhes isolados.
export async function enquadrarCapa(png) {
  try {
    const imagem = sharp(png, { limitInputPixels: 600 * 600 })
    const { data, info: { width, height } } = await imagem.clone()
      .ensureAlpha().extractChannel('alpha').raw().toBuffer({ resolveWithObject: true })
    let left = width, top = height, right = -1, bottom = -1
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!data[y * width + x]) continue
        left = Math.min(left, x)
        right = Math.max(right, x)
        top = Math.min(top, y)
        bottom = y
      }
    }
    if (right < 0 || (left === 0 && top === 0 && right === width - 1 && bottom === height - 1)) return png
    return await imagem.extract({ left, top, width: right - left + 1, height: bottom - top + 1 }).png().toBuffer()
  } catch {
    return png
  }
}
