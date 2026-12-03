"use client";

import { useState } from "react";
import { useFormState, useFormStatus } from "react-dom";
import { gerarChaveAction, type ChaveState } from "@/lib/actions/gestor-ia";

function Botao({ jaTem }: { jaTem: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn-secondary" disabled={pending}>
      {pending ? "Gerando…" : jaTem ? "Gerar nova chave" : "Gerar chave"}
    </button>
  );
}

// Gera a chave usada pela tarefa agendada para enviar as análises ao CRM.
export function GestorChave({ geradaEm }: { geradaEm: string | null }) {
  const [state, action] = useFormState<ChaveState, FormData>(
    async () => gerarChaveAction(),
    undefined
  );
  const [copiado, setCopiado] = useState(false);

  return (
    <div className="space-y-3">
      <form
        action={action}
        onSubmit={(e) => {
          if (
            geradaEm &&
            !confirm(
              "Gerar uma nova chave invalida a atual: o gestor IA só volta a enviar depois que a nova for cadastrada. Continuar?"
            )
          )
            e.preventDefault();
        }}
        className="flex flex-wrap items-center gap-3"
      >
        <Botao jaTem={Boolean(geradaEm)} />
        <span className="text-sm text-text-secondary">
          {geradaEm
            ? `Chave ativa desde ${new Date(geradaEm).toLocaleDateString("pt-BR")}.`
            : "Nenhuma chave gerada ainda."}
        </span>
      </form>

      {state?.token && (
        <div className="space-y-2 rounded-button border border-status-warning p-3">
          <p className="text-sm text-text-primary">
            Copie a chave agora — ela não aparece de novo. Cole só no formulário
            seguro do Claude (não mande no chat).
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="break-all rounded bg-surface-elevated px-2 py-1 text-sm">
              {state.token}
            </code>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                navigator.clipboard.writeText(state.token!).then(() => setCopiado(true));
              }}
            >
              {copiado ? "Copiado" : "Copiar"}
            </button>
          </div>
        </div>
      )}
      {state?.error && <p className="text-sm text-status-error">{state.error}</p>}
    </div>
  );
}
