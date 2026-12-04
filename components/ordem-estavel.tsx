"use client";

import { Fragment, useRef } from "react";

// Mantém a ordem dos blocos enquanto a página está aberta: quando uma
// sugestão é descartada/feita, o servidor reordena os clientes por
// prioridade, mas aqui cada bloco fica onde estava (some só se esvaziar).
// A nova ordem vale ao recarregar ou voltar para a página.
export function OrdemEstavel({
  itens,
  className,
}: {
  itens: { chave: string; conteudo: React.ReactNode }[];
  className?: string;
}) {
  const ordem = useRef<string[] | null>(null);
  if (ordem.current === null) ordem.current = itens.map((i) => i.chave);

  const pos = new Map(ordem.current.map((k, i) => [k, i]));
  // Blocos novos (ex.: nova análise chegando) vão para o fim, na ordem do servidor.
  for (const i of itens) {
    if (!pos.has(i.chave)) {
      pos.set(i.chave, ordem.current.length);
      ordem.current.push(i.chave);
    }
  }
  const ordenados = [...itens].sort((a, b) => pos.get(a.chave)! - pos.get(b.chave)!);

  return (
    <div className={className}>
      {ordenados.map((i) => (
        <Fragment key={i.chave}>{i.conteudo}</Fragment>
      ))}
    </div>
  );
}
