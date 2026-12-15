import { createHash, randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { chaveBambu, cifrarCodigoBambu, decifrarCodigoBambu } from './bambu-segredos.mjs'

const api = 'https://api.bambulab.com/v1/user-service'
const site = 'https://bambulab.com'
const headers = {
  'User-Agent': 'Salge3D/1.0', Accept: 'application/json',
  'X-BBL-Client-Name': 'Salge3D', 'X-BBL-Client-Type': 'erp',
  'X-BBL-Client-Version': '01.00.00.00', 'X-BBL-Language': 'pt-BR',
}

async function ler(response, max) {
  if (!response.body || Number(response.headers.get('content-length')) > max) throw Error('TAMANHO')
  const partes = []
  let bytes = 0
  for await (const parte of response.body) {
    bytes += parte.length
    if (bytes > max) throw Error('TAMANHO')
    partes.push(parte)
  }
  return Buffer.concat(partes)
}

async function json(response) {
  const bytes = await ler(response, 2 * 1024 * 1024)
  return bytes.length ? JSON.parse(bytes.toString()) : {}
}

async function solicitar(url, opcoes, enviar) {
  const response = await enviar(url, {
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12000), ...opcoes,
  })
  if (response.status === 429) throw Error('LIMITE')
  if (response.status === 401) throw Error('EXPIRADA')
  if (response.status === 403) throw Error('BLOQUEADA')
  if (response.status === 400) throw Error('VERIFICACAO')
  if (!response.ok) throw Error('SERVICO')
  return response
}

function cookie(res, nome) {
  const item = res.headers.getSetCookie().find(c => c.startsWith(nome + '='))
  return item?.split(';')[0].slice(nome.length + 1)
}

function validarToken(token) {
  if (typeof token !== 'string' || !/^[\x21-\x7e]{12,16384}$/.test(token)) throw Error('VERIFICACAO')
  return token
}

// O desafio fica apenas no servidor, associado ao administrador que o iniciou.
export function criarAutenticacao(enviar = fetch, agora = Date.now) {
  const desafios = new Map()
  const tentativas = new Map()
  const ocupados = new Set()
  const post = (url, data, extra = {}) => solicitar(url, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', ...extra },
    body: JSON.stringify(data),
  }, enviar)
  async function autenticar(chave, input) {
    const t = agora()
    for (const [id, d] of desafios) if (d.ate <= t) desafios.delete(id)
    for (const [id, a] of tentativas) if (a.ate <= t) tentativas.delete(id)
    const contador = tentativas.get(chave) ?? { ate: t + 600000, n: 0, envio: 0 }
    if (ocupados.has(chave) || ++contador.n > 10) throw Error('LIMITE')
    tentativas.set(chave, contador)
    ocupados.add(chave)
    try {
      let conta, resposta, token
      if (input.acao === 'iniciar') {
        conta = typeof input.email === 'string' ? input.email.trim() : ''
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(conta) || conta.length > 254 ||
            typeof input.senha !== 'string' || input.senha.length > 256) throw Error('DADOS')
        if (contador.envio > t) throw Error('LIMITE')
        desafios.delete(chave)
        contador.envio = t + 60000
        if (input.senha) {
          resposta = await json(await post(api + '/user/login', { account: conta, password: input.senha, apiError: '' }))
        } else {
          const envio = await json(await post(api + '/user/sendemail/code', { email: conta, type: 'codeLogin' }))
          if (envio.code && Number(envio.code) !== 0) throw Error('VERIFICACAO')
          resposta = { loginType: 'verifyCode' }
        }
      } else {
        const desafio = desafios.get(chave)
        if (!desafio || input.desafio !== desafio.id) throw Error('DESAFIO')
        if (typeof input.codigo !== 'string' || !/^\d{6,8}$/.test(input.codigo)) throw Error('VERIFICACAO')
        conta = desafio.conta
        if (desafio.tfa) {
          const csrf = cookie(await solicitar(site + '/api/csrf', { headers }, enviar), 'bbl_csrf_token')
          if (!csrf) throw Error('CSRF')
          const res = await post(site + '/api/sign-in/tfa',
            { tfaKey: desafio.tfa, tfaCode: input.codigo },
            { 'x-bbl-csrf-token': csrf, Cookie: 'bbl_csrf_token=' + csrf, Origin: site })
          token = cookie(res, 'token')
          if (!token) resposta = await json(res)
        } else {
          resposta = await json(await post(api + '/user/login', { account: conta, code: input.codigo }))
        }
      }
      if (token || resposta?.accessToken) {
        const autorizado = validarToken(token || resposta.accessToken)
        desafios.delete(chave)
        return { etapa: 'conectada', token: autorizado }
      }
      const tfa = resposta?.loginType === 'tfa' && resposta.tfaKey
      if (!tfa && resposta?.loginType !== 'verifyCode') throw Error('VERIFICACAO')
      const id = randomUUID()
      desafios.set(chave, { id, conta, tfa, ate: t + 600000 })
      return { etapa: tfa ? 'tfa' : 'email', desafio: id }
    } finally {
      ocupados.delete(chave)
    }
  }
  return { autenticar, cancelar: chave => desafios.delete(chave) }
}

