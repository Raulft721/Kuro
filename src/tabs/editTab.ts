// Menú para ponerle nombre y color a una pestaña (clic derecho en ella o desde la paleta).

export const TAB_COLORS = ["#ff5f6d", "#f3a93c", "#f3e169", "#22e57d", "#4fd6d6", "#5ea8ff", "#c792ea"];

export interface TabLook {
  name?: string;
  color?: string;
}

const MAX_NAME = 40;
let close: (() => void) | null = null;

export function editTab(anchor: HTMLElement, look: TabLook, suggested: string, onChange: (look: TabLook) => void): void {
  close?.();
  const back = document.activeElement as HTMLElement | null;
  const box = document.createElement("div");
  box.className = "tab-edit";
  const input = document.createElement("input");
  input.value = look.name ?? "";
  input.placeholder = suggested;
  input.maxLength = MAX_NAME;
  input.spellcheck = false;
  const row = document.createElement("div");
  row.className = "colors";
  let color = look.color;
  const apply = () => onChange({ name: input.value.trim() || undefined, color });

  for (const c of [undefined, ...TAB_COLORS]) {
    const b = document.createElement("button");
    b.title = c ? "Color de la pestaña" : "Sin color";
    b.classList.toggle("on", c === color);
    if (c) b.style.background = c;
    else b.className += " none";
    b.onclick = () => {
      color = c;
      for (const o of row.children) o.classList.toggle("on", o === b);
      apply();
      input.focus();
    };
    row.append(b);
  }
  box.append(input, row);

  const done = (focus: boolean) => {
    close = null;
    document.removeEventListener("pointerdown", outside, true);
    box.remove();
    if (focus && back?.isConnected) back.focus();
  };
  const outside = (e: PointerEvent) => {
    if (!box.contains(e.target as Node)) done(false);
  };
  close = () => done(false);
  input.oninput = apply; // se ve mientras se escribe
  box.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key !== "Enter" && e.key !== "Escape") return;
    e.preventDefault();
    if (e.key === "Escape") onChange(look);
    done(true);
  });
  document.addEventListener("pointerdown", outside, true);
  const r = anchor.getBoundingClientRect();
  box.style.left = `${Math.max(4, Math.min(r.left, innerWidth - 230))}px`;
  box.style.top = `${r.bottom + 2}px`;
  document.body.append(box);
  input.focus();
  input.select();
}
