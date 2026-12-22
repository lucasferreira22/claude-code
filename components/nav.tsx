"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

// Menu lateral em grupos com submenus (referência: menu do NoBreakAds).
// - Grupo abre/fecha pela seta; abre sozinho quando a página atual é dele e
//   lembra o que você deixou aberto (localStorage).
// - Menu recolhido (só ícones) e celular: o grupo vira um link direto para o
//   primeiro item.

type Icone = React.ReactNode;

const I = {
  painel: (
    <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h3A1.5 1.5 0 0 1 10 5.5v3A1.5 1.5 0 0 1 8.5 10h-3A1.5 1.5 0 0 1 4 8.5v-3ZM14 5.5A1.5 1.5 0 0 1 15.5 4h3A1.5 1.5 0 0 1 20 5.5v3A1.5 1.5 0 0 1 18.5 10h-3A1.5 1.5 0 0 1 14 8.5v-3ZM4 15.5A1.5 1.5 0 0 1 5.5 14h3A1.5 1.5 0 0 1 10 15.5v3A1.5 1.5 0 0 1 8.5 20h-3A1.5 1.5 0 0 1 4 18.5v-3ZM14 15.5A1.5 1.5 0 0 1 15.5 14h3a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5h-3a1.5 1.5 0 0 1-1.5-1.5v-3Z" />
  ),
  clientes: (
    <path d="M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3 19a6 6 0 0 1 12 0M16 11a3 3 0 1 0 0-6M21 19a5.5 5.5 0 0 0-3.5-5.1" />
  ),
  comercial: <path d="M5 4v16M5 5h5v9H5zM12 5h5v6h-5zM12 5v6" />,
  tarefas: (
    <path d="M9 5h6a1 1 0 0 1 1 1v0a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1v0a1 1 0 0 1 1-1ZM7 6H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-1M8.5 12.5l2 2 4-4" />
  ),
  financeiro: <path d="M3 7h18v10H3zM3 10h18M7 14h2M12 14h5" />,
  gestor: (
    <path d="M12 3v2M12 19v2M5 12H3M21 12h-2M7.8 7.8 6.4 6.4M17.6 17.6l-1.4-1.4M7.8 16.2l-1.4 1.4M17.6 6.4l-1.4 1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z" />
  ),
  campanhas: <path d="M3 20h18M6 16v-4M11 16V8M16 16v-6M20 16V5" />,
  whatsapp: (
    <path d="M4 20l1.3-3.9A8 8 0 1 1 8 18.8L4 20ZM9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.3-2-1-1 .8a3.5 3.5 0 0 1-2-2l.8-1-1-2L9 9.5Z" />
  ),
  producao: (
    <path d="M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15.5 9.5h.01" />
  ),
  conhecimento: (
    <path d="M4 19V5a2 2 0 0 1 2-2h13v14H6a2 2 0 0 0-2 2Zm0 0a2 2 0 0 0 2 2h13v-4M8 7h7M8 10h5" />
  ),
  admin: (
    <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
  ),
};

type Ativo = (pathname: string, aba: string | null) => boolean;

type Item = { href: string; label: string; ativo: Ativo };
type Simples = { tipo: "link"; href: string; label: string; icone: Icone; ativo: Ativo };
type Grupo = { tipo: "grupo"; id: string; label: string; icone: Icone; itens: Item[] };
type Secao = { titulo?: string; entradas: (Simples | Grupo)[] };

const comeca = (p: string) => (pathname: string) => pathname === p || pathname.startsWith(`${p}/`);
const exato = (p: string) => (pathname: string) => pathname === p;

