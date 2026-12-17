"use client";

import { useFormStatus } from "react-dom";

function Botao() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="text-text-muted hover:text-status-error hover:underline">
      {pending ? "Removendo…" : "Remover"}
    </button>
  );
}

// "Remover" de um documento pronto, com confirmação.
export function RemoverDocumento({ action, titulo }: { action: () => Promise<void>; titulo: string }) {
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!window.confirm(`Remover "${titulo}" da lista? Os arquivos no Drive não são apagados por aqui.`)) e.preventDefault();
      }}
    >
      <Botao />
    </form>
  );
}
