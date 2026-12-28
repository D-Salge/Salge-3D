import { PageSizes, PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { getPedidoDetalhes } from '@/app/actions/operacao'
import { linhasKitPdf } from '@/lib/kit-pdf'

export const runtime = 'nodejs'

function moeda(valor: number) {
  return `R$ ${valor.toFixed(2).replace('.', ',')}`
}

function dataBr(data: string | null) {
  if (!data) return 'Não informada'
  return new Date(`${data.slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR')
}

export async function GET(_request: Request, context: RouteContext<'/api/orcamentos/[id]/pdf'>) {
  const { id } = await context.params
  const pedidoId = Number(id)
  if (!Number.isSafeInteger(pedidoId) || pedidoId <= 0) {
    return Response.json({ error: 'Orçamento inválido.' }, { status: 400 })
  }
  const pedido = await getPedidoDetalhes(pedidoId)
  if (!pedido) return Response.json({ error: 'Orçamento não encontrado.' }, { status: 404 })

  const document = await PDFDocument.create()
  let page = document.addPage(PageSizes.A4)
  const regular = await document.embedFont(StandardFonts.Helvetica)
  const bold = await document.embedFont(StandardFonts.HelveticaBold)
  const dark = rgb(0.08, 0.09, 0.1)
  const accent = rgb(0.42, 0.52, 0.05)
  let y = 790

  page.drawText('SALGE 3D', { x: 46, y, size: 22, font: bold, color: accent })
  page.drawText('Orçamento de impressão 3D', { x: 46, y: y - 24, size: 10, font: regular, color: dark })
  page.drawText(pedido.numero_orcamento, { x: 410, y, size: 11, font: bold, color: dark })
  y -= 70

  const linha = (rotulo: string, valor: string, destaque = false) => {
    page.drawText(rotulo, { x: 46, y, size: 9, font: regular, color: rgb(0.35, 0.35, 0.35) })
    page.drawText(valor, { x: 190, y, size: destaque ? 13 : 10, font: destaque ? bold : regular, color: destaque ? accent : dark })
    y -= destaque ? 25 : 19
  }

  linha('Cliente', pedido.cliente_nome)
  linha('Projeto', pedido.nome_da_peca)
  linha('Data', dataBr(pedido.data_pedido))
  linha('Validade', dataBr(pedido.validade_orcamento))
  linha('Previsão de entrega', dataBr(pedido.data_entrega))
  linha('Pagamento', `${pedido.condicao_pagamento || 'A combinar'} · ${pedido.parcelas}x`)
  if (pedido.sinal_percentual > 0) {
    const sinal = Math.round(pedido.valor_total_cobrado * pedido.sinal_percentual) / 100
    linha('Sinal para iniciar', `${pedido.sinal_percentual.toLocaleString('pt-BR')}% · ${moeda(sinal)}`)
    linha('Restante', moeda(pedido.valor_total_cobrado - sinal))
  }
  y -= 14

  if (pedido.composicao_kit) {
    const novaPagina = () => {
      page = document.addPage(PageSizes.A4)
      page.drawText(`SALGE 3D  ·  ${pedido.numero_orcamento}`, { x: 46, y: 790, size: 11, font: bold, color: accent })
      y = 755
    }
    const total = pedido.composicao_kit.reduce((soma, item) => soma + item.quantidade, 0)
    const titulo = `Composição de cada kit · ${total} peças`
    page.drawText(titulo, { x: 46, y, size: 13, font: bold, color: dark })
    y -= 22
    for (const { texto, valor } of linhasKitPdf(pedido.composicao_kit, regular, true)) {
      if (y < 112) novaPagina()
      page.drawText(texto, { x: 54, y, size: 9, font: regular, color: dark })
      if (valor) page.drawText(valor, { x: 549 - regular.widthOfTextAtSize(valor, 9), y, size: 9, font: regular, color: dark })
      y -= 15
    }
    y -= 16
    if (y < 310) novaPagina()
  }

  page.drawText('Resumo comercial', { x: 46, y, size: 13, font: bold, color: dark })
  y -= 26
  linha('Quantidade', `${pedido.quantidade.toLocaleString('pt-BR')} ${pedido.composicao_kit ? (pedido.quantidade === 1 ? 'kit' : 'kits') : 'unidade(s)'}`)
  const valorUnitario = pedido.preco_unitario ?? (
    pedido.quantidade > 0 ? (pedido.valor_total_cobrado - pedido.frete_cobrado + pedido.desconto) / pedido.quantidade : 0
  )
  linha(pedido.composicao_kit ? 'Valor por kit' : 'Valor por unidade', moeda(valorUnitario))
  if (pedido.desconto > 0) linha('Desconto', `- ${moeda(pedido.desconto)}`)
  if (pedido.frete_cobrado > 0) linha('Frete', moeda(pedido.frete_cobrado))
  if (pedido.descricao) {
    y -= 8
    page.drawText('Descrição', { x: 46, y, size: 9, font: regular, color: rgb(0.35, 0.35, 0.35) })
    const descricao = pedido.descricao.replace(/\s+/g, ' ').trim()
    const linhas = descricao.match(/.{1,82}(?:\s|$)/g)?.slice(0, 3) ?? [descricao.slice(0, 82)]
    for (const texto of linhas) {
      page.drawText(texto.trim(), { x: 190, y, size: 9, font: regular, color: dark })
      y -= 15
    }
  }
  y -= 10
  linha('VALOR TOTAL', moeda(pedido.valor_total_cobrado), true)

  page.drawLine({ start: { x: 46, y: 90 }, end: { x: 549, y: 90 }, thickness: 0.5, color: rgb(0.8, 0.8, 0.8) })
  page.drawText('Este documento é um orçamento. A produção começa após a aprovação.', {
    x: 46, y: 70, size: 8, font: regular, color: rgb(0.4, 0.4, 0.4),
  })
  page.drawText('Salge 3D · Peças impressas com precisão.', {
    x: 46, y: 54, size: 8, font: bold, color: accent,
  })

  const bytes = await document.save()
  return new Response(bytes as BodyInit, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${pedido.numero_orcamento}.pdf"`,
      'Cache-Control': 'no-store',
    },
  })
}
