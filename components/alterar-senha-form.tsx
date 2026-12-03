"use client";

import { useEffect, useRef } from "react";
import { useFormState, useFormStatus } from "react-dom";
import { alterarSenha, type SenhaState } from "@/lib/actions/conta";

function Botao() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn-primary" disabled={pending}>
      {pending ? "Salvando…" : "Alterar senha"}
    </button>
  );
}

export function AlterarSenhaForm() {
  const [state, action] = useFormState<SenhaState, FormData>(alterarSenha, undefined);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) form.current?.reset();
  }, [state]);

  const campo = (name: string, label: string, auto: string) => (
    <label className="block space-y-1">
      <span className="text-sm text-text-secondary">{label}</span>
      <input
        type="password"
        name={name}
        required
        autoComplete={auto}
        minLength={name === "atual" ? 1 : 8}
        className="input w-full"
      />
    </label>
  );

  return (
    <form ref={form} action={action} className="max-w-sm space-y-4">
      {campo("atual", "Senha atual", "current-password")}
      {campo("nova", "Nova senha (mínimo 8 caracteres)", "new-password")}
      {campo("confirmar", "Confirme a nova senha", "new-password")}
      {state?.error && <p className="text-sm text-status-error">{state.error}</p>}
      {state?.ok && <p className="text-sm text-status-success">{state.ok}</p>}
      <Botao />
    </form>
  );
}
