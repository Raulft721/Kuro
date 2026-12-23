// Aviso breve en una esquina (para errores de configuración y similares).
export function toast(message: string, ms = 6000): void {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = message;
  document.body.append(el);
  setTimeout(() => el.remove(), ms);
}
