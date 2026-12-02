"use client";

import { useFormState, useFormStatus } from "react-dom";
import { testarNobreakAds, type TesteState } from "@/lib/actions/integracoes";

function Botao() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn-secondary" disabled={pending}>
      {pending ? "Testando…" : "Testar conexão"}
    </button>
  );
}

export function NobreakAdsTeste() {
  const [state, action] = useFormState<TesteState>(testarNobreakAds, undefined);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <Botao />
      {state?.ok && <span className="text-sm text-status-success">{state.ok}</span>}
      {state?.error && <span className="text-sm text-status-error">{state.error}</span>}
    </form>
  );
}
