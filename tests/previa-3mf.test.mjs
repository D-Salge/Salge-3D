import test from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import sharp from 'sharp'
import { extrairPrevia3mf, listarPlates3mf } from '../lib/previa-3mf.mjs'

const png = (width, height) => sharp({ create: { width, height, channels: 4, background: '#fa7316' } }).png().toBuffer()
const compactar = zip => zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })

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
