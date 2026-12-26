// xterm rehace en el DOM todas las filas pedidas en cada pintado, aunque queden igual. Con muchos
// comandos seguidos eso deja restos que WebView2 no devuelve a Windows (unos 25 MB cada 400
// comandos): aquí, la fila que no cambia no se toca.

export function keepIfEqual(row: Element): void {
  const replace = row.replaceChildren;
  row.replaceChildren = function (...next: (Node | string)[]) {
    const old = this.childNodes;
    const same =
      next.length === old.length && next.every((n, i) => typeof n !== "string" && n.isEqualNode(old[i]));
    if (!same) replace.apply(this, next);
  };
}

// Se aplica a las filas de ahora y a las que cree xterm al cambiar el tamaño.
export function attachRowReuse(container: HTMLElement): () => void {
  const rows = container.querySelector(".xterm-rows");
  if (!rows) return () => {};
  for (const row of rows.children) keepIfEqual(row);
  const observer = new MutationObserver((changes) => {
    for (const c of changes) for (const n of c.addedNodes) if (n instanceof Element) keepIfEqual(n);
  });
  observer.observe(rows, { childList: true });
  return () => observer.disconnect();
}
