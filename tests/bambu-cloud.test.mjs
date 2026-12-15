import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as tick } from 'node:timers/promises'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import { migrations } from '../lib/migrations.mjs'
import { criarPreviaBambu } from '../lib/bambu-previa.mjs'
import { lerRelatorioBambu } from '../lib/bambu-telemetria.mjs'
import { criarAutenticacao, estadoCloud, salvarCloud, listarHistorico, carregarCapa, buscarNuvem } from '../lib/bambu-cloud.mjs'

const token = 'sessao-de-teste-' + 'a'.repeat(1200)
const email = 'teste@example.org'
const entrada = { acao:'iniciar', email, senha:'' }
const imagem = 'https://or-cloud-model-prod.s3.dualstack.us-west-2.amazonaws.com/private/capa.png?sig=privada'
const tarefa = { deviceId:'MAQUINA', id:582, plateIndex:2, weight:18.5, cover:imagem }
const dados = lerRelatorioBambu(Buffer.from(JSON.stringify({ print:{
  subtask_name:'Caixa', print_type:'cloud', subtask_id:582, gcode_state:'RUNNING', plate_idx:2,
} })))
function banco(t) {
  const pasta = mkdtempSync(join(tmpdir(),'salge-cloud-'))
  const db = new Database(join(pasta,'cloud.sqlite'))
  t.after(() => { db.close(); rmSync(pasta,{ recursive:true, force:true }) })
  db.exec(`CREATE TABLE tenants(id INTEGER PRIMARY KEY);
    CREATE TABLE impressoras(id INTEGER PRIMARY KEY,tenant_id INTEGER,nome TEXT);
    INSERT INTO tenants VALUES(1),(2);
    INSERT INTO impressoras VALUES(9,1,'P2S'),(11,2,'A1 Mini');`)
  db.exec(migrations.find(m => m.version === 38).sql)
  salvarCloud(db,1,token)
  return { db, id:db.prepare('SELECT conexao FROM bambu_cloud').get().conexao }
}

test('código por e-mail fica vinculado ao administrador e expira', async () => {
  let tempo = 1000
  const login = criarAutenticacao(async (url,opts) => {
    const body = JSON.parse(opts.body)
    if (url.endsWith('sendemail/code')) {
      assert.deepEqual(body,{email,type:'codeLogin'})
      return Response.json({})
    }
    assert.deepEqual(body,{account:email,code:'123456'})
    return Response.json({ accessToken:token })
  }, () => tempo)
  const a = await login.autenticar('1:1',entrada)
  assert.equal(a.etapa,'email')
  const confirmar = { codigo:'123456',desafio:a.desafio }
  await assert.rejects(login.autenticar('2:1',confirmar),/DESAFIO/)
  assert.equal((await login.autenticar('1:1',confirmar)).token,token)
  await assert.rejects(login.autenticar('1:1',confirmar),/DESAFIO/)
  await assert.rejects(login.autenticar('1:1',entrada),/LIMITE/)
  const b = await login.autenticar('1:3',entrada)
  tempo += 610000
  await assert.rejects(login.autenticar('1:3',{...confirmar,desafio:b.desafio}),/DESAFIO/)
})

test('login com segundo fator valida CSRF e mantém o desafio da Bambu fora do navegador', async () => {
  const auth = criarAutenticacao(async (url,opts) => {
    if (url.endsWith('/login')) return Response.json({loginType:'tfa',tfaKey:'privada'})
    if (url.endsWith('/csrf')) return new Response(null,{status:204,headers:{'Set-Cookie':'bbl_csrf_token=teste; Secure'}})
    assert.equal(opts.headers['x-bbl-csrf-token'],'teste')
    assert.deepEqual(JSON.parse(opts.body),{tfaKey:'privada',tfaCode:'555111'})
    return new Response(null,{headers:{'Set-Cookie':'token=' + token + '; Secure'}})
  })
  const inicio = await auth.autenticar('1:2',{...entrada,senha:'teste'})
  assert.equal(inicio.etapa,'tfa')
  assert.doesNotMatch(JSON.stringify(inicio),/privada/)
  assert.equal((await auth.autenticar('1:2',{desafio:inicio.desafio,codigo:'555111'})).token,token)
})