function montarMenu(categorias: { id: string; nome: string }[]): Secao[] {
  return [
    {
      entradas: [
        { tipo: "link", href: "/painel", label: "Painel", icone: I.painel, ativo: comeca("/painel") },
        {
          tipo: "grupo",
          id: "clientes",
          label: "Clientes",
          icone: I.clientes,
          itens: [
            {
              href: "/clientes",
              label: "Todos os clientes",
              ativo: (p) => comeca("/clientes")(p) && p !== "/clientes/novo",
            },
            {
              href: "/clientes/novo",
              label: "Novo cliente",
              // Importar CSV fica como botão dentro de Novo cliente.
              ativo: (p) => p === "/clientes/novo" || comeca("/importar")(p),
            },
            { href: "/agencias", label: "Agências parceiras", ativo: comeca("/agencias") },
          ],
        },
        { tipo: "link", href: "/comercial", label: "Comercial", icone: I.comercial, ativo: comeca("/comercial") },
        { tipo: "link", href: "/tarefas", label: "Tarefas", icone: I.tarefas, ativo: comeca("/tarefas") },
      ],
    },
    {
      titulo: "Gestor IA",
      entradas: [
        { tipo: "link", href: "/gestor-ia/agentes", label: "Agentes", icone: I.gestor, ativo: comeca("/gestor-ia/agentes") },
        {
          tipo: "link",
          href: "/gestor-ia/orquestrador",
          label: "Orquestrador no WhatsApp",
          icone: I.whatsapp,
          ativo: comeca("/gestor-ia/orquestrador"),
        },
        {
          tipo: "grupo",
          id: "ia-campanhas",
          label: "Campanhas",
          icone: I.campanhas,
          itens: [
            {
              // Histórico fica como aba dentro de Sugestões.
              href: "/gestor-ia",
              label: "Sugestões",
              ativo: (p, aba) => p === "/gestor-ia" && aba !== "notas",
            },
            { href: "/gestor-ia/monitor", label: "Monitor diário", ativo: comeca("/gestor-ia/monitor") },
            { href: "/gestor-ia/resultados", label: "Resultados", ativo: comeca("/gestor-ia/resultados") },
            { href: "/gestor-ia/auditorias", label: "Auditorias", ativo: comeca("/gestor-ia/auditorias") },
          ],
        },
        {
          tipo: "grupo",
          id: "ia-producao",
          label: "Produção",
          icone: I.producao,
          itens: [
            { href: "/gestor-ia/criativos", label: "Criativos", ativo: comeca("/gestor-ia/criativos") },
            { href: "/gestor-ia/documentos", label: "Documentos", ativo: comeca("/gestor-ia/documentos") },
          ],
        },
        {
          tipo: "grupo",
          id: "ia-conhecimento",
          label: "Conhecimento",
          icone: I.conhecimento,
          itens: [
            { href: "/gestor-ia/playbook", label: "Playbook", ativo: comeca("/gestor-ia/playbook") },
            {
              href: "/gestor-ia?aba=notas",
              label: "Notas do gestor",
              ativo: (p, aba) => p === "/gestor-ia" && aba === "notas",
            },
          ],
        },
      ],
    },
    {
      titulo: "Gestão",
      entradas: [
        {
          tipo: "grupo",
          id: "financeiro",
          label: "Financeiro",
          icone: I.financeiro,
          itens: [
            { href: "/financeiro", label: "Resumo", ativo: exato("/financeiro") },
            { href: "/financeiro/cobrancas", label: "Recorrentes mensais", ativo: comeca("/financeiro/cobrancas") },
            { href: "/financeiro/hospedagens", label: "Hospedagens", ativo: comeca("/financeiro/hospedagens") },
            ...categorias.map((c) => ({
              href: `/financeiro/avulsas/${c.id}`,
              label: c.nome,
              ativo: comeca(`/financeiro/avulsas/${c.id}`),
            })),
          ],
        },
      ],
    },
    {
      titulo: "Configurações",
      entradas: [
        {
          tipo: "grupo",
          id: "admin",
          label: "Administração",
          icone: I.admin,
          itens: [
            { href: "/servicos", label: "Serviços", ativo: comeca("/servicos") },
            { href: "/perfil-agencia", label: "Perfil da agência", ativo: comeca("/perfil-agencia") },
            { href: "/integracoes", label: "Integrações", ativo: comeca("/integracoes") },
            { href: "/conta", label: "Minha conta", ativo: comeca("/conta") },
          ],
        },
      ],
    },
  ];
}

const CHAVE = "menuGruposAbertos";

function Svg({ children, className = "h-5 w-5" }: { children: React.ReactNode; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`${className} shrink-0`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  );
}

const base =
  "nav-link flex items-center gap-2.5 whitespace-nowrap rounded-button px-3 py-2 text-sm font-medium transition-all duration-200 md:w-full";
const cor = (ativo: boolean) =>
  ativo
    ? "bg-accent-subtle text-accent-primary"
    : "text-text-secondary hover:bg-surface-hover hover:text-text-primary";

