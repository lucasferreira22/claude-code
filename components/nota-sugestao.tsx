"use client";

import { useEffect, useRef, useState } from "react";
import { useFormState, useFormStatus } from "react-dom";
import { adicionarNota, type NotaState } from "@/lib/actions/gestor-ia";

function Salvar() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn-primary" disabled={pending}>
      {pending ? "Salvando…" : "Salvar nota"}
    </button>
  );
}

// Formulário de nota numa sugestão do gestor IA. A nota ensina o gestor nas
// próximas análises (só para este cliente ou para todos).
export function NotaSugestao({ sugestaoId, clienteNome }: { sugestaoId: string; clienteNome: string }) {
  const [aberto, setAberto] = useState(false);
  const [state, action] = useFormState<NotaState, FormData>(
    adicionarNota.bind(null, sugestaoId),
    undefined
  );
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state?.ok) {
      form.current?.reset();
      setAberto(false);
    }
  }, [state]);

  if (!aberto)
    return (
      <button
        type="button"
        onClick={() => setAberto(true)}
        className="text-xs font-medium text-accent-primary hover:underline"
      >
        + Adicionar nota para o gestor IA
      </button>
    );

  return (
    <form ref={form} action={action} className="w-full basis-full space-y-2 rounded-button border border-border-default p-3">
      <label className="block text-xs text-text-muted" htmlFor={`nota-${sugestaoId}`}>
        Explique o motivo, corrija a análise ou diga como ela poderia ser melhor. O
        gestor IA lê suas notas antes das próximas análises.
      </label>
      <textarea
        id={`nota-${sugestaoId}`}
        name="texto"
        rows={3}
        maxLength={2000}
        required
        autoFocus
        className="input"
        placeholder="Ex.: esse anúncio é de lançamento, CPL alto nas 2 primeiras semanas é esperado."
      />
      <label className="flex items-center gap-2 text-xs text-text-secondary">
        <input type="checkbox" name="geral" />
        Vale para todos os clientes (sem marcar, vale só para {clienteNome})
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Salvar />
        <button type="button" className="btn-secondary" onClick={() => setAberto(false)}>
          Cancelar
        </button>
        {state?.erro && <span className="text-sm text-status-error">{state.erro}</span>}
      </div>
    </form>
  );
}
