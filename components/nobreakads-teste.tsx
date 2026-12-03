"use client";

import { useFormState, useFormStatus } from "react-dom";
import { testarNobreakAds, type TesteState } from "@/lib/actions/integracoes";

function Botoes() {
  const { pending } = useFormStatus();
  return (
    <>
      <button type="submit" name="renovar" value="0" className="btn-secondary" disabled={pending}>
        {pending ? "Testando…" : "Testar conexão"}
      </button>
      <button type="submit" name="renovar" value="1" className="btn-secondary" disabled={pending}>
        Renovar acesso e testar
      </button>
    </>
  );
}

function Kpi({ label, valor }: { label: string; valor: React.ReactNode }) {
  return (
    <div className="rounded-button border border-border-subtle p-3">
      <p className="text-xs uppercase tracking-wide text-text-muted">{label}</p>
      <p className="mt-1 text-xl font-bold">{valor ?? "—"}</p>
    </div>
  );
}

export function NobreakAdsTeste() {
  const [state, action] = useFormState<TesteState, FormData>(testarNobreakAds, undefined);
  const v = state?.visao;
  return (
    <div className="space-y-3">
      <form action={action} className="flex flex-wrap items-center gap-2">
        <Botoes />
      </form>
      {state?.ok && <p className="text-sm text-status-success">{state.ok}</p>}
      {state?.error && <p className="text-sm text-status-error">{state.error}</p>}
      {v?.ferramentas != null && (
        <p className="text-sm text-text-secondary">
          {v.ferramentas} ferramentas liberadas para este acesso.{" "}
          {v.escritaDisponivel && v.escritaDisponivel.length === 2 ? (
            <span className="text-status-success">
              Cadastro e ativação/desativação de clientes: liberados.
            </span>
          ) : (
            <span className="text-status-warning">
              Cadastro e ativação/desativação de clientes: não liberados (reconecte
              aprovando a escrita em clientes).
            </span>
          )}
        </p>
      )}
      {v && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Kpi label="Clientes ativos" valor={v.totalClients} />
          <Kpi label="Automações ativas" valor={v.activeAutomations} />
          <Kpi label="Execuções (7 dias)" valor={v.automationsExecuted?.last7Days} />
          <Kpi
            label="Taxa de sucesso"
            valor={v.successRate != null ? `${Math.round(v.successRate)}%` : null}
          />
        </div>
      )}
    </div>
  );
}
