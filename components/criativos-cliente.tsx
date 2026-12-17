import { prisma } from "@/lib/prisma";
import { FORMATOS_CRIATIVO, ROTULO_FORMATO } from "@/lib/criativos";
import { pedirCriativoAction } from "@/lib/actions/criativos";
import { CardCriativo } from "@/components/criativos-ui";

const MSG: Record<string, string> = {
  pedido: "Pedido registrado. O agente Criativos pega na próxima rodada.",
  APROVADO: "Aprovado. O agente sobe pausado na próxima rodada (se você marcou).",
  AJUSTE: "Ajuste pedido. O agente refaz levando a sua nota em conta.",
  REPROVADO: "Reprovado. A nota fica para o agente aprender.",
};

export async function CriativosCliente({ clientId, ok, erro }: { clientId: string; ok?: string; erro?: string }) {
  const pedidos = await prisma.pedidoCriativo.findMany({
    where: { clientId, status: { not: "CANCELADO" } },
    orderBy: { criadoEm: "desc" },
    take: 10,
  });
  const voltar = `/clientes/${clientId}#criativos`;
  return (
    <section id="criativos" className="card space-y-4 p-6">
      <div>
        <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">Criativos</h2>
        <p className="mt-1 text-xs text-text-muted">
          Imagens pelo Kairogen e vídeos pelo HyperFrames. Para vídeo, coloque os takes numa subpasta “Takes” dentro da pasta do
          cliente no Drive.
        </p>
      </div>
      {ok && MSG[ok] && <p className="text-sm text-status-success">{MSG[ok]}</p>}
      {erro && <p className="text-sm text-status-error">{erro}</p>}
      <form action={pedirCriativoAction.bind(null, clientId)} className="space-y-2">
        <div className="flex flex-wrap gap-2">
          <label htmlFor="cri-formato" className="sr-only">
            Formato
          </label>
          <select id="cri-formato" name="formato" defaultValue="IMAGEM" className="input min-w-0 flex-1 sm:max-w-[10rem]">
            {FORMATOS_CRIATIVO.map((f) => (
              <option key={f} value={f}>
                {ROTULO_FORMATO[f]}
              </option>
            ))}
          </select>
          <label htmlFor="cri-qtd" className="sr-only">
            Variações
          </label>
          <select id="cri-qtd" name="quantidade" defaultValue="3" className="input w-36">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={n}>
                {n} variação(ões)
              </option>
            ))}
          </select>
          <button type="submit" className="btn-primary">
            Pedir criativo
          </button>
        </div>
        <input name="objetivo" maxLength={500} className="input w-full" placeholder="Objetivo / oferta (opcional): ex. agendar avaliação gratuita" aria-label="Objetivo" />
        <textarea name="observacoes" rows={2} maxLength={2000} className="input w-full" placeholder="Observações (opcional): ângulo, público, o que evitar, ideias…" aria-label="Observações" />
        <div className="grid gap-2 sm:grid-cols-2">
          <input name="referencias" className="input w-full" placeholder="Links de referência (separe por espaço)" aria-label="Referências" />
          <input name="conjuntoAlvo" maxLength={200} className="input w-full" placeholder="Conjunto onde subir (opcional)" aria-label="Conjunto onde subir" />
        </div>
      </form>
      {pedidos.length > 0 && (
        <div className="space-y-3 border-t border-border pt-4">
          {pedidos.map((p) => (
            <CardCriativo key={p.id} p={p} voltar={voltar} />
          ))}
        </div>
      )}
    </section>
  );
}
