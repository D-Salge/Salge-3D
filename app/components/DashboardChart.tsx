"use client";

import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, CalendarDays, ChartColumn, ChartSpline,
  ChevronDown, Clock3, Plus, ShoppingBag, TrendingUp, Wallet } from "lucide-react";
import type { DashboardVisual, DiaComercial } from "@/app/actions/dashboard";

const moeda = (n: number) => n.toLocaleString("pt-BR", { style:"currency", currency:"BRL" });
const data = (s: string) => new Date(s + "T12:00:00Z").toLocaleDateString("pt-BR", {
  day:"2-digit", month:"short", timeZone:"UTC"
}).replace(" de ", " ").replace(".","");
const indicadores = [
  ["faturamento","Faturamento",Wallet,"/financeiro","Vendas finalizadas"],
  ["lucro","Lucro estimado",TrendingUp,"/relatorios","Vendas finalizadas menos os custos gerenciais"],
  ["pedidos","Pedidos",ShoppingBag,"/pedidos","Pedidos aprovados criados no período"],
  ["saldo","A receber",Clock3,"/financeiro","Saldo em aberto dos pedidos aprovados criados no período"],
] as const;
type Indicador = typeof indicadores[number][0];
const soma = (dias: DiaComercial[], campo: Indicador) => dias.reduce((n,d) => n + d[campo],0);

function Curva({ values, min, max, cor, mini = false }: {
  values:number[]; min:number; max:number; cor:string; mini?:boolean
}) {
  const id = useId().replace(/[^a-z0-9_]/gi,"");
  const passo = 400 / (values.length-1);
  const y = (v:number) => 150 - (v-min)*150/(max-min || 1);
  const caminho = values.map((v,i) => {
    const x = passo*i;
    return !i ? `M0 ${y(v)}` : `C${x-passo*.6} ${y(values[i-1])} ${x-passo*.4} ${y(v)} ${x} ${y(v)}`;
  }).join(" ");
  return <>
    <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
      <stop stopColor={cor} stopOpacity=".24"/><stop offset="1" stopColor={cor} stopOpacity=".01"/>
    </linearGradient></defs>
    <path d={`${caminho} L400 ${y(0)} H0 Z`} fill={`url(#${id})`}/>
    <path d={caminho} stroke={cor} strokeWidth={mini ? 1.6 : 2.4} fill="none" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
  </>;
}

function Grafico({ dias, recebidos }: { dias: DiaComercial[]; recebidos: number[] }) {
  const [barras, setBarras] = useState(false);
  const [caixa, setCaixa] = useState(false);
  const [indice, setIndice] = useState<number | null>(null);
  const series = caixa ? [{nome:"Recebimentos", valores:recebidos, cor:"var(--sg-orange)"}] : [
    {nome:"Faturamento", valores:dias.map(d=>d.faturamento), cor:"var(--sg-orange)"},
    {nome:"Lucro estimado", valores:dias.map(d=>d.lucro), cor:"var(--sg-teal)"},
  ];
  const valores = series.flatMap(s=>s.valores);
  const menor = Math.min(0,...valores), maior = Math.max(0,...valores);
  const passoBruto = (maior-menor || 4)/4;
  const escala = 10 ** Math.floor(Math.log10(passoBruto));
  const passo = Math.ceil(passoBruto / escala)*escala;
  const min = Math.floor(menor/passo)*passo;
  const max = Math.max(min+4*passo, Math.ceil(maior/passo)*passo);
  const y = (v:number) => 100 - 100*(v-min)/(max-min);
  const x = (i:number) => 100*(barras ? (i+.5)/dias.length : i/(dias.length-1));
  const ticks = Array.from({length:Math.round((max-min)/passo)+1}, (_,i) => min + i*passo);
  const pos = indice != null && dias[indice] ? indice : null;
  const descrever = (i:number) => [data(dias[i].dia),...series.map(s=>s.nome+" "+moeda(s.valores[i]))].join(" · ");
  return <section className="sg-panel sg-chart" aria-label="Desempenho financeiro">
    <div className="sg-between">
      <h2>Desempenho financeiro</h2>
      <div className="sg-segment">
        <button aria-label="Gráfico de linhas" aria-pressed={!barras} onClick={()=>setBarras(false)}><ChartSpline size={16}/></button>
        <button aria-label="Gráfico de barras" aria-pressed={barras} onClick={()=>setBarras(true)}><ChartColumn size={16}/></button>
      </div>
    </div>
    <div className="sg-key">
      {series.map(s=><span key={s.nome}><i style={{background:s.cor}}/>{s.nome}</span>)}
      <button onClick={()=>{setCaixa(!caixa);setIndice(null)}}>{caixa ? "Ver resultado" : "Ver recebimentos"}</button>
    </div>
    <div className="sg-plot" onMouseLeave={()=>setIndice(null)}>
      {ticks.map(v=><div className="sg-gridline" key={v} style={{top:y(v)+"%"}}>
        <span>{v===max?"R$ ":""}{v.toLocaleString("pt-BR",{notation:"compact",maximumFractionDigits:2})}</span>
      </div>)}
      <svg viewBox="0 0 400 150" preserveAspectRatio="none" aria-hidden="true">
        {series.map((s,j)=>barras ? s.valores.map((v,i)=>{
          const step = 400/dias.length, width=step*.68/series.length;
          return <rect key={s.nome+i} x={step*(i+.16)+j*width} width={width*.9} y={1.5*Math.min(y(0),y(v))}
            height={1.5*Math.abs(y(v)-y(0))} rx="2" fill={s.cor}/>;
        }) : <Curva key={s.nome} values={s.valores} min={min} max={max} cor={s.cor}/>)}
      </svg>
      {Array.from({length:5},(_,j)=>{
        const i = Math.round((dias.length-1)*j/4);
        return <span className={j%2?"sg-tick sg-even":"sg-tick"} key={j} style={{left:x(i)+"%"}}>{data(dias[i].dia)}</span>;
      })}
      <div className="sg-inspect">{dias.map((d,i)=>
        <button key={d.dia} aria-label={descrever(i)} style={{flex:!barras && (!i||i===dias.length-1)?.5:1}}
          onFocus={()=>setIndice(i)} onBlur={()=>setIndice(null)} onMouseEnter={()=>setIndice(i)}
          onClick={()=>setIndice(i)} onKeyDown={e=>{if(e.key==="Escape")setIndice(null)}}/>
      )}</div>
      {pos !== null && <>
        <div className="sg-guide" style={{left:x(pos)+"%"}}/>
        <div className="sg-tip" style={{left:`clamp(-40px, calc(${x(pos)}% - ${x(pos)>50?205:-8}px), 100% - 180px)`}}>
          <b>{data(dias[pos].dia)}</b>
          {series.map(s=><div className="sg-between" key={s.nome}>{s.nome} <b>{moeda(s.valores[pos])}</b></div>)}
        </div>
      </>}
    </div>
  </section>;
}

