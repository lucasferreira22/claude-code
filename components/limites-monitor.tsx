import { CAMPOS_MANUAIS, limitesEfetivos, type Calibracao, type LimitesManuais, type RegrasPadrao } from "@/lib/monitor";
import { recalibrarAction, salvarLimitesAction } from "@/lib/actions/monitor";
import { formatDate } from "@/lib/labels";

const ORIGEM: Record<string, string> = {
  padrão: "badge",
  calibrado: "badge-success",
  manual: "badge-warning",
  "meta do cliente": "badge-success",
};

// Cartão da ficha do cliente: limites que o monitor usa e de onde vêm.
export function LimitesMonitor({
  clientId,
  regras,
  calibracao,
  calibradoEm,
  manuais,
  cpaAlvo,
  mensagem,
}: {
  clientId: string;
  regras: RegrasPadrao;
  calibracao: Calibracao | null;
  calibradoEm: Date | null;
  manuais: LimitesManuais | null;
  cpaAlvo: number | null;
  mensagem?: string | null;
}) {
  const plataformas = (["META", "GOOGLE"] as const).filter((p) => calibracao?.[p]);
  const mostrar = plataformas.length ? plataformas : (["META"] as const);
  const nb = (v: number | null) => (v == null ? "—" : v.toLocaleString("pt-BR", { maximumFractionDigits: 1 }));
  const brl = (v: number | null) => (v == null ? "—" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
  return (
    <section id="limites" className="card space-y-4 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">Limites do monitor</h2>
          <p className="text-xs text-text-muted">
            {calibradoEm
              ? `Calibrado em ${formatDate(calibradoEm)} com ${calibracao?.semanas ?? 8} semanas de histórico. Recalibra sozinho a cada 30 dias.`
              : "Ainda não calibrado: usando os limites padrão da skill. A calibração roda sozinha na rotina diária."}
          </p>
        </div>
        <form action={recalibrarAction.bind(null, clientId)}>
          <button className="btn-secondary" type="submit">
            Recalibrar agora
          </button>
        </form>
      </div>
      {mensagem && <p className="text-sm text-text-secondary">{mensagem}</p>}

      {mostrar.map((p) => {
        const cal = calibracao?.[p];
        const lim = limitesEfetivos(regras, cal, manuais, cpaAlvo);
        const linhas: [string, string, string][] = [
          ["CPA de referência", brl(lim.cpaAlvo.valor), lim.cpaAlvo.origem],
          ["CPA: atenção / crítico acima", `+${nb(lim.cpaLimiarPct.valor)}% / +${nb(lim.cpaCriticoPct.valor)}%`, lim.cpaLimiarPct.origem],
          ...(p === "META" ? [["Frequência: atenção / crítico", `${nb(lim.freqAtencao.valor)} / ${nb(lim.freqCritico.valor)}`, lim.freqAtencao.origem] as [string, string, string]] : []),
          ["Queda de CTR: atenção / crítico", `−${nb(lim.ctrQuedaPct.valor)}% / −${nb(lim.ctrCriticoPct.valor)}%`, lim.ctrQuedaPct.origem],
        ];
        return (
          <div key={p}>
            <p className="mb-1 text-sm font-medium">{p === "META" ? "Meta Ads" : "Google Ads"}</p>
            {cal?.insuficiente && <p className="mb-1 text-xs text-status-warning">Histórico insuficiente para calibrar ({cal.insuficiente}).</p>}
            <table className="w-full text-sm">
              <tbody className="divide-y divide-border-subtle">
                {linhas.map(([rot, val, orig]) => (
                  <tr key={rot}>
                    <td className="py-1.5 pr-3 text-text-secondary">{rot}</td>
                    <td className="py-1.5 pr-3 tabular-nums">{val}</td>
                    <td className="py-1.5 text-right">
                      <span className={ORIGEM[orig] ?? "badge"}>{orig}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {cal && !cal.insuficiente && (
              <p className="mt-1 text-xs text-text-muted">
                Histórico: {brl(cal.gastoDiaMedio)}/dia{cal.conversoesDia != null ? ` · ${cal.conversoesDia.toLocaleString("pt-BR")} resultado(s)/dia` : ""} · {cal.semanasComGasto} semana(s) com gasto.
              </p>
            )}
          </div>
        );
      })}

      <details>
        <summary className="cursor-pointer text-sm text-text-secondary">Ajustar à mão (vale por cima da calibração)</summary>
        <form action={salvarLimitesAction.bind(null, clientId)} className="mt-3 grid gap-3 sm:grid-cols-3">
          {(Object.entries(CAMPOS_MANUAIS) as [keyof typeof CAMPOS_MANUAIS, string][]).map(([k, rot]) => (
            <label key={k} className="text-xs text-text-secondary">
              {rot}
              <input
                name={k}
                inputMode="decimal"
                defaultValue={manuais?.[k] == null ? "" : String(manuais[k]).replace(".", ",")}
                placeholder="automático"
                className="input mt-1 w-full"
              />
            </label>
          ))}
          <div className="sm:col-span-3">
            <button className="btn-secondary" type="submit">
              Salvar ajustes
            </button>
            <span className="ml-3 text-xs text-text-muted">Deixe vazio para voltar ao automático.</span>
          </div>
        </form>
      </details>
    </section>
  );
}
