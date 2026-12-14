import Link from "next/link";
import { Plus } from "lucide-react";
import { getPedidosRecentes } from "@/app/actions/pedidos";
import { DashboardOrders } from "@/app/components/DashboardOrders";

export const metadata = {title: "Pedidos"};

export default async function Pedidos({ searchParams }: {searchParams: Promise<{pagina?:string}>}) {
  const n = Number((await searchParams).pagina);
  const pagina = Number.isSafeInteger(n) && n > 0 && n < 10000000 ? n : 1;
  const pedidos = await getPedidosRecentes(31, (pagina-1)*30);
  return <div className="sg-overview">
    <div className="sg-between sg-head">
      <h1>Pedidos</h1>
      <Link className="sg-cta" href="/orcamentos"><Plus size={16}/>Novo orçamento</Link>
    </div>
    <DashboardOrders key={pagina} pedidos={pedidos.slice(0,30)} completo/>
    <nav className="sg-pagination" aria-label="Páginas de pedidos">
      {pagina>1 && <Link href={`/pedidos?pagina=${pagina-1}`}>Anterior</Link>}
      <span>Página {pagina}</span>
      {pedidos.length>30 && <Link href={`/pedidos?pagina=${pagina+1}`}>Próxima</Link>}
    </nav>
  </div>;
}
