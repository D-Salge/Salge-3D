import Link from 'next/link'
import { notFound } from 'next/navigation'
import db from '@/lib/db'
import { exigirSessao } from '@/lib/session'
import { conferirMes, mesAnterior, mesDaLoja, mesValido } from '@/lib/fechamento-mensal.mjs'
import { ConfirmarFechamento } from '@/app/components/ConfirmarFechamento'

export const metadata = { title: 'Fechamento mensal' }
export const dynamic = 'force-dynamic'

type Resumo = { pedidos: number; faturamento: number; custos: number; meta: number; recebido: number; pago: number; linhas: number; pendentes: number }
type Versao = { versao: number; responsavel: string; criado_em: string; motivo: string; resumo: Resumo }

const moeda = (centavos: number) => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const periodo = (mes: string) => mes.slice(5) + '/' + mes.slice(0, 4)
const painel = 'rounded-xl border border-border bg-card p-5'

function Totais({ resumo }: { resumo: Resumo }) {
  const linhas = [
    ['Pedidos finalizados', resumo.pedidos], ['Faturamento bruto', moeda(resumo.faturamento)],
    ['Meta de faturamento', moeda(resumo.meta)], ['Custos dos pedidos finalizados', moeda(resumo.custos)],
    ['Recebimentos', moeda(resumo.recebido)], ['Despesas pagas', moeda(resumo.pago)],
    ['Recebimentos menos despesas pagas', moeda(resumo.recebido - resumo.pago)],
    ['Linhas de extrato importadas', resumo.linhas], ['Linhas pendentes de conciliação', resumo.pendentes],
  ] as const
  return <dl className="mt-3 divide-y divide-border">{linhas.map(([nome, valor]) =>
    <div className="flex justify-between gap-3 py-2" key={nome}><dt>{nome}</dt><dd className="text-right font-medium tabular-nums">{valor}</dd></div>
  )}</dl>
}

export default async function Page({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const sessao = await exigirSessao()
  const hoje = mesDaLoja()
  const mes = (await searchParams).mes ?? mesAnterior(hoje)
  if (!mesValido(mes) || mes > hoje) notFound()
  const { resumo, versoes }: { resumo: Resumo; versoes: Versao[] } = db.transaction(() => conferirMes(db, sessao.tenantId, mes))()
  const meses = db.prepare('SELECT DISTINCT mes FROM fechamentos_mensais WHERE tenant_id = ? ORDER BY mes DESC').all(sessao.tenantId) as { mes: string }[]
  const ultima = versoes[0]
  const previa = JSON.stringify(resumo)
  const mudou = ultima && previa !== JSON.stringify(ultima.resumo)
  const podeFechar = sessao.perfil === 'admin' && mes < hoje && !resumo.pendentes && (!ultima || mudou)
  return <div className="mx-auto grid max-w-4xl gap-5 p-5 text-sm">
    <Link href="/financeiro" className="text-muted-foreground">← Financeiro</Link>
    <h1 className="text-3xl font-semibold">Fechamento mensal</h1>
    <form className="flex flex-wrap items-end gap-3">
      <label>Mês de referência<input type="month" name="mes" required defaultValue={mes} max={hoje} key={mes} className="mt-1 block rounded-lg border border-border bg-background p-2" /></label>
      <button className="rounded-lg border border-border px-4 py-2">Consultar mês</button>
      <Link href="/financeiro/conciliacao" className="px-2 py-2 text-info">Conciliar banco</Link>
    </form>
    {ultima && <section className={painel}>
      <h2 className="text-lg font-semibold">Fechamento de {periodo(mes)} · versão {ultima.versao}</h2>
      <p>Registrado por {ultima.responsavel} em {new Date(ultima.criado_em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.</p>
      {ultima.motivo && <p>Motivo da retificação: {ultima.motivo}</p>}
      <Totais resumo={ultima.resumo} />
      {mudou && <p className="mt-3 font-medium text-warning">Os totais do ERP mudaram desde o fechamento. Confira a prévia abaixo.</p>}
    </section>}
    {(!ultima || mudou) && <section className={painel}>
      <h2 className="text-lg font-semibold">Prévia de {periodo(mes)}</h2>
      <p className="mt-2 text-muted-foreground">O faturamento segue a data de conclusão em UTC usada no dashboard, com a data do pedido como alternativa. Recebimentos e despesas usam as datas de pagamento. A meta vigente fica gravada no primeiro fechamento.</p>
      <p className="mt-2 text-muted-foreground">Os lançamentos continuam editáveis após o fechamento. Se os totais mudarem, registre uma retificação para manter as duas versões no histórico.</p>
      <Totais resumo={resumo} />
      {!resumo.linhas && <p className="mt-3">Nenhum extrato importado neste mês. Confira os valores com os extratos das contas.</p>}
      {resumo.pendentes > 0 && <p className="mt-3 text-warning">Resolva as pendências em Conciliar banco antes de fechar.</p>}
      {mes === hoje && <p className="mt-3">Mês em andamento. O fechamento ficará disponível no primeiro dia do próximo mês, no horário de São Paulo.</p>}
      {sessao.perfil !== 'admin' && <p className="mt-3">Um administrador pode confirmar o fechamento.</p>}
      {podeFechar && <ConfirmarFechamento key={mes + previa + (ultima?.versao ?? 0)} mes={mes} versao={ultima?.versao ?? 0} previa={previa} />}
    </section>}
    {versoes.slice(1).map(v => <details key={v.versao} className={painel}>
      <summary>Versão {v.versao} · {v.responsavel} · {new Date(v.criado_em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</summary>
      {v.motivo && <p className="mt-2">Motivo da retificação: {v.motivo}</p>}
      <Totais resumo={v.resumo} />
    </details>)}
    {meses.length > 0 && <nav aria-label="Histórico de fechamentos" className={painel}><h2 className="font-semibold">Meses fechados</h2>
      <div className="mt-2 flex flex-wrap gap-3">{meses.map(m => <Link key={m.mes} href={'/financeiro/fechamento?mes=' + m.mes} className="text-info underline">{periodo(m.mes)}</Link>)}</div>
    </nav>}
  </div>
}
