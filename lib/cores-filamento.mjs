// A mesma amostra é usada no estoque e na simulação do pedido.
const paleta = {
  'azul marinho': '#23395b', 'azul claro': '#98d5ee', 'azul escuro': '#21518e',
  'azul royal': '#3159c6', 'verde lima': '#a7cc41', 'verde escuro': '#246547',
  'verde claro': '#a6d99b', 'rosa claro': '#f7c6d8', 'rosa pink': '#ed4c96',
  'cinza claro': '#c7cbd1', 'cinza escuro': '#555a63', 'off white': '#f3eedf',
  branco: '#f4f4f5', preto: '#24262d', vermelho: '#d65b61', rosa: '#e6a5c4',
  azul: '#759fce', verde: '#7aa58d', amarelo: '#e4c76b', bege: '#d1bd9b',
  marrom: '#8c715d', laranja: '#df9a66', roxo: '#a18abb', cinza: '#9a9da8',
  dourado: '#d9ae51', ouro: '#d9ae51', prata: '#bec5cf', cobre: '#b47349',
  grafite: '#454953', lilas: '#c2a5e2', violeta: '#8e59cc', turquesa: '#39bfc1',
  pink: '#ed4c96', magenta: '#c94290', vinho: '#8b2941', coral: '#f7806e',
  transparente: '#d5e4ea', natural: '#f0e2c3', madeira: '#b3875d',
  black: '#24262d', white: '#f4f4f5', red: '#d65b61', blue: '#759fce',
  green: '#7aa58d', yellow: '#e4c76b', purple: '#a18abb', orange: '#df9a66',
  gray: '#9a9da8', grey: '#9a9da8', gold: '#d9ae51', silver: '#bec5cf',
}

export function chaveFilamento({ material, marca, cor }, gramas) {
  return JSON.stringify([material, marca ?? '', cor].map(s =>
    s.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ')
  ).concat(String(gramas)))
}

export function corFilamento(cor) {
  const texto = cor.trim().toLowerCase()
  const hex = texto.match(/#([a-f0-9]{6}|[a-f0-9]{3})\b/)?.[1]
  if (hex) return '#' + (hex.length === 3 ? hex.replace(/./g, '$&$&') : hex)
  const nome = texto.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ')
  return Object.entries(paleta).find(([chave]) => (' ' + nome + ' ').includes(' ' + chave + ' '))?.[1]
}

/** @param {Array<{cor: string, peso_gasto_gramas: number}>} materiais */
export function coresDoPedido(materiais) {
  const porCor = new Map()
  for (const { cor, peso_gasto_gramas } of materiais) {
    const hex = corFilamento(cor)
    if (!hex) continue
    const atual = porCor.get(hex) ?? { nome: cor, hex, gramas: 0 }
    atual.gramas += peso_gasto_gramas
    porCor.set(hex, atual)
  }
  return [...porCor.values()].sort((a, b) => b.gramas - a.gramas)
}
