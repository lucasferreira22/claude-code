"use client";

import { useState } from "react";

// Texto em destaque com botão "Copiar".
export function CopiarTexto({ texto }: { texto: string }) {
  const [copiado, setCopiado] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <code className="break-all rounded bg-surface-elevated px-2 py-1 text-sm text-text-primary">
        {texto}
      </code>
      <button
        type="button"
        className="btn-secondary"
        onClick={() => {
          navigator.clipboard?.writeText(texto).then(
            () => {
              setCopiado(true);
              setTimeout(() => setCopiado(false), 2000);
            },
            () => {}
          );
        }}
      >
        {copiado ? "Copiado ✓" : "Copiar"}
      </button>
    </div>
  );
}
