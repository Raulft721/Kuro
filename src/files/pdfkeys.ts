// Atajos de Kuro con el foco dentro de un PDF. El visor es un marco aparte y sus teclas no
// llegan a la página: las recoge Rust (`pdfkeys.rs`), que solo lo hace mientras se le avisa de
// que el foco está ahí, y aquí se repiten en la página como si se hubieran pulsado en ella.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

let listening = false;

// Se llama al abrir el primer PDF; las demás veces no hace nada.
export function listenPdfKeys(): void {
  if (listening) return;
  listening = true;
  void listen<KeyboardEventInit>("kuro-pdf-key", (e) => {
    document.dispatchEvent(new KeyboardEvent("keydown", { ...e.payload, bubbles: true, cancelable: true }));
  });
  const tell = (focused: boolean) => void invoke("pdf_focus", { focused }).catch((err) => console.error("[kuro] pdf_focus", err));
  // Al entrar en un marco, la página pierde el foco y el marco queda como elemento activo.
  window.addEventListener("blur", () => {
    if (document.activeElement?.classList.contains("fv-pdf")) tell(true);
  });
  window.addEventListener("focus", () => tell(false));
}