export function DashboardChart({ visual, children }: { visual: DashboardVisual; children:ReactNode }) {
  const [periodo, setPeriodo] = useState(14);
  const dias = visual.comercial.slice(-periodo);
  const antes = visual.comercial.slice(-2*periodo,-periodo);
  return <>
    <div className="sg-between sg-head">
      <h1>Visão geral</h1>
      <div className="sg-actions">
        <label className="sg-date">
          <CalendarDays size={15}/>Últimos {periodo} dias<ChevronDown size={14}/>
          <select aria-label="Período do painel" value={periodo} onChange={e=>setPeriodo(Number(e.target.value))}>
            {[7,14,30].map(n=><option value={n} key={n}>Últimos {n} dias</option>)}
          </select>
        </label>
        <Link href="/orcamentos" className="sg-cta"><Plus size={16}/>Novo orçamento</Link>
      </div>
    </div>
    <div className="sg-metrics">
      {indicadores.map(([campo,label,Icon,href,hint])=>{
        const valor = soma(dias,campo), anterior = soma(antes,campo);
        const dif = anterior ? (valor-anterior)*100/Math.abs(anterior) : null;
        const alta = dif !== null && dif>0;
        const valores = dias.map(d=>d[campo]);
        const formatado = campo==="pedidos" ? String(valor) : moeda(valor);
        return <Link className="sg-panel sg-stat" key={campo} href={href} title={hint+" · comparação com os "+periodo+" dias anteriores"}>
          <div><span><Icon size={16}/></span>{label}</div>
          <strong className={formatado.length>13?"sg-long":""}>{formatado}</strong>
          <div className="sg-between">
            {dif === null || Math.abs(dif)<.05 ? <small>{dif===null?"Sem base":"Estável"}</small> :
              <b className={(campo==="saldo"?!alta:alta)?"sg-good":"sg-bad"}>
                {alta?<ArrowUpRight size={14} aria-label="Alta"/>:<ArrowDownRight size={14} aria-label="Queda"/>}
                {Math.abs(dif).toLocaleString("pt-BR",{maximumFractionDigits:1})}%
              </b>}
            <svg viewBox="0 0 400 150" preserveAspectRatio="none" aria-hidden="true">
              <Curva mini values={valores} min={Math.min(0,...valores)} max={Math.max(1,...valores)} cor="currentColor"/>
            </svg>
          </div>
        </Link>;
      })}
    </div>
    <div className="sg-middle">
      <Grafico dias={dias} recebidos={visual.dias.slice(-periodo).map(d=>d.valor)}/>
      {children}
    </div>
  </>;
}
