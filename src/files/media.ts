// Pestañas de `ver` para imágenes (centradas, ajustadas y con zoom con la rueda) y PDF
// (con el visor de WebView2, sin librerías). Solo se ven: no se editan.
import { invoke } from "@tauri-apps/api/core";
import type { KuroConfig } from "../config/config";
import type { FileViewHandle, FileViewOptions } from "./viewer";
import { mimeType } from "./paths";
import { listenPdfKeys } from "./pdfkeys";
import { serialize, sleep, watchFile } from "./watch";

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 40;

async function loadBlob(path: string): Promise<Blob> {
  // Con el canal normal llega un `ArrayBuffer`; si Tauri cae al canal de mensajes, un array.
  const bytes = await invoke<ArrayBuffer | number[]>("file_bytes", { path });
  const data = bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes);
  return new Blob([data], { type: mimeType(path) });
}

async function sameBytes(a: Blob, b: Blob): Promise<boolean> {
  if (a.size !== b.size) return false;
  const [x, y] = (await Promise.all([a.arrayBuffer(), b.arrayBuffer()])).map((d) => new Uint8Array(d));
  return x.every((v, i) => v === y[i]);
}

export async function createMediaView(
  parent: HTMLElement,
  opts: FileViewOptions,
  kind: "image" | "pdf",
): Promise<FileViewHandle> {
  const { id, path } = opts;
  let blob = await loadBlob(path);
  let url = URL.createObjectURL(blob);

  const root = document.createElement("div");
  root.className = "fileview fv-media";
  root.tabIndex = -1;

  const banner = document.createElement("div");
  banner.className = "fv-banner hidden";
  const bannerText = document.createElement("span");
  banner.append(bannerText);

  const stage = document.createElement("div");
  stage.className = "fv-stage";
  root.append(stage, banner);
  parent.append(root);

  // Imagen: zoom con la rueda hacia el puntero, arrastrar para mover, doble clic para ajustar.
  let img: HTMLImageElement | null = null;
  let frame: HTMLIFrameElement | null = null;
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  const applyTransform = () => {
    if (img) img.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
  };

  if (kind === "image") {
    img = document.createElement("img");
    img.className = "fv-img";
    img.draggable = false;
    img.src = url;
    stage.append(img);
    stage.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const rect = stage.getBoundingClientRect();
        // Punto bajo el ratón, respecto al centro del visor (el origen de la imagen).
        const px = e.clientX - rect.left - rect.width / 2;
        const py = e.clientY - rect.top - rect.height / 2;
        const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * Math.exp(-e.deltaY * 0.0015)));
        const f = next / zoom;
        panX = px - (px - panX) * f;
        panY = py - (py - panY) * f;
        zoom = next;
        applyTransform();
      },
      { passive: false },
    );
    stage.addEventListener("dblclick", () => {
      zoom = 1;
      panX = 0;
      panY = 0;
      applyTransform();
    });
    stage.addEventListener("pointerdown", (e) => {
      stage.setPointerCapture(e.pointerId);
      stage.classList.add("dragging");
      let lx = e.clientX;
      let ly = e.clientY;
      const move = (m: PointerEvent) => {
        panX += m.clientX - lx;
        panY += m.clientY - ly;
        lx = m.clientX;
        ly = m.clientY;
        applyTransform();
      };
      const up = () => {
        stage.classList.remove("dragging");
        stage.removeEventListener("pointermove", move);
        stage.removeEventListener("pointerup", up);
        stage.removeEventListener("pointercancel", up);
      };
      stage.addEventListener("pointermove", move);
      stage.addEventListener("pointerup", up);
      stage.addEventListener("pointercancel", up);
    });
  } else {
    listenPdfKeys();
    frame = document.createElement("iframe");
    frame.className = "fv-pdf";
    frame.src = url;
    stage.append(frame);
  }

  const applyConfig = (config: KuroConfig) => {
    root.style.setProperty("--fv-bg", config.theme.background);
    root.style.setProperty("--fv-fg", config.theme.foreground);
  };
  applyConfig(opts.config);

  // Vuelve a leerlo (cambió en disco o `F5`); si se borró, lo dice y deja lo que había.
  const readDisk = async () => {
    let next: Blob | null = null;
    let error: unknown = null;
    for (let i = 0; i < 3 && next === null; i++) {
      try {
        next = await loadBlob(path);
      } catch (e) {
        error = e;
        await sleep(200);
      }
    }
    if (next === null) {
      bannerText.textContent = String(error).startsWith("No existe")
        ? "El archivo ya no existe"
        : `No se puede leer el archivo: ${error}`;
      banner.classList.remove("hidden");
      return;
    }
    banner.classList.add("hidden");
    if (await sameBytes(blob, next)) return; // un PDF recargado vuelve a la primera página
    const old = url;
    blob = next;
    url = URL.createObjectURL(blob);
    if (img) img.src = url;
    if (frame) frame.src = url;
    // Se libera cuando el visor ya cargó la nueva.
    setTimeout(() => URL.revokeObjectURL(old), 2000);
  };
  const sync = serialize(readDisk);
  const unwatch = watchFile(path, sync);

  root.classList.add("hidden");
  // No se da el foco al visor de PDF: es un marco aparte y se quedaría con los atajos de Kuro.
  const focus = () => root.focus();
  return {
    id,
    path,
    el: root,
    show: () => root.classList.remove("hidden"),
    hide: () => root.classList.add("hidden"),
    focus,
    applyConfig,
    isDirty: () => false,
    goTo: () => {},
    reload: async () => sync(),
    flush: async () => {},
    dispose: () => {
      unwatch();
      root.remove();
      URL.revokeObjectURL(url);
    },
  };
}
