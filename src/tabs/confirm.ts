// Aviso de confirmación propio (window.confirm bloquea la página y no se puede automatizar).

export interface ConfirmOptions {
  lines?: string[]; // lista bajo el texto
  footer?: string; // texto final, más pequeño
  accept?: boolean; // botón verde (acción que no destruye nada)
}

export function confirmDialog(message: string, okText: string, opts: ConfirmOptions = {}): Promise<boolean> {
  return new Promise((resolve) => {
    const back = document.activeElement as HTMLElement | null;
    const overlay = document.createElement("div");
    overlay.className = "dialog-overlay";
    const box = document.createElement("div");
    box.className = "dialog";
    box.setAttribute("role", "alertdialog");
    const text = document.createElement("p");
    text.textContent = message;
    const cancel = document.createElement("button");
    cancel.textContent = "Cancelar";
    cancel.className = "cancel";
    const ok = document.createElement("button");
    ok.textContent = okText;
    ok.className = opts.accept ? "ok accept" : "ok";
    const row = document.createElement("div");
    row.className = "buttons";
    row.append(cancel, ok);
    box.append(text);
    if (opts.lines) {
      const ul = document.createElement("ul");
      for (const l of opts.lines) ul.append(Object.assign(document.createElement("li"), { textContent: l }));
      box.append(ul);
    }
    if (opts.footer) {
      box.append(Object.assign(document.createElement("p"), { textContent: opts.footer, className: "note" }));
    }
    box.append(row);
    overlay.append(box);

    const done = (value: boolean) => {
      document.removeEventListener("keydown", onKey, true);
      overlay.remove();
      if (back?.isConnected) back.focus(); // el teclado vuelve a donde estaba
      resolve(value);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") done(false);
      // Mientras está el aviso, ninguna tecla llega a la terminal.
      if (e.key !== "Tab" && e.key !== "Enter" && e.key !== " ") e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener("keydown", onKey, true);
    cancel.onclick = () => done(false);
    ok.onclick = () => done(true);
    overlay.onpointerdown = (e) => {
      if (e.target !== overlay) return;
      e.preventDefault(); // que el clic no se lleve el teclado recién devuelto
      done(false);
    };
    document.body.append(overlay);
    cancel.focus(); // Enter sin querer no cierra el programa
  });
}
