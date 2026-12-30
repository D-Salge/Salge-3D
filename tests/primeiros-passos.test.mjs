import test from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { lerFatiado, lerGcode, lerModelosKit, sugerirMaterial } from '../lib/arquivos-fatiados.mjs'
import { lerCompra } from '../lib/leitura-filamentos.mjs'

const exemplo = '; model printing time: 1h 1m; total estimated time: 1h 5m 4s\n' +
  '; filament used [g] = 10.25, 0, 7\n; filament_colour = #000000;#ffffff;#FF0000FF\n' +
  '; filament_type = PLA;PLA;PETG\n; total filament used [g] = 17.25\n'

test('G-code mantém os índices dos extrusores, ignora os ociosos e usa o tempo total', async () => {
  const p = await lerFatiado(new File([exemplo], 'teste.gcode'))
  assert.equal(p.segundos, 3904)
  assert.deepEqual(p.cores, [
    { gramas: 10.25, hex: '#000000', material: 'PLA' },
    { gramas: 7, hex: '#FF0000', material: 'PETG' },
  ])
  assert.equal(lerGcode('; estimated printing time (normal mode) = 1d 3h 8s\n; filament used [g] = 3.2').segundos, 97208)
  assert.throws(() => lerGcode(';TIME:3600\n;Filament used: 1.5m'), /gramas/)
  assert.throws(() => lerGcode(';TIME:3600\n; filament used [g] = 1,?'), /gramas/)
})

async function projeto(zip) {
  return new File([await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })], 'peca.gcode.3mf')
}

test('3MF soma placas do resumo do Bambu e ignora rolos sem consumo', async () => {
  const placa = '<plate><metadata key="prediction" value="2400"/><filament type="PLA" color="#FFFFFF" used_g="10.2"/><filament used_g="0"/></plate>'
  const arquivo = await projeto(new JSZip().file('Metadata/slice_info.config', '<config>' + placa.repeat(2) + '</config>'))
  const p = await lerFatiado(arquivo)
  assert.equal(p.segundos, 4800)
  assert.equal(p.cores.length, 2)
  assert.deepEqual(p.cores[1], { gramas: 10.2, hex: '#FFFFFF', material: 'PLA' })
})

test('3MF aceita placas G-code e recusa projetos não fatiados ou incompletos', async () => {
  const zip = new JSZip().file('Metadata/slice_info.config', '<config/>')
  await assert.rejects(lerFatiado(await projeto(zip)), /Fatie/)
  zip.file('Metadata/plate_1.gcode', exemplo)
  assert.equal((await lerFatiado(await projeto(zip))).segundos, 3904)
  zip.file('Metadata/plate_2.gcode', ';TIME:3600')
  await assert.rejects(lerFatiado(await projeto(zip)), /Fatie/)
})

test('sem resumo, a separação usa os números dos G-codes em ordem numérica', async () => {
  const zip = new JSZip().file('Metadata/plate_10.gcode', exemplo)
    .file('Metadata/plate_2.gcode', ';TIME:420\n; filament used [g] = 3')
  const modelos = await lerModelosKit(await projeto(zip), [])
  assert.deepEqual(modelos.map(p => [p.placa, p.segundos, p.cores[0].gramas]), [[2, 420, 3], [10, 3904, 10.25]])
  assert.ok(modelos.every(m => !m.miniatura))
})

test('sugestão respeita o polímero e deixa empates em aberto', () => {
  const f = { id: 1, cor: 'Preto', material: 'PLA' }
  const alvo = { hex: '#000000', material: 'PLA' }
  assert.equal(sugerirMaterial(alvo, [f]), 1)
  assert.equal(sugerirMaterial(alvo, [f, { ...f, id: 2 }]), 0)
  assert.equal(sugerirMaterial(alvo, [{ ...f, material: 'ABS' }]), 0)
  assert.equal(sugerirMaterial(alvo, [{ ...f, cor: 'Branco' }]), 0)
})

test('IA devolve somente a prévia validada e mantém preço ausente para revisão', async () => {
  const linha = { material: 'PLA', marca: 'Exemplo', cor: 'Preto', gramas: 1000, rolos: 2, preco: 0 }
  const simular = item => async (url, opcoes) => {
    assert.equal(new URL(url).hostname, '127.0.0.1')
    assert.equal(JSON.parse(opcoes.body).messages.at(-1).content, 'compra')
    return Response.json({ message: { content: JSON.stringify({ itens: [item] }) } })
  }
  assert.deepEqual(await lerCompra('compra', simular({ ...linha, id: 9 })), [linha])
  await assert.rejects(lerCompra('compra', simular({ ...linha, preco: 'grátis' })), /inválido/)
})

test('preço escrito por rolo prevalece sobre cálculo da IA e total é dividido uma única vez', async () => {
  const item = { material: 'PETG', marca: '', cor: 'Preto', gramas: 1000, rolos: 2, preco: 45, precoTotal: true }
  const simular = async () => Response.json({ message: { content: JSON.stringify({ itens: [item] }) } })
  assert.equal((await lerCompra('2 rolos de PETG preto a R$ 90 cada', simular))[0].preco, 90)
  assert.equal((await lerCompra('2 rolos de PETG preto por R$ 90,50 no total', simular))[0].preco, 45.25)
  assert.equal((await lerCompra('2 rolos de PETG preto por R$ 1.200,00 no total', simular))[0].preco, 600)
})
