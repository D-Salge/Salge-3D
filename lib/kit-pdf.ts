import type { PDFFont } from 'pdf-lib'
import type { ItemKit } from './orcamento.mjs'

// A Helvetica padrão do PDF só cobre WinAnsi. Preserve a linha mesmo com emojis.
export function linhasKitPdf(composicao: ItemKit[], fonte: PDFFont, mostrarPrecos = false) {
  const caracteres = new Set(fonte.getCharacterSet())
  const moeda = (valor: number) => `R$ ${valor.toFixed(2).replace('.', ',')}`
  return composicao.flatMap(({ nome, quantidade, preco_unitario }) => {
    const linhas: { texto: string; valor?: string }[] = []
    let linha = `${quantidade} × `
    for (const letra of nome.normalize('NFC')) {
      const texto = caracteres.has(letra.codePointAt(0)!) ? letra : '?'
      if (fonte.widthOfTextAtSize(linha + texto, 9) > (mostrarPrecos ? 310 : 470)) {
        linhas.push({ texto: linha })
        linha = '     '
      }
      linha += texto
    }
    const valor = mostrarPrecos && preco_unitario !== null
      ? (quantidade > 1 ? `${moeda(preco_unitario)} cada  ·  ` : '') + moeda(quantidade * preco_unitario)
      : undefined
    linhas.push({ texto: linha, valor })
    return linhas
  })
}