export function salvarCloud(db, tenant, token) {
  const conexao = randomUUID()
  const segredo = cifrarCodigoBambu(validarToken(token), chaveBambu(db.name, { criar: true }), 'cloud:' + tenant)
  db.transaction(() => {
    db.prepare('DELETE FROM bambu_cloud_previas WHERE tenant_id=?').run(tenant)
    db.prepare(`INSERT INTO bambu_cloud(tenant_id,conexao,token_cifrado) VALUES(?,?,?)
      ON CONFLICT(tenant_id) DO UPDATE SET conexao=excluded.conexao,token_cifrado=excluded.token_cifrado,expirada=0`)
      .run(tenant, conexao, segredo)
  })()
}

export function estadoCloud(db, tenant) {
  const conta = db.prepare('SELECT conexao,expirada FROM bambu_cloud WHERE tenant_id=?').get(tenant)
  return conta ? conta.expirada ? 'expirada' : 'conectada' : 'desconectada'
}

export function listarHistorico(db, tenant) {
  return db.prepare(`SELECT h.id,h.nome,h.plate,h.gramas,h.criado_em AS data,i.nome AS impressora
    FROM bambu_cloud_previas h JOIN impressoras i ON i.id=h.impressora_id AND i.tenant_id=h.tenant_id
    WHERE h.tenant_id=? ORDER BY h.id DESC LIMIT 20`).all(tenant)
}

export function tarefaAtual(dados) {
  if (dados.tipoImpressao && dados.tipoImpressao !== 'cloud') return null
  return [dados.subtaskId, dados.taskId].find(v => typeof v === 'string' && /^[1-9]\d{0,19}$/.test(v)) ?? null
}

export async function carregarCapa(url, signal, enviar = fetch) {
  const destino = new URL(url)
  const host = destino.hostname
  if (destino.protocol !== 'https:' || destino.username || destino.password || destino.port ||
      !(host.endsWith('.bambulab.com') || host.endsWith('.bblcdn.com') ||
        /^or-cloud-model-prod\.s3(?:\.dualstack)?\.[a-z0-9-]+\.amazonaws\.com$/.test(host))) throw Error('ORIGEM')
  // A URL assinada é suficiente. O token de conta nunca segue para o CDN.
  const res = await solicitar(destino, { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) }, enviar)
  const bytes = await ler(res, 5 * 1024 * 1024)
  const img = sharp(bytes, { failOn: 'warning', limitInputPixels: 4096 * 4096 })
  const { format } = await img.metadata()
  if (!['png','jpeg','webp'].includes(format)) throw Error('FORMATO')
  return img.resize(600,600,{ fit:'inside', withoutEnlargement:true }).png().toBuffer()
}

export async function buscarNuvem(db, tenant, impressora, serial, conexao, dados, mesa, signal, enviar = fetch) {
  const tarefa = tarefaAtual(dados)
  if (!tarefa || !conexao) return null
  const conta = db.prepare('SELECT token_cifrado,expirada FROM bambu_cloud WHERE tenant_id=? AND conexao=?').get(tenant,conexao)
  if (!conta) return null
  const chave = createHash('sha256').update(serial + ':' + tarefa).digest('hex')
  const cache = db.prepare('SELECT png,plate,gramas FROM bambu_cloud_previas WHERE tenant_id=? AND impressora_id=? AND tarefa=?')
    .get(tenant, impressora, chave)
  if (cache && (!mesa || mesa === cache.plate)) return { ...cache, estado:'pronta', origem:'cloud' }
  if (conta.expirada) return null
  let lista
  try {
    const token = decifrarCodigoBambu(conta.token_cifrado, chaveBambu(db.name), 'cloud:' + tenant)
    lista = await json(await solicitar(api + '/my/tasks', {
      headers: { ...headers, Authorization: 'Bearer ' + token },
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    }, enviar))
  } catch (e) {
    if (['EXPIRADA','BLOQUEADA','CHAVE_LOCAL_AUSENTE','CHAVE_LOCAL_INVALIDA','CODIGO_LOCAL_ILEGIVEL'].includes(e.message))
      db.prepare('UPDATE bambu_cloud SET expirada=1 WHERE tenant_id=? AND conexao=?').run(tenant,conexao)
    throw e
  }
  const alvo = lista.hits?.find(t => String(t.id) === tarefa && t.deviceId === serial)
  if (!alvo?.cover) return null
  const plate = Number(alvo.plateIndex || mesa)
  if (!Number.isSafeInteger(plate) || plate < 1 || plate > 9999 || (mesa && mesa !== plate)) return null
  const png = await carregarCapa(alvo.cover,signal,enviar)
  signal.throwIfAborted()
  const gramas = Number.isFinite(alvo.weight) && alvo.weight > 0 ? alvo.weight : null
  const nome = String(dados.arquivo || alvo.title || 'Impressão').slice(0,200)
  const salva = db.transaction(() => {
    // Não publicar uma resposta que chegou depois de desvincular ou trocar de conta.
    if (!db.prepare('SELECT 1 FROM bambu_cloud WHERE tenant_id=? AND conexao=?').get(tenant,conexao)) return false
    db.prepare(`INSERT OR IGNORE INTO bambu_cloud_previas(tenant_id,impressora_id,tarefa,nome,plate,gramas,png)
      VALUES(?,?,?,?,?,?,?)`).run(tenant,impressora,chave,nome,plate,gramas,png)
    db.prepare(`DELETE FROM bambu_cloud_previas WHERE tenant_id=? AND id NOT IN
      (SELECT id FROM bambu_cloud_previas WHERE tenant_id=? ORDER BY id DESC LIMIT 20)`).run(tenant,tenant)
    return true
  })()
  return salva ? { estado:'pronta', origem:'cloud', png, plate, gramas } : null
}
