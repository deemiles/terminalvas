// xterm maps mouse events to cells as (clientX - rect.left) / cellWidth, where cellWidth is measured
// in layout pixels. Under the canvas' CSS scale() the offset is in screen pixels, so selection and
// clicks drift. We rewrite the coordinates of events headed into a terminal to layout pixels relative
// to its .xterm-screen before xterm sees them.
const EVENTS = [
  'mousedown',
  'mousemove',
  'mouseup',
  'click',
  'dblclick',
  'auxclick',
  'contextmenu',
  'mouseover',
  'mouseout',
  'mouseenter',
  'mouseleave',
  'pointerdown',
  'pointermove',
  'pointerup'
] as const

function screenOf(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null
  return target.closest('.xterm')?.querySelector<HTMLElement>('.xterm-screen') ?? null
}

function override(e: Event, key: string, value: number): void {
  Object.defineProperty(e, key, { value, configurable: true })
}

export function installZoomMouseFix(getZoom: () => number): void {
  // A selection drag keeps targeting its terminal even after the pointer leaves it.
  let dragScreen: HTMLElement | null = null

  const handler = (e: Event): void => {
    const me = e as MouseEvent
    if (e.type === 'mousedown' || e.type === 'pointerdown') dragScreen = screenOf(e.target)
    const screen = dragScreen ?? screenOf(e.target)
    if (e.type === 'mouseup') dragScreen = null

    const zoom = getZoom()
    if (!screen || Math.abs(zoom - 1) < 1e-3) return
    const r = screen.getBoundingClientRect()
    const x = r.left + (me.clientX - r.left) / zoom
    const y = r.top + (me.clientY - r.top) / zoom
    override(e, 'clientX', x)
    override(e, 'clientY', y)
    override(e, 'pageX', x)
    override(e, 'pageY', y)
    override(e, 'x', x)
    override(e, 'y', y)
  }

  for (const type of EVENTS) window.addEventListener(type, handler, true)
}
