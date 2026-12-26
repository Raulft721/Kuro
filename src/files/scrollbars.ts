// Un texto grande con `overflow: auto` se coloca dos veces al aparecer: sin barras y, al ver que
// no cabe, otra vez con ellas. Mientras está escondido se le ponen fijas y, ya colocado, vuelve
// a lo que diga el CSS (no cuesta nada: ya están): se ve igual y tarda casi la mitad.
const BIG = 100_000; // letras: seguro que no cabe en la pantalla

export function layoutOnce(el: HTMLElement, property: "overflow" | "overflowY", letters: () => number): () => void {
  const update = () => {
    const hidden = !el.offsetParent;
    el.style[property] = hidden && letters() > BIG ? "scroll" : "";
  };
  const seen = new ResizeObserver(update); // avisa al esconderse y, al enseñarse, antes de pintar
  seen.observe(el);
  update();
  return () => seen.disconnect();
}
