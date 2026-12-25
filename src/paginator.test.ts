// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

/** jsdom has no ResizeObserver; the ones that observe something fire when a test says so. */
let resized: Set<() => void>
class FakeResizeObserver {
  #callback: () => void
  constructor(callback: () => void) { this.#callback = callback }
  observe() { resized.add(this.#callback) }
  unobserve(target: Element | null) { if (!target) throw new TypeError('not an Element') }
  disconnect() { resized.delete(this.#callback) }
}
const resize = () => resized.forEach(callback => callback())

let themeChanged: () => void
/** The sections' frames, in the order they were made. */
let frames: HTMLIFrameElement[]
/** What a frame holds: while it loads, a document without a root element. */
let frameDocument: Document
/** Errors from the element's callbacks: jsdom reports them to the window instead of throwing. */
let errors: unknown[]
const onError = (e: ErrorEvent) => { errors.push(e.error); e.preventDefault() }

beforeEach(async () => {
  resized = new Set()
  frames = []
  errors = []
  addEventListener('error', onError)
  frameDocument = document.implementation.createHTMLDocument()
  frameDocument.documentElement.remove()
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  vi.stubGlobal('matchMedia', () => ({
    addEventListener: (_: string, listener: () => void) => { themeChanged = listener },
    removeEventListener() {},
  }))
  vi.spyOn(HTMLIFrameElement.prototype, 'contentDocument', 'get').mockImplementation(() => frameDocument)
  // Nothing is fetched: the test itself says when the frame has loaded.
  vi.spyOn(HTMLIFrameElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLIFrameElement) { frames.push(this) })
  // jsdom's ranges have no geometry.
  Range.prototype.getBoundingClientRect ??= () => new DOMRect()
  await import('./vendor/foliate-js/paginator.js')
})

afterEach(() => {
  removeEventListener('error', onError)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

/** A paginator whose first section is still loading. */
async function openLoading(flow: string) {
  const paginator = document.createElement('foliate-paginator') as any
  document.body.append(paginator)
  paginator.setAttribute('flow', flow)
  paginator.open({ dir: 'ltr', sections: [{ load: async () => 'blob:1' }, { load: async () => 'blob:2' }, { load: async () => 'blob:3' }] })
  const opened: Promise<void> = paginator.goTo({ index: 0 })
  await vi.waitFor(() => expect(frames).toHaveLength(1))
  return { paginator, opened }
}

function finishLoading(frame: HTMLIFrameElement) {
  frameDocument = document.implementation.createHTMLDocument()
  frameDocument.body.innerHTML = '<p>Text</p>'
  Object.defineProperties(frameDocument, { fonts: { value: { ready: Promise.resolve() } }, defaultView: { value: window } })
  frame.dispatchEvent(new Event('load'))
  return frameDocument.documentElement.style
}

// The paginator reads the page's background in the next frame.
const nextFrame = () => new Promise(requestAnimationFrame)

it.each(['paginated', 'scrolled'])('lays a section out only once it has loaded (%s)', async flow => {
  const { paginator, opened } = await openLoading(flow === 'paginated' ? 'scrolled' : 'paginated')

  expect(resize).not.toThrow()
  expect(themeChanged).not.toThrow()
  paginator.setAttribute('max-inline-size', '700px')
  paginator.setAttribute('flow', flow)
  expect(errors).toEqual([])

  const style = finishLoading(frames[0])
  expect(style.getPropertyValue('box-sizing')).toBe('border-box')
  // In the flow set meanwhile: only pages are cut off at the window.
  expect(style.getPropertyValue('overflow')).toBe(flow === 'paginated' ? 'hidden' : '')
  await opened
  await nextFrame()

  // From then on a resize lays it out again.
  style.removeProperty('box-sizing')
  resize()
  expect(style.getPropertyValue('box-sizing')).toBe('border-box')
  expect(errors).toEqual([])
})

it('goes to another section while one is loading', async () => {
  const { paginator } = await openLoading('paginated')
  const moved = paginator.goTo({ index: 1 })
  await vi.waitFor(() => expect(frames).toHaveLength(2))
  expect(finishLoading(frames[1]).getPropertyValue('box-sizing')).toBe('border-box')
  await moved
  await nextFrame()
  expect(errors).toEqual([])
})

it('stays usable after a jump overtakes a turn', async () => {
  const { paginator, opened } = await openLoading('scrolled')
  finishLoading(frames[0])
  await opened

  const shown: number[] = []
  paginator.addEventListener('create-overlayer', (e: CustomEvent) => shown.push(e.detail.index))
  // The jump is asked for first, but its section comes later than the turn's.
  let arrive = (_: string) => {}
  paginator.sections[2].load = () => new Promise<string>(resolve => { arrive = resolve })
  const jump = paginator.goTo({ index: 2 })
  const turn = paginator.next()
  await vi.waitFor(() => expect(frames).toHaveLength(2))
  arrive('blob:3')
  await vi.waitFor(() => expect(frames).toHaveLength(3))
  finishLoading(frames[2])
  await jump
  await turn
  expect(paginator.getContents()[0]).toMatchObject({ index: 2, doc: frameDocument })
  expect(shown).toEqual([2])

  const back = paginator.prev()
  await vi.waitFor(() => expect(frames).toHaveLength(4))
  finishLoading(frames[3])
  await back
  await nextFrame()
  expect(errors).toEqual([])
})

it('stays usable after a turn that fails', async () => {
  const { paginator, opened } = await openLoading('scrolled')
  finishLoading(frames[0])
  await opened
  paginator.sections[1].load = () => { throw new Error('no such file') }
  await expect(paginator.next()).rejects.toThrow('no such file')

  const jump = paginator.goTo({ index: 2 })
  await vi.waitFor(() => expect(frames).toHaveLength(2))
  finishLoading(frames[1])
  await jump
  await nextFrame()
  expect(errors).toEqual([])
})

it('does not snap the page after a tap that turned it', async () => {
  vi.stubGlobal('visualViewport', { scale: 1 })
  const { paginator, opened } = await openLoading('paginated')
  finishLoading(frames[0])
  await opened
  // There are no pages to move in jsdom.
  vi.spyOn(paginator, 'scrollBy').mockImplementation(() => {})
  const snap = vi.spyOn(paginator, 'snap').mockImplementation(() => {})
  const touch = (type: string, screenX: number) => {
    const at = [{ screenX, screenY: 0 }]
    paginator.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { touches: at, changedTouches: at }))
  }
  /** A finger from 90 to `x`; the app turns the page as it lifts, if it `turns`. */
  const finger = async (x: number, turns: boolean) => {
    snap.mockClear()
    touch('touchstart', 90)
    touch('touchmove', x)
    const turn = turns && paginator.next()
    touch('touchend', x)
    await nextFrame()
    await turn
    return snap.mock.calls.length
  }

  expect(await finger(90, true)).toBe(0)
  expect(await finger(84, true)).toBe(0)
  expect(await finger(84, false)).toBe(1)
  expect(await finger(20, false)).toBe(1)
  // A swipe while the page still turns: it must not stop halfway.
  expect(await finger(20, true)).toBe(1)
  expect(errors).toEqual([])
})

it('stays usable after a turn past either end of a scrolled book', async () => {
  const { paginator, opened } = await openLoading('scrolled')
  finishLoading(frames[0])
  await opened

  await paginator.prev()
  expect(frames).toHaveLength(1)

  const next = paginator.next()
  await vi.waitFor(() => expect(frames).toHaveLength(2))
  finishLoading(frames[1])
  await next
  const last = paginator.goTo({ index: 2 })
  await vi.waitFor(() => expect(frames).toHaveLength(3))
  finishLoading(frames[2])
  await last
  await paginator.next()
  expect(frames).toHaveLength(3)

  const back = paginator.goTo({ index: 0 })
  await vi.waitFor(() => expect(frames).toHaveLength(4))
  finishLoading(frames[3])
  await back
  await nextFrame()
  expect(errors).toEqual([])
})
