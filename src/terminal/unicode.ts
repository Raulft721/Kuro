// Ancho de los emojis. xterm usa la tabla de Unicode 6, donde ocupan 1 columna; para Windows y
// Claude Code ocupan 2. Con esa diferencia, cada emoji corre una columna todo lo que se pinta
// después con movimientos relativos del cursor. El resto de caracteres sigue como en xterm.
import type { IUnicodeVersionProvider, Terminal } from "@xterm/xterm";

const VERSION = "kuro";
const FIRST_EMOJI = 0x231a; // ⌚: por debajo no hay emojis anchos
const VS16 = 0xfe0f; // "dibuja como emoji el carácter anterior": ⚠ + VS16 = ⚠️

const NARROW = 1;
const WIDE = 2;
const TEXT_EMOJI = 3; // 1 columna, o 2 si le sigue VS16
const MODIFIER = 4; // tono de piel: se une al emoji anterior
const kinds = new Uint8Array(0x20000); // 0 = sin calcular

function kindOf(cp: number): number {
  if (cp < FIRST_EMOJI || cp >= kinds.length) return NARROW;
  return (kinds[cp] ||= classify(String.fromCodePoint(cp)));
}

function classify(char: string): number {
  if (/\p{Emoji_Modifier}/u.test(char)) return MODIFIER;
  // Las banderas son dos letras de 1 columna: juntas ya suman 2.
  if (/\p{Regional_Indicator}/u.test(char)) return NARROW;
  if (/\p{Emoji_Presentation}/u.test(char)) return WIDE;
  return /\p{Emoji}/u.test(char) ? TEXT_EMOJI : NARROW;
}

// Formato de xterm: estado (desde el bit 3), ancho (bits 1 y 2) y unir al anterior (bit 0).
const pack = (state: number, width: number, join: boolean) => (state << 3) | (width << 1) | (join ? 1 : 0);
const widthOf = (props: number) => (props >> 1) & 3;

export function attachEmojiWidth(term: Terminal): void {
  // La tabla original no es pública. Si una versión de xterm la mueve, lo avisa `unicode.test.ts`.
  const base = (term as unknown as { _core?: { unicodeService?: { _activeProvider?: IUnicodeVersionProvider } } })._core
    ?.unicodeService?._activeProvider;
  if (!base) return;
  term.unicode.register({
    version: VERSION,
    wcwidth: (cp) => (kindOf(cp) === WIDE ? 2 : base.wcwidth(cp)),
    charProperties(cp, preceding) {
      const kind = kindOf(cp);
      if (kind === WIDE) return pack(0, 2, false);
      if (kind === TEXT_EMOJI) return pack(TEXT_EMOJI, base.wcwidth(cp), false);
      if (kind === MODIFIER && widthOf(preceding) === 2) return pack(0, 2, true);
      if (cp === VS16 && preceding >> 3 === TEXT_EMOJI) return pack(0, 2, true);
      return base.charProperties(cp, preceding);
    },
  });
  term.unicode.activeVersion = VERSION;
}
