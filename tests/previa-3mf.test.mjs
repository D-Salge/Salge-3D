import test from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import sharp from 'sharp'
import { enquadrarCapa } from '../lib/enquadrar-capa.mjs'
import { extrairPrevia3mf, extrairPreviaImpressora, listarPlates3mf, simularCor3mf } from '../lib/previa-3mf.mjs'
import { corFilamento, coresDoPedido } from '../lib/cores-filamento.mjs'

const png = (width, height) => sharp({ create: { width, height, channels: 4, background: '#fa7316' } }).png().toBuffer()
const compactar = zip => zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })

test('usa a paleta do estoque ou o código informado e prioriza a maior gramatura por cor', () => {
  assert.equal(corFilamento('PLA Azul-Marinho fosco'), '#23395b')
  assert.equal(corFilamento('Lilás'), '#c2a5e2')
  assert.equal(corFilamento('Azul #05A6FF'), '#05a6ff')
  assert.equal(corFilamento('#0aF'), '#00aaff')
  const materiais = [
    { cor: 'Branco', peso_gasto_gramas: 50 },
    { cor: 'Preto', peso_gasto_gramas: 35 },
    { cor: 'Black', peso_gasto_gramas: 25 },
    { cor: 'Cor desconhecida', peso_gasto_gramas: 80 },
  ]
  assert.deepEqual(coresDoPedido(materiais).map(c => c.hex), ['#24262d', '#f4f4f5'])
  assert.deepEqual(coresDoPedido([]), [])
  assert.deepEqual(coresDoPedido(materiais.slice(-1)), [])
})

test('simula a cor do pedido sem perder sombras, transparência ou modificar a imagem original', async () => {
  const original = await sharp(Buffer.from([200, 80, 0, 255, 100, 40, 0, 128, 0, 0, 0, 0]),
    { raw: { width: 3, height: 1, channels: 4 } }).png().toBuffer()
  const antes = Buffer.from(original)
  const simulada = await simularCor3mf(original, '3264c8')
  const pixels = await sharp(simulada).raw().toBuffer()
  assert.deepEqual([...pixels.subarray(0, 4)], [50, 100, 200, 255])
  assert.ok(pixels[6] > 0 && pixels[6] < 200)
  assert.equal(pixels[7], 128)
  assert.equal(pixels[11], 0)
  assert.deepEqual(original, antes)
})

test('enquadra só a área visível da capa sem perder detalhes separados ou alterar o original', async () => {
  const original = await sharp({ create: { width: 512, height: 512, channels: 4, background: '#0000' } })
    .composite([{ input: await png(200, 200), left: 142, top: 146 },
      { input: await png(1, 1), left: 369, top: 367 }]).png().toBuffer()
  const antes = Buffer.from(original)
  const meta = await sharp(await enquadrarCapa(original)).metadata()
  assert.deepEqual([meta.width, meta.height], [228, 222])
  assert.deepEqual(original, antes)
  const opaca = await png(140, 60)
  assert.equal(await enquadrarCapa(opaca), opaca)
  const vazia = await sharp({ create: { width: 16, height: 16, channels: 4, background: '#0000' } }).png().toBuffer()
  assert.equal(await enquadrarCapa(vazia), vazia)
})

test('lê apenas a plate solicitada, prefere o PNG maior e limita a resolução', async () => {
  const zip = new JSZip()
  zip.file('Metadata/plate_10_small.png', await png(30, 20))
  zip.file('Metadata/plate_2.png', await png(1200, 800))
  zip.file('Metadata/plate_2_small.png', await png(60, 40))
  zip.file('Metadata/plate_3.gcode', 'teste')
  zip.file('Metadata/thumbnail.png', await png(1, 1))
  const dados = await compactar(zip)
  assert.deepEqual(await listarPlates3mf(dados), [2, 10])
  assert.equal(await extrairPrevia3mf(dados, 1), null)
  assert.deepEqual(await extrairPrevia3mf(dados, 'capa'), await extrairPrevia3mf(dados, 2))
  const meta = await sharp(await extrairPrevia3mf(dados, 2)).metadata()
  assert.equal(meta.format, 'png')
  assert.equal(meta.width, 600)
  assert.equal(meta.height, 400)
  assert.equal((await sharp(await extrairPrevia3mf(dados, 10)).metadata()).width, 30)
})

test('ignora entradas fora do padrão, miniaturas grandes e projetos inválidos', async () => {
  const zip = new JSZip()
  zip.file('Metadata/plate_1.png', Buffer.alloc(5 * 1024 * 1024))
  zip.file('outra/Metadata/plate_2.png', await png(20, 20))
  zip.file('Metadata/plate_3.png', Buffer.alloc(50))
  const dados = await compactar(zip)
  assert.deepEqual(await listarPlates3mf(dados), [3])
  assert.equal(await extrairPrevia3mf(dados, 1), null)
  assert.equal(await extrairPrevia3mf(dados, 3), null)
  assert.deepEqual(await listarPlates3mf(Buffer.from('PK inválido')), [])
  assert.equal(await extrairPrevia3mf(dados.subarray(0, 48), 1), null)
})

const modelo = `<model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <resources><object id="1"><mesh>
    <vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="0" y="10" z="0"/></vertices>
    <triangles><triangle v1="0" v2="1" v3="2"/></triangles>
  </mesh></object></resources>
  <build><item objectid="1"/><item objectid="1" transform="1 0 0 0 1 0 0 0 1 30 0 0"/></build>
</model>`

test('gera a capa de um 3MF sem imagens respeitando a montagem e sem inventar uma plate', async () => {
  const zip = new JSZip()
  zip.file('3D/3dmodel.model', modelo)
  const dados = await compactar(zip)
  assert.deepEqual(await listarPlates3mf(dados), [])
  assert.equal(await extrairPrevia3mf(dados, 1), null)
  assert.equal(await extrairPreviaImpressora(dados), null)
  const imagem = await extrairPrevia3mf(dados, 'capa')
  assert.ok(imagem)
  const { data, info } = await sharp(imagem).extractChannel('alpha').raw().toBuffer({ resolveWithObject: true })
  assert.equal(info.width, 600)
  const coluna = x => data.some((alfa, i) => i % info.width === x && alfa > 0)
  assert.ok(coluna(60) && coluna(500) && !coluna(300))

  zip.file('Metadata/thumbnail.png', await png(70, 60))
  const capa = await extrairPrevia3mf(await compactar(zip), 'capa')
  assert.equal((await sharp(capa).metadata()).width, 70)
})

test('descarta modelos inválidos ou acima do limite da prévia', async () => {
  for (const xml of [modelo.replace('v3="2"', 'v3="9"'), '<!DOCTYPE model>' + modelo,
    modelo.replace('x="10"', 'x="Infinity"'), modelo + ' '.repeat(4 * 1024 * 1024)]) {
    const zip = new JSZip()
    zip.file('3D/3dmodel.model', xml)
    assert.equal(await extrairPrevia3mf(await compactar(zip), 'capa'), null)
  }
})
