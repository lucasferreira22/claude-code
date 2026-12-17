"use client";

import { useEffect, useMemo, useState } from "react";
import type { Formulario } from "@/lib/documentos";
import { responderBriefingAction } from "@/lib/actions/documentos";

type Props = { token: string; cliente: string; modelo: Formulario; cor: string };

// Texto legível sobre a cor da marca (cor clara pede texto escuro).
function textoSobre(hex: string) {
  const h = hex.replace("#", "");
  const c = h.length === 3 ? h.split("").map((x) => x + x).join("") : h;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
  return 0.299 * r + 0.587 * g + 0.114 * b > 0.6 ? "#111827" : "#ffffff";
}

// Formulário em etapas (uma seção por vez), com rascunho salvo no aparelho.
export function FormBriefing({ token, cliente, modelo, cor }: Props) {
  const chave = `briefing:${token}`;
  const etapas = useMemo(
    () => [...modelo.secoes.map((s) => s.titulo), ...(modelo.acessos ? [modelo.acessos.titulo] : [])],
    [modelo]
  );
  const [passo, setPasso] = useState(0);
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [acessos, setAcessos] = useState<Record<string, boolean>>({});
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [enviado, setEnviado] = useState(false);

  useEffect(() => {
    try {
      const r = JSON.parse(localStorage.getItem(chave) ?? "null");
      if (r?.campos) setCampos(r.campos);
      if (r?.acessos) setAcessos(r.acessos);
    } catch {
      // sem rascunho
    }
  }, [chave]);
  useEffect(() => {
    try {
      localStorage.setItem(chave, JSON.stringify({ campos, acessos }));
    } catch {
      // armazenamento indisponível: segue sem rascunho
    }
  }, [chave, campos, acessos]);

  const ultimo = passo === etapas.length - 1;
  const secao = modelo.secoes[passo];
  const ir = (n: number) => {
    setPasso(n);
    setErro(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  async function enviar() {
    setEnviando(true);
    setErro(null);
    const r = await responderBriefingAction(token, { campos, acessos });
    setEnviando(false);
    if (r.ok) {
      setEnviado(true);
      try {
        localStorage.removeItem(chave);
      } catch {
        // ok
      }
    } else setErro(r.erro);
  }

  if (enviado)
    return (
      <div className="card p-6 text-center">
        <h1 className="text-xl font-bold">Obrigado!</h1>
        <p className="mt-2 text-sm text-text-secondary">Recebemos as respostas. Em breve entramos em contato com os próximos passos.</p>
      </div>
    );

  return (
    <div className="space-y-4">
      <div className="text-center">
        <h1 className="text-xl font-bold">{modelo.titulo}</h1>
        <p className="text-sm text-text-secondary">{cliente}</p>
        {passo === 0 && modelo.introducao && <p className="mt-3 text-sm text-text-secondary">{modelo.introducao}</p>}
      </div>

      <div aria-label={`Etapa ${passo + 1} de ${etapas.length}`}>
        <div className="mb-1 flex justify-between text-xs text-text-muted">
          <span>
            Etapa {passo + 1} de {etapas.length}
          </span>
          <span>
            {(() => {
              const n = Object.values(campos).filter((v) => v.trim()).length;
              return `${n} ${n === 1 ? "resposta" : "respostas"}`;
            })()}
          </span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded bg-surface-elevated">
          <div className="h-full rounded transition-all" style={{ width: `${((passo + 1) / etapas.length) * 100}%`, backgroundColor: cor }} />
        </div>
      </div>

      <section className="card space-y-4 p-5">
        <h2 className="text-base font-semibold">{etapas[passo]}</h2>
        {secao ? (
          secao.campos.map((c) => {
            const comum = {
              id: c.id,
              value: campos[c.id] ?? "",
              onChange: (e: { target: { value: string } }) => setCampos((v) => ({ ...v, [c.id]: e.target.value })),
              placeholder: c.exemplo ? `Ex.: ${c.exemplo}` : "",
              className: "input w-full",
              maxLength: 4000,
            };
            return (
              <div key={c.id}>
                <label htmlFor={c.id} className="label">
                  {c.rotulo}
                  {c.essencial && <span className="text-status-error"> *</span>}
                </label>
                {c.tipo === "longo" ? (
                  <textarea rows={3} {...comum} />
                ) : (
                  <input
                    type="text"
                    inputMode={c.tipo === "moeda" || c.tipo === "percentual" || c.tipo === "numero" ? "decimal" : undefined}
                    {...comum}
                  />
                )}
                {c.dica && <p className="mt-1 text-xs text-text-muted">{c.dica}</p>}
              </div>
            );
          })
        ) : modelo.acessos ? (
          <div className="space-y-3">
            <p className="text-sm text-text-secondary">
              Marque o que já foi feito. Não envie senhas: os acessos são sempre por convite.
            </p>
            {modelo.acessos.itens.map((a) => (
              <label key={a.id} className="flex items-start gap-3 rounded border border-border p-3 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={!!acessos[a.id]}
                  onChange={(e) => setAcessos((v) => ({ ...v, [a.id]: e.target.checked }))}
                />
                <span>
                  <span className="font-medium text-text-primary">{a.plataforma}</span>
                  <span className="block text-text-secondary">{a.oque}</span>
                  {a.nivel && a.nivel !== "-" && <span className="block text-xs text-text-muted">Nível: {a.nivel}</span>}
                </span>
              </label>
            ))}
          </div>
        ) : null}
      </section>

      {erro && <p className="text-sm text-status-error">{erro}</p>}

      <div className="flex items-center justify-between gap-3">
        <button type="button" className="btn-secondary" disabled={passo === 0} onClick={() => ir(passo - 1)}>
          Voltar
        </button>
        {ultimo ? (
          <button type="button" className="btn-primary" disabled={enviando} onClick={enviar} style={{ backgroundColor: cor, color: textoSobre(cor) }}>
            {enviando ? "Enviando…" : "Enviar respostas"}
          </button>
        ) : (
          <button type="button" className="btn-primary" onClick={() => ir(passo + 1)} style={{ backgroundColor: cor, color: textoSobre(cor) }}>
            Próximo
          </button>
        )}
      </div>
      <p className="text-center text-xs text-text-muted">
        * essencial. O que não souber, pode deixar em branco. O rascunho fica salvo neste aparelho até você enviar.
      </p>
    </div>
  );
}
