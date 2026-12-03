"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  cancelarPreviaAction,
  confirmarAcaoAction,
  prepararAcaoAction,
  type PreviaState,
} from "@/lib/actions/gestor-ia";

// Botão "Aplicar" de uma sugestão: 1) busca a prévia na plataforma (nada é
// alterado); 2) mostra o antes/depois; 3) só aplica com o clique em Confirmar.
export function AplicarAcao({ id, descricao }: { id: string; descricao: string }) {
  const router = useRouter();
  const [previa, setPrevia] = useState<Extract<PreviaState, { ok: true }> | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [restante, setRestante] = useState(0);
  const [pendente, iniciar] = useTransition();

  // Contagem regressiva da validade da prévia.
  useEffect(() => {
    if (!previa) return;
    const tick = () =>
      setRestante(Math.max(0, Math.round((Date.parse(previa.expiraEm) - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [previa]);

  const gerar = () =>
    iniciar(async () => {
      setErro(null);
      setOk(null);
      const r = await prepararAcaoAction(id);
      if (r.ok) setPrevia(r);
      else {
        setPrevia(null);
        setErro(r.erro);
      }
    });

  const confirmar = () =>
    iniciar(async () => {
      setErro(null);
      const r = await confirmarAcaoAction(id);
      setPrevia(null);
      // Sem atualizar a lista na hora: o card some das pendentes e o usuário
      // perderia o resultado. Ele atualiza quando quiser.
      if (r.ok) setOk(r.mensagem);
      else setErro(r.mensagem);
    });

  const cancelar = () =>
    iniciar(async () => {
      setPrevia(null);
      await cancelarPreviaAction(id);
    });

  if (ok)
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-status-success">✓ {ok} Registrado no histórico do cliente.</p>
        <button type="button" className="btn-secondary" onClick={() => router.refresh()}>
          Atualizar lista
        </button>
      </div>
    );

  if (!previa)
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-primary" onClick={gerar} disabled={pendente}>
            {pendente ? "Consultando a plataforma…" : "Aplicar"}
          </button>
          <span className="text-xs text-text-muted">{descricao}</span>
        </div>
        {erro && <p className="text-sm text-status-error">{erro}</p>}
      </div>
    );

  const expirada = restante === 0;
  return (
    <div className="space-y-3 rounded-button border border-border-default bg-surface-elevated p-3">
      <p className="text-sm font-semibold text-text-primary">{previa.previa.titulo}</p>
      <ul className="space-y-1 text-sm text-text-secondary">
        {previa.previa.linhas.map((l, i) => (
          <li key={i}>• {l}</li>
        ))}
      </ul>
      {previa.previa.aviso && (
        <p className="text-sm text-status-warning">⚠️ {previa.previa.aviso}</p>
      )}
      <p className="text-xs text-text-muted">
        {expirada
          ? "A prévia expirou. Gere de novo."
          : `Nada foi alterado ainda. A prévia vale mais ${Math.floor(restante / 60)}:${String(restante % 60).padStart(2, "0")}.`}
      </p>
      <div className="flex flex-wrap gap-2">
        {expirada ? (
          <button type="button" className="btn-primary" onClick={gerar} disabled={pendente}>
            {pendente ? "Consultando…" : "Gerar prévia de novo"}
          </button>
        ) : (
          <button type="button" className="btn-primary" onClick={confirmar} disabled={pendente}>
            {pendente ? "Aplicando…" : "Confirmar e aplicar"}
          </button>
        )}
        <button type="button" className="btn-secondary" onClick={cancelar} disabled={pendente}>
          Cancelar
        </button>
      </div>
      {erro && <p className="text-sm text-status-error">{erro}</p>}
    </div>
  );
}
