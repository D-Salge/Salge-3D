import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as proximo } from 'node:timers/promises'
import JSZip from 'jszip'
import sharp from 'sharp'
import { buscarProjeto, criarPreviaBambu, projetoAtual } from '../lib/bambu-previa.mjs'
import { extrairPreviaImpressora } from '../lib/previa-3mf.mjs'

const config = { host: '192.168.0.10', serial: 'TESTBAMBU001', accessCode: 'local123' }
const snapshot = { dadosAtuais: true, jobKey: 'A', estado: 'RUNNING', dados: { arquivo: 'Cubo' } }
async function projeto(plates) {
  const zip = new JSZip()
  for (const n of plates) {
    const png = await sharp({ create: { width: n, height: 4, channels: 3, background: 'orange' } }).png().toBuffer()
    zip.file('Metadata/plate_' + n + '.png', png)
  }
  return zip.generateAsync({ type: 'nodebuffer' })
}

test('P2S e A1 Mini usam o arquivo anunciado ou o nome da tarefa e a mesa da telemetria', () => {
  const a = projetoAtual({ arquivo: 'Cubo azul', caminhoArquivo: '/data/Metadata/plate_2.gcode' })
  assert.equal(a.plate, 2)
  assert.equal(a.caminhos[0], '/cache/Cubo azul.gcode.3mf')
  assert.ok(a.caminhos.includes('/Cubo azul.3mf'))
  const b = projetoAtual({ arquivo: 'Outro', caminhoArquivo: '/model/Peça.gcode.3mf' })
  assert.equal(b.caminhos[0], '/model/Peça.gcode.3mf')
  assert.ok(b.caminhos.every(p => !p.includes('Outro')))
  assert.equal(projetoAtual({ caminhoArquivo: 'Metadata/plate_1.gcode' }), null)
  for (const arquivo of ['../segredo', 'a\\b', 'A\r\nDELE x', 'http://outro', 'a/b', '.env', '']) {
    assert.equal(projetoAtual({ arquivo }), null)
  }
})

test('FTPS exige TLS, usa as credenciais locais e só tenta outros caminhos se o arquivo não existir', async () => {
  const bytes = await projeto([1,2])
  const comandos = []
  const cliente = {
    async connectImplicitTLS(host, port, opts) {
      comandos.push([host, port, opts.servername, opts.rejectUnauthorized, !!opts.ca])
    },
    async login(user, code) { comandos.push([user, code === config.accessCode]) },
    async send(cmd) { comandos.push(cmd) },
    async downloadTo(dest, path) {
      comandos.push(path)
      if (path.endsWith('gcode.3mf')) throw Object.assign(new Error(), {code: 550})
      dest.end(bytes)
    },
    close() { comandos.push('fechado') },
  }
  const nome = projetoAtual({ arquivo: 'Cubo', caminhoArquivo: 'Metadata/plate_2.gcode' })
  const resultado = await buscarProjeto(config, nome, new AbortController().signal, () => cliente)
  assert.deepEqual(comandos, [
    [config.host,990,config.serial,true,true], ['bblp',true], 'TYPE I', 'PBSZ 0', 'PROT P',
    '/cache/Cubo.gcode.3mf', '/cache/Cubo.3mf', 'fechado',
  ])
  assert.equal(resultado.plate, 2)
  assert.equal((await sharp(resultado.png).metadata()).width, 2)
  cliente.login = async () => { throw Object.assign(new Error(config.accessCode), {code:530}) }
  assert.deepEqual(await buscarProjeto(config, nome, new AbortController().signal, () => cliente), {estado:'acesso'})
  assert.equal(comandos.at(-1), 'fechado')
})

test('não usa capa arbitrária para uma mesa ambígua, diferente ou ausente', async () => {
  const varias = await projeto([1,2])
  assert.deepEqual(await extrairPreviaImpressora(varias), { estado: 'varias' })
  assert.equal(await extrairPreviaImpressora(varias,3), null)
  assert.equal((await extrairPreviaImpressora(await projeto([4]))).plate,4)
  assert.equal(await extrairPreviaImpressora(Buffer.from('invalido')), null)
})

test('compartilha a leitura por execução, cancela resultados atrasados e descarta a prévia ao desconectar', async () => {
  const pendentes = []
  const cache = criarPreviaBambu(config, (_, __, signal) => new Promise(resolve => pendentes.push({resolve,signal})))
  assert.equal(cache.atualizar(snapshot).estado,'buscando')
  cache.atualizar(snapshot)
  assert.equal(pendentes.length,1)
  const nova = {...snapshot, jobKey:'B', estado:'PAUSE'}
  cache.atualizar(nova)
  assert.equal(pendentes[0].signal.aborted,true)
  const png = Buffer.from('nova')
  pendentes[1].resolve({estado:'pronta',plate:2,png})
  pendentes[0].resolve({estado:'pronta',plate:1,png:Buffer.from('antiga')})
  await proximo()
  const info = cache.atualizar(nova)
  assert.equal(info.plate,2)
  assert.equal('png' in info,false)
  assert.equal(cache.imagem(nova,info.id),png)
  assert.equal(cache.imagem(nova,'outro'),null)
  assert.equal(cache.imagem({...nova,dadosAtuais:false},info.id),null)
  assert.equal(cache.atualizar({...nova,estado:'FINISH'}),null)
})

test('limita tentativas por execução e aguarda identificação do projeto', async () => {
  let qtd = 0, tempo = 0
  const cache = criarPreviaBambu(config, async () => { qtd++; throw Error('privado') }, () => tempo)
  assert.equal(cache.atualizar({...snapshot,dados:{}}).estado,'aguardando')
  for(let i=0; i<50; i++){
    tempo += 5000
    cache.atualizar(snapshot)
    await proximo()
  }
  assert.equal(qtd,3)
  assert.deepEqual(cache.atualizar(snapshot),{estado:'indisponivel'})
})
