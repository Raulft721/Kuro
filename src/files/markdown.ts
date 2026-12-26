// Markdown a HTML con `markdown-it`: sin HTML crudo, con casillas `[x]`/`[ ]` que se marcan con un clic
// y los enlaces marcados para que Kuro decida a dónde van (`data-ver`, `data-ext`).
import MarkdownIt from "markdown-it";

type MD = InstanceType<typeof MarkdownIt>;
type Token = ReturnType<MD["parse"]>[number];

// Convierte `[ ] ` y `[x] ` al principio de un elemento de lista en una casilla.
function taskLists(md: MD): void {
  md.core.ruler.after("inline", "kuro-tasks", (state) => {
    const toks = state.tokens;
    for (let i = 2; i < toks.length; i++) {
      const inline = toks[i];
      if (inline.type !== "inline" || toks[i - 1].type !== "paragraph_open") continue;
      if (toks[i - 2].type !== "list_item_open") continue;
      const first = inline.children?.[0];
      const m = first && first.type === "text" ? /^\[([ xX])\][ \t]+/.exec(first.content) : null;
      if (!m || !first) continue;
      const box = new state.Token("html_inline", "", 0);
      const checked = m[1] !== " ";
      box.content = `<input type="checkbox" class="task"${checked ? " checked" : ""}> `;
      first.content = first.content.slice(m[0].length);
      inline.children!.unshift(box);
      toks[i - 2].attrJoin("class", "task-item");
      markList(toks, i - 2);
    }
  });
}

// Marca la lista que contiene la casilla, para quitarle las viñetas con CSS.
function markList(toks: Token[], itemIndex: number): void {
  let depth = 0;
  for (let j = itemIndex - 1; j >= 0; j--) {
    const t = toks[j];
    if (t.type === "bullet_list_close" || t.type === "ordered_list_close") depth++;
    else if (t.type === "bullet_list_open" || t.type === "ordered_list_open") {
      if (depth === 0) {
        if (!t.attrGet("class")) t.attrSet("class", "task-list");
        return;
      }
      depth--;
    }
  }
}

// Cada bloque lleva en `data-l` sus líneas de origen (`desde-hasta`, la última excluida, desde 0)
// para que las barritas de cambios sepan qué bloque contiene cada línea.
function sourceLines(md: MD): void {
  md.core.ruler.push("kuro-lines", (state) => {
    for (const t of state.tokens) {
      if (!t.map || !t.block || t.hidden) continue;
      if (t.nesting === 1 || t.type === "fence" || t.type === "code_block" || t.type === "hr") {
        t.attrSet("data-l", `${t.map[0]}-${t.map[1]}`);
      }
    }
  });
  // Estos dos pintan sus propios atributos: se los ponemos en el `<pre>`.
  for (const name of ["fence", "code_block"]) {
    const original = md.renderer.rules[name];
    if (!original) continue;
    md.renderer.rules[name] = (tokens, idx, options, env, self) => {
      const token = tokens[idx];
      const l = token.attrGet("data-l");
      // Se quita antes de pintar para que no acabe también en el `<code>`.
      if (token.attrs) token.attrs = token.attrs.filter((a) => a[0] !== "data-l");
      const html = original(tokens, idx, options, env, self);
      return l ? html.replace("<pre", `<pre data-l="${l}"`) : html;
    };
  }
}

// ¿Enlace a otro Markdown del disco? (relativo y acabado en `.md`, con o sin `#ancla`).
export function mdLinkTarget(href: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//") || href.startsWith("#")) return null;
  const path = href.split(/[#?]/)[0];
  if (!/\.(md|markdown)$/i.test(path)) return null;
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

function links(md: MD): void {
  md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
    const token = tokens[idx];
    const href = String(token.attrGet("href") ?? "");
    const target = mdLinkTarget(href);
    if (target !== null) token.attrSet("data-ver", target);
    else if (!href.startsWith("#")) token.attrSet("data-ext", href);
    token.attrSet("href", "#"); // nada navega la ventana: lo decide Kuro
    return self.renderToken(tokens, idx, options);
  };
}

let instance: MD | null = null;

// No hace nada: señala hasta dónde se procesa el documento entero (los bloques y las referencias
// `[x]: url`, que pueden estar al final). Lo de después va trozo a trozo.
const splitHere = () => {};

export interface MarkdownChunks {
  // HTML de los bloques siguientes, hasta juntar unas `size` letras.
  next(size: number): string;
  readonly done: boolean;
  // Línea de origen (desde 0) hasta la que ya se ha dado.
  readonly line: number;
}

export function markdownChunks(text: string): MarkdownChunks {
  if (!instance) {
    instance = new MarkdownIt({ html: false, linkify: true, breaks: false }).use(taskLists).use(links).use(sourceLines);
    instance.core.ruler.before("inline", "kuro-split", splitHere);
  }
  const md = instance;
  const env = {};
  const rules = md.core.ruler.getRules("");
  const split = rules.indexOf(splitHere);
  const whole = new md.core.State(text, md, env);
  for (const rule of rules.slice(0, split)) rule(whole);
  const { tokens } = whole;
  let at = 0;
  let line = 0;

  return {
    get done() {
      return at >= tokens.length;
    },
    get line() {
      return line;
    },
    next(size) {
      const from = at;
      for (let n = 0, depth = 0; at < tokens.length && (n < size || depth > 0); at++) {
        const t = tokens[at];
        depth += t.nesting;
        n += t.content.length;
        if (t.map) line = Math.max(line, t.map[1]);
      }
      const part = new md.core.State(text, md, env);
      part.tokens = tokens.slice(from, at);
      for (const rule of rules.slice(split)) rule(part);
      return md.renderer.render(part.tokens, md.options, env);
    },
  };
}

export const renderMarkdown = (text: string): string => markdownChunks(text).next(Infinity);
