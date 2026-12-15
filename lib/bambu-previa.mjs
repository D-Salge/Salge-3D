import { Client } from 'basic-ftp'
import { Writable } from 'node:stream'
import { randomUUID } from 'node:crypto'
import { BAMBU_CA } from './bambu-ca.mjs'
import { validarConexaoBambu } from './bambu-telemetria.mjs'
import { extrairPreviaImpressora, MAX_PROJETO_BAMBU } from './previa-3mf.mjs'

const ativas = new Set(['RUNNING', 'PAUSE', 'PREPARE', 'SLICING'])
const dirs = ['/cache/', '/', '/model/']

// Nunca seguir URLs, trocar de host ou usar caminhos enviados pelo navegador.
export function projetoAtual({ arquivo, caminhoArquivo }) {
  const seguro = s => typeof s === 'string' && s.length <= 200 &&
    !/[\x00-\x1f\x7f\\:*?"<>|]/.test(s) && !s.includes('..')
  const caminho = seguro(caminhoArquivo) ? caminhoArquivo : ''
  const match = /(?:^|\/)plate_([1-9]\d{0,3})\.gcode$/i.exec(caminho)
  const plate = match ? Number(match[1]) : undefined
  const externo = /\.3mf$/i.test(caminho)
  const nome = externo ? caminho.split('/').pop() :
    arquivo || (!match && caminho.split('/').pop())
  if (!seguro(nome) || !nome.trim() || nome.includes('/') || nome.startsWith('.')) return null
  const nomes = /\.3mf$/i.test(nome) ? [nome] :
    /\.gcode$/i.test(nome) ? [nome + '.3mf'] : [nome + '.gcode.3mf', nome + '.3mf']
  const direto = externo && /^\/?(?:(?:cache|model)\/)?[^/]+$/i.test(caminho)
    ? ['/' + caminho.replace(/^\//, '')] : []
  return { plate, caminhos: [...new Set([...direto, ...dirs.flatMap(dir => nomes.map(n => dir + n))])] }
}

async function baixar(client, caminho) {
  const partes = []
  let tamanho = 0
  const destino = new Writable({
    write(chunk, _, done) {
      tamanho += chunk.length
      if (tamanho > MAX_PROJETO_BAMBU) {
        done(new Error('LIMITE_3MF'))
        return
      }
      partes.push(chunk)
      done()
    },
  })
  await client.downloadTo(destino, caminho)
  return Buffer.concat(partes, tamanho)
}

// Só RETR de nomes derivados do relatório atual. O modo passivo do cliente
// mantém o host do canal de controle inclusive quando PASV anuncia outro IP.
export async function buscarProjeto(config, projeto, signal, criarCliente = () => new Client(10000)) {
  validarConexaoBambu(config)
  const client = criarCliente()
  const fechar = () => client.close()
  const timer = setTimeout(fechar, 60000)
  signal.addEventListener('abort', fechar, { once: true })
  try {
    signal.throwIfAborted()
    await client.connectImplicitTLS(config.host, 990, {
      ca: BAMBU_CA, servername: config.serial, rejectUnauthorized: true,
      minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2',
    })
    await client.login('bblp', config.accessCode)
    await client.send('TYPE I')
    await client.send('PBSZ 0')
    await client.send('PROT P')
    for (const caminho of projeto.caminhos) {
      signal.throwIfAborted()
      try {
        const bytes = await baixar(client, caminho)
        return await extrairPreviaImpressora(bytes, projeto.plate) ?? { estado: 'semImagem' }
      } catch (e) {
        if (e.message === 'LIMITE_3MF') return { estado: 'grande' }
        if (e.code !== 550) throw e
      }
    }
    return { estado: 'ausente' }
  } catch (erro) {
    return { estado: erro.code === 530 ? 'acesso' : 'indisponivel' }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', fechar)
    fechar()
  }
}

// Um carregamento por impressora e execução, compartilhado entre as abas.
// A consulta de telemetria não fica bloqueada durante a transferência.
let transferencias = 0
/** @param {((conta: string, dados: object, mesa: number | undefined, signal: AbortSignal) => Promise<object|null>) | null} nuvem */
export function criarPreviaBambu(config, buscar = buscarProjeto, agora = Date.now, nuvem = null) {
  let atual
  function limpar() {
    atual?.controller.abort()
    atual = undefined
  }
  /** @param {string|null} conexao */
  function atualizar(snapshot, conexao = null) {
    const { dadosAtuais, jobKey, dados, estado } = snapshot
    if (!dadosAtuais || !jobKey || !ativas.has(estado)) {
      limpar()
      return null
    }
    const projeto = projetoAtual(dados)
    if (projeto && !projeto.plate && dados.plate) projeto.plate = dados.plate
    const chave = JSON.stringify([jobKey, projeto, conexao, dados.taskId, dados.subtaskId, dados.plate, dados.tipoImpressao])
    if (atual?.chave !== chave) limpar()
    if (!projeto && !(nuvem && conexao && (dados.taskId || dados.subtaskId))) return { estado: 'aguardando' }
    if (atual && agora() < atual.repetirEm) return atual.info
    if (transferencias >= 2) return { estado: 'buscando' }
    const tentativa = (atual?.tentativa ?? 0) + 1
    const item = {
      chave, tentativa, controller: new AbortController(), repetirEm: Infinity,
      info: { estado: 'buscando' }, png: null,
    }
    atual = item
    transferencias++
    async function resolver() {
      const { signal } = item.controller
      if (conexao && nuvem) {
        try {
          const capa = await nuvem(conexao, dados, projeto?.plate ?? dados.plate, signal)
          if (capa) return capa
        } catch {
          // A falha da nuvem não impede a leitura do projeto pela rede local.
        }
      }
      signal.throwIfAborted()
      return projeto ? buscar(config, projeto, signal) : { estado: 'ausente' }
    }
    void resolver()
      .catch(() => ({ estado: 'indisponivel' }))
      .then(resultado => {
        if (atual !== item) return
        const { estado, png, plate } = resultado
        if (estado === 'pronta' && png) {
          item.png = png
          item.info = { estado, plate, id: randomUUID(), origem: resultado.origem ?? 'local', gramas: resultado.gramas ?? null }
          return
        }
        item.info = { estado }
        if (tentativa < 3 && ['indisponivel', 'ausente'].includes(estado))
          item.repetirEm = agora() + tentativa * 30000
      })
      .finally(() => { transferencias-- })
    return item.info
  }
  /** @param {string|null} conexao */
  function imagem(snapshot, id, conexao = null) {
    const info = atualizar(snapshot, conexao)
    return info?.estado === 'pronta' && info.id === id ? atual.png : null
  }
  return { atualizar, imagem, limpar }
}