export function Nav({
  categorias = [],
  vertical = false,
}: {
  categorias?: { id: string; nome: string }[];
  // true = sempre em coluna (gaveta do celular); senão, linha no celular e
  // coluna a partir do tablet (barra lateral).
  vertical?: boolean;
}) {
  const pathname = usePathname();
  const aba = useSearchParams().get("aba");
  const menu = montarMenu(categorias);

  const grupoAtual = menu
    .flatMap((s) => s.entradas)
    .find((e): e is Grupo => e.tipo === "grupo" && e.itens.some((i) => i.ativo(pathname, aba)))?.id;

  const [abertos, setAbertos] = useState<string[]>(grupoAtual ? [grupoAtual] : []);

  // Recupera os grupos que o usuário deixou abertos.
  useEffect(() => {
    try {
      const salvos = JSON.parse(localStorage.getItem(CHAVE) ?? "[]") as string[];
      if (Array.isArray(salvos)) setAbertos((a) => [...new Set([...a, ...salvos])]);
    } catch {
      /* ignora */
    }
  }, []);

  // Ao navegar para uma página de um grupo, abre o grupo.
  useEffect(() => {
    if (grupoAtual) setAbertos((a) => (a.includes(grupoAtual) ? a : [...a, grupoAtual]));
  }, [grupoAtual]);

  function alternar(id: string) {
    setAbertos((a) => {
      const novo = a.includes(id) ? a.filter((x) => x !== id) : [...a, id];
      try {
        localStorage.setItem(CHAVE, JSON.stringify(novo));
      } catch {
        /* ignora */
      }
      return novo;
    });
  }

  return (
    <nav
      className={
        vertical
          ? "flex flex-col"
          : "flex gap-1 overflow-x-auto md:flex-col md:gap-0 md:overflow-visible"
      }
    >
      {menu.map((secao, si) => (
        <div key={si} className={vertical ? "space-y-0.5" : "contents md:block md:space-y-0.5"}>
          {si > 0 && (
            <div className={`nav-secao ${vertical ? "block" : "hidden md:block"}`}>
              <div className="mx-2 my-3 border-t border-border-subtle" />
              {secao.titulo && (
                <p className="sidebar-label mb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-text-muted">
                  {secao.titulo}
                </p>
              )}
            </div>
          )}

          {secao.entradas.map((e) => {
            if (e.tipo === "link") {
              const ativo = e.ativo(pathname, aba);
              return (
                <Link key={e.href} href={e.href} title={e.label} className={`${base} ${cor(ativo)}`}>
                  <Svg>{e.icone}</Svg>
                  <span className="sidebar-label">{e.label}</span>
                </Link>
              );
            }

            const ativoGrupo = e.id === grupoAtual;
            const aberto = abertos.includes(e.id);
            return (
              <div key={e.id} className={vertical ? "block" : "contents md:block"}>
                {/* Celular e menu recolhido: link direto para o 1º item */}
                <Link
                  href={e.itens[0].href}
                  title={e.label}
                  className={`nav-grupo-link ${base} ${cor(ativoGrupo)}`}
                >
                  <Svg>{e.icone}</Svg>
                  <span className="sidebar-label">{e.label}</span>
                </Link>

                {/* Menu aberto: grupo com seta e submenu */}
                <button
                  type="button"
                  onClick={() => alternar(e.id)}
                  aria-expanded={aberto}
                  className={`nav-grupo-botao ${base} ${
                    ativoGrupo
                      ? "text-accent-primary hover:bg-surface-hover"
                      : "text-text-secondary hover:bg-surface-hover hover:text-text-primary"
                  }`}
                >
                  <Svg>{e.icone}</Svg>
                  <span className="sidebar-label flex-1 text-left">{e.label}</span>
                  <Svg className={`h-4 w-4 transition-transform duration-200 ${aberto ? "rotate-180" : ""}`}>
                    <path d="m6 9 6 6 6-6" />
                  </Svg>
                </button>

                {aberto && (
                  <div className="nav-sub ml-5 mt-0.5 space-y-0.5 border-l border-border-subtle pl-2">
                    {e.itens.map((i) => {
                      const ativo = i.ativo(pathname, aba);
                      return (
                        <Link
                          key={i.href}
                          href={i.href}
                          className={`block truncate rounded-button px-3 py-1.5 text-sm transition-colors duration-200 ${
                            ativo
                              ? "bg-accent-subtle font-medium text-accent-primary"
                              : "text-text-secondary hover:bg-surface-hover hover:text-text-primary"
                          }`}
                        >
                          {i.label}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
