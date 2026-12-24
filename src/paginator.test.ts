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
  paginator.open({ dir: 'ltr', sections: [{ load: async () => 'blob:1' }, { load: async () => 'blob:2' }] })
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
  await paginator.next()
  expect(frames).toHaveLength(2)

  const back = paginator.goTo({ index: 0 })
  await vi.waitFor(() => expect(frames).toHaveLength(3))
  finishLoading(frames[2])
  await back
  await nextFrame()
  expect(errors).toEqual([])
})
