"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

// Ações de uma linha de tabela. Tablet/computador: botões lado a lado, como
// sempre. Celular: um botão ⋮ que abre a lista de ações (referência:
// NoBreakAds) — sem precisar rolar a tabela para o lado.
// A lista é desenhada por cima da página (portal), para não ser cortada pela
// rolagem da tabela.
export function AcoesLinha({
  children,
  gap = "gap-2",
}: {
  children: React.ReactNode;
  gap?: string;
}) {
  const [aberto, setAberto] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  // Posição: abaixo do ⋮, alinhada à direita; se não couber, acima.
  function posicionar() {
    if (!botao.current || !menu.current) return;
    const r = botao.current.getBoundingClientRect();
    const h = menu.current.offsetHeight;
    const right = Math.max(8, window.innerWidth - r.right);
    const top =
      r.bottom + 4 + h > window.innerHeight - 8 ? Math.max(8, r.top - 4 - h) : r.bottom + 4;
    setPos({ top, right });
  }
  useLayoutEffect(() => {
    if (aberto) posicionar();
  }, [aberto]);

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: PointerEvent) => {
      const alvo = e.target as Node;
      if (menu.current?.contains(alvo) || botao.current?.contains(alvo)) return;
      // Janelas abertas a partir do menu (ex.: Parcial, Editar) ficam dentro
      // dele no DOM; qualquer outro toque fecha.
      setAberto(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setAberto(false);
    // Rolou a página ou a tabela: o menu acompanha o ⋮.
    const rolou = (e: Event) => {
      if (menu.current?.contains(e.target as Node)) return;
      posicionar();
    };
    document.addEventListener("pointerdown", fora);
    window.addEventListener("keydown", esc);
    window.addEventListener("scroll", rolou, true);
    return () => {
      document.removeEventListener("pointerdown", fora);
      window.removeEventListener("keydown", esc);
      window.removeEventListener("scroll", rolou, true);
    };
  }, [aberto]);

  // Ação escolhida (formulário enviado ou link aberto): fecha o menu. Se o
  // envio foi cancelado (ex.: "Excluir?" → Cancelar), o menu continua aberto.
  function aoEnviar(e: React.FormEvent) {
    setTimeout(() => {
      if (!e.defaultPrevented) setAberto(false);
    }, 0);
  }
  function aoClicar(e: React.MouseEvent) {
    if ((e.target as HTMLElement).closest(".menu-acoes > a")) setTimeout(() => setAberto(false), 0);
  }

  return (
    <>
      <div className={`hidden items-center justify-end md:flex ${gap}`}>{children}</div>

      <div className="flex justify-end md:hidden">
        <button
          ref={botao}
          type="button"
          onClick={() => {
            setPos(null);
            setAberto((v) => !v);
          }}
          aria-label="Ações"
          aria-haspopup="menu"
          aria-expanded={aberto}
          className="rounded-button p-2 text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary"
        >
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden>
            <circle cx="12" cy="5" r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="12" cy="19" r="1.8" />
          </svg>
        </button>
      </div>

      {aberto &&
        createPortal(
          <div
            ref={menu}
            role="menu"
            onSubmit={aoEnviar}
            onClick={aoClicar}
            style={pos ? { top: pos.top, right: pos.right } : { top: 0, right: 0, visibility: "hidden" }}
            className="menu-acoes fixed z-40 rounded-card border border-border-default bg-surface-card shadow-float md:hidden"
          >
            {children}
          </div>,
          document.body
        )}
    </>
  );
}
