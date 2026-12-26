// Panel de cambios: los archivos cambiados respecto al último commit y las diferencias del
// elegido. Se abre desde la cajita `4 • +103 -20` y se pone al día solo mientras está abierto.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { toast } from "../ui";
import { parseUnified, type DiffLine } from "./unified";

interface ChangedFile {
  path: string;
  old: string | null;
  added: number;
  removed: number;
  untracked: boolean;
}

export interface ChangesPanel {
  readonly isOpen: boolean;
  open(cwd: string): Promise<void>;
}

const el = (tag: string, cls: string, text = ""): HTMLElement =>
  Object.assign(document.createElement(tag), { className: cls, textContent: text });

// ¿Se le pide a git lo mismo para los dos? (las líneas cambiadas no cuentan)
const sameFile = (a: ChangedFile, b: ChangedFile) => a.path === b.path && a.old === b.old && a.untracked === b.untracked;

export function createChangesPanel(openFile: (path: string) => void): ChangesPanel {
  let root: HTMLElement | null = null;
  let cwd = "";
  let repo = "";
  let files: ChangedFile[] = [];
  let selected: string | null = null;
  let seq = 0; // las respuestas viejas se descartan
  let back: HTMLElement | null = null;
  // Lo último que se enseñó: al volver a cargar esa carpeta se piden sus diferencias a la vez que
  // la lista, y solo se usan si resulta ser el archivo que toca.
  let shown: { cwd: string; repo: string; file: ChangedFile } | null = null;

  const list = el("div", "chg-list");
  const title = el("span", "chg-title");
  const body = el("div", "chg-diff");
  body.tabIndex = -1;

  function close(): void {
    seq++;
    document.removeEventListener("keydown", onKey, true);
    root?.remove();
    root = null;
    list.replaceChildren();
    body.replaceChildren();
    if (back?.isConnected) back.focus();
  }

  function onKey(e: KeyboardEvent): void {
    e.stopPropagation(); // nada llega a la terminal de debajo
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (e.key === "Escape") close();
    else if (step && files.length) {
      const i = files.findIndex((f) => f.path === selected);
      void show(files[Math.min(files.length - 1, Math.max(0, i + step))]);
    } else if (e.key === "Enter") openSelected();
    else return; // copiar, avanzar página…
    e.preventDefault();
  }

  function openSelected(): void {
    const f = files.find((x) => x.path === selected);
    if (!f) return;
    close();
    openFile(`${repo}\\${f.path.replace(/\//g, "\\")}`);
  }

  function row(l: DiffLine): HTMLElement {
    const r = el("div", `chg-row chg-${l.kind}`);
    r.append(el("span", "chg-n", String(l.oldLine ?? "")), el("span", "chg-n", String(l.newLine ?? "")));
    r.append(el("span", "chg-text", l.kind === "hunk" ? `··· ${l.text}` : l.text));
    return r;
  }

  const askDiff = (repo: string, file: ChangedFile) => invoke<string>("changes_diff", { root: repo, file });

  async function show(file: ChangedFile, keepScroll = false, early?: Promise<string>): Promise<void> {
    const mine = ++seq;
    selected = file.path;
    shown = { cwd, repo, file };
    for (const b of list.children) {
      const on = (b as HTMLElement).dataset.path === selected;
      b.classList.toggle("on", on);
      if (on) b.scrollIntoView({ block: "nearest" });
    }
    let lines: DiffLine[];
    try {
      lines = parseUnified(await (early ?? askDiff(repo, file)));
    } catch (e) {
      lines = [{ kind: "note", text: `No se pueden ver las diferencias: ${e}` }];
    }
    if (mine !== seq || !root) return;
    const top = keepScroll ? body.scrollTop : 0;
    title.textContent = file.path;
    body.replaceChildren(...(lines.length ? lines : [{ kind: "note", text: "Archivo vacío" } as DiffLine]).map(row));
    body.scrollTop = top;
  }

  async function load(): Promise<boolean> {
    const mine = ++seq;
    const guess = shown?.cwd === cwd ? shown : null;
    const early = guess && askDiff(guess.repo, guess.file);
    early?.catch(() => {}); // si no se llega a usar, su fallo da igual
    const reply = await invoke<{ root: string; files: ChangedFile[] } | null>("changes_list", { cwd });
    if (mine !== seq) return true; // ya se pidió otra cosa
    if (!reply) return false;
    repo = reply.root;
    files = reply.files;
    if (!root) return true;
    list.replaceChildren(
      ...files.map((f) => {
        const b = el("button", "chg-file");
        b.dataset.path = f.path;
        b.title = f.path;
        const slash = f.path.lastIndexOf("/") + 1;
        const name = el("span", "chg-name");
        name.append(el("span", "chg-dir", f.path.slice(0, slash)), f.path.slice(slash));
        b.append(name, el("span", "add", `+${f.added}`), el("span", "del", `-${f.removed}`));
        b.onclick = () => void show(f);
        b.ondblclick = openSelected;
        return b;
      }),
    );
    const same = files.find((f) => f.path === selected);
    const next = same ?? files[0];
    const hit = guess && next && guess.repo === repo && sameFile(guess.file, next);
    if (next) await show(next, !!same, hit ? early! : undefined);
    else {
      title.textContent = "";
      body.replaceChildren(row({ kind: "note", text: "No hay cambios desde el último commit" }));
    }
    return true;
  }

  void listen("kuro-dir-changed", () => {
    if (root) void load().catch(() => {});
  });

  return {
    get isOpen() {
      return root !== null;
    },
    async open(dir) {
      if (root) return;
      cwd = dir;
      selected = null;
      back = document.activeElement as HTMLElement | null;
      root = el("div", "changes");
      const box = el("div", "chg-box");
      const head = el("div", "chg-head");
      const open = el("button", "", "Abrir archivo");
      open.title = "Abrir con ver (Enter)";
      open.onclick = openSelected;
      const shut = el("button", "chg-close", "✕");
      shut.title = "Cerrar (Esc)";
      shut.onclick = close;
      head.append(title, open, shut);
      const right = el("div", "chg-right");
      right.append(head, body);
      box.append(list, right);
      root.append(box);
      root.onpointerdown = (e) => {
        if (e.target === root) close();
      };
      document.body.append(root);
      document.addEventListener("keydown", onKey, true);
      body.focus();
      const ok = await load().catch(() => false);
      if (!ok) {
        close();
        toast("Esta carpeta no es un repositorio de git");
      }
    },
  };
}
