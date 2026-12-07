"use client";

import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

// Menu do celular (referência: NoBreakAds): barra no topo com o logo e o
// botão ☰, que abre uma gaveta lateral com o menu completo (grupos com
// submenus) e o rodapé. Fecha ao navegar, ao tocar fora ou no Esc.
export function MenuMobile({
  logo,
  rodape,
  children,
}: {
  logo: React.ReactNode;
  rodape: React.ReactNode;
  children: React.ReactNode;
}) {
  const [aberto, setAberto] = useState(false);
  const pathname = usePathname();
  const busca = useSearchParams().toString();

  // Navegou (inclusive troca de aba via ?aba=): fecha a gaveta.
  useEffect(() => setAberto(false), [pathname, busca]);

  // Gaveta aberta: trava a rolagem da página e fecha no Esc.
  useEffect(() => {
    if (!aberto) return;
    const antes = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setAberto(false);
    window.addEventListener("keydown", esc);
    return () => {
      document.body.style.overflow = antes;
      window.removeEventListener("keydown", esc);
    };
  }, [aberto]);

  return (
    <div className="md:hidden">
      <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-border-default bg-surface-card px-4 py-3">
        <button
          type="button"
          onClick={() => setAberto(true)}
          aria-label="Abrir menu"
          aria-expanded={aberto}
          className="-ml-1 rounded-button p-1.5 text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary"
        >
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
        </button>
        {logo}
      </header>

      {/* Fundo escurecido: toque fecha */}
      <div
        onClick={() => setAberto(false)}
        aria-hidden
        className={`fixed inset-0 z-40 bg-black/50 transition-opacity duration-200 ${
          aberto ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        className={`app-sidebar menu-mobile fixed inset-y-0 left-0 z-50 flex w-[82%] max-w-xs flex-col bg-surface-card shadow-float transition-transform duration-200 ${
          aberto ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
          {logo}
          <button
            type="button"
            onClick={() => setAberto(false)}
            aria-label="Fechar menu"
            className="rounded-button p-1.5 text-text-muted transition-colors hover:bg-surface-hover hover:text-text-primary"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-3 py-3">{children}</div>
        <div className="flex flex-wrap items-center gap-4 border-t border-border-default px-5 py-4">
          {rodape}
        </div>
      </aside>
    </div>
  );
}