test('a capa exige conta, máquina, tarefa e mesa corretas e é recuperada do histórico sem nova chamada', async t => {
  const { db,id } = banco(t)
  assert.equal(dados.plate,2)
  assert.equal(db.prepare('SELECT token_cifrado FROM bambu_cloud').get().token_cifrado.includes(token),false)
  const png = await sharp({create:{width:700,height:350,channels:3,background:'orange'}}).png().toBuffer()
  let downloads = 0
  const enviar = async (url,opts) => {
    assert.equal(opts.redirect,'error')
    if (String(url).endsWith('/my/tasks')) {
      assert.equal(opts.headers.Authorization,'Bearer '+token)
      return Response.json({hits:[{...tarefa,id:580,cover:'invalida'},tarefa]})
    }
    assert.equal(String(url),imagem)
    assert.equal(opts.headers,undefined)
    downloads++
    return new Response(png)
  }
  const buscar = (serial,mesa,tenant=1) => buscarNuvem(db,tenant,9,serial,id,dados,mesa,new AbortController().signal,enviar)
  assert.equal(await buscar('OUTRA',2),null)
  assert.equal(await buscar('MAQUINA',1),null)
  assert.equal(await buscar('MAQUINA',2,2),null)
  const capa = await buscar('MAQUINA',2)
  assert.equal(capa.gramas,18.5)
  assert.equal((await sharp(capa.png).metadata()).width,600)
  assert.deepEqual((await buscar('MAQUINA',2)).png,capa.png)
  assert.equal(downloads,1)
  assert.equal(listarHistorico(db,1).length,1)
  assert.deepEqual(listarHistorico(db,2),[])
  salvarCloud(db,1,token)
  assert.deepEqual(listarHistorico(db,1),[])
  assert.equal(await buscar('MAQUINA',2),null)
})

test('recusa endereços externos e conteúdo indevido, sem seguir redirecionamentos', async () => {
  for (const url of ['http://cdn.bambulab.com/x','https://127.0.0.1/x','https://bambulab.com.example.com/', 'https://cdn.bambulab.com:8443/x']) {
    await assert.rejects(carregarCapa(url,new AbortController().signal,()=>assert.fail()),/ORIGEM/)
  }
  await assert.rejects(carregarCapa(imagem,new AbortController().signal,async () => new Response('html')))
  await assert.rejects(carregarCapa(imagem,new AbortController().signal,async () => new Response('x',{headers:{'Content-Length':'9000000'}})),/TAMANHO/)
})

test('sessão expirada avisa o ERP e permite a mesma execução receber a imagem local ou de uma nova conta', async t => {
  const {db,id} = banco(t)
  const png = Buffer.from('teste')
  const m = criarPreviaBambu({},async()=>({estado:'pronta',png,plate:2}),Date.now,
    async (conta, d, placa, signal) => conta === id ?
      buscarNuvem(db,1,9,'MAQUINA',id,d,placa,signal,async()=>new Response(null,{status:401})) :
      {estado:'pronta',origem:'cloud',png,plate:2})
  const snap={dados,estado:'RUNNING',jobKey:'job',dadosAtuais:true}
  m.atualizar(snap,id)
  await tick()
  const local = m.atualizar(snap,id)
  assert.equal(estadoCloud(db,1),'expirada')
  assert.equal(local.origem,'local')
  assert.equal(m.imagem(snap,local.id,'outra-conta'),null)
  await tick()
  assert.equal(m.atualizar(snap,'outra-conta').origem,'cloud')
  m.limpar()
})
