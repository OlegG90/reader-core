import { suppressContextMenu } from './dom'
import { PAGE_GAP, columnLayout, type Flow } from './layout'
import { describeRange, holds, isOn, trimRange, type Mark, type TextSelection } from './marks'
import { chapterPage, pageLabels, type ChapterPage } from './pages'
import { markTextDivs } from './text-divs'
import { isTap, swipeDirection, tapZone, type Touch } from './touch'
import './vendor/foliate-js/view.js'
import { FootnoteHandler } from './vendor/foliate-js/footnotes.js'
import { Overlayer } from './vendor/foliate-js/overlayer.js'

export interface TocItem {
  label: string
  href?: string
  subitems?: TocItem[]
}

export interface Relocation {
  fraction: number
  cfi: string
  tocItem?: TocItem
  section?: { current: number }
}

type LangMap = string | Record<string, string>
type Contributor = string | { name?: LangMap }

/** The pages of a PDF as small pictures. */
export interface Thumbnails {
  /** How many pages the book has; `BookView.view.goTo(index)` opens one. */
  readonly count: number
  /**
   * Draws a page (counted from 0), `width` CSS pixels wide, in its own colours.
   * Aborting `signal` stops the drawing, which then fails with the signal's reason.
   */
  draw(index: number, width: number, signal?: AbortSignal): Promise<HTMLCanvasElement>
}

/** What BookView reads from a book: foliate-js's parsed books, or one an app builds itself. */
export interface Book {
  metadata?: { title?: LangMap; author?: Contributor | Contributor[] }
  toc?: TocItem[]
  /** Only a PDF has them. */
  thumbnails?: Thumbnails
  destroy?(): void
}

/** A book file for foliate-js to parse, or a book object the app built itself (e.g. Markdown). */
export type BookSource = File | Book

interface Renderer extends HTMLElement {
  setStyles?(css: string): void
  /** The chapter on screen; its overlayer comes a moment after its document. */
  getContents(): { index: number; doc: Document; overlayer?: Overlayer }[]
  /** In scrolled flow: the laid-out content height, including the margins. */
  readonly viewSize: number
  /** Paginated: the width of one screen, the current screen and the chapter's screens (each with a blank one either side). */
  readonly size: number
  /** 'width' for horizontal pages, 'height' when vertical text is laid out in rows. */
  readonly sideProp: 'width' | 'height'
  readonly page: number
  readonly pages: number
  /** Paginated: the bottom margin's cell under each column; null when scrolled. */
  readonly feet: HTMLElement[] | null
  goTo(target: { index: number; anchor: () => number }): Promise<void>
}

/** The parts of foliate-js's `<foliate-view>` BookView uses. */
interface FoliateView extends HTMLElement {
  book: Book
  /** Set by foliate-js when the book's rendition is pre-paginated (PDF, fixed-layout EPUB). */
  readonly isFixedLayout: boolean
  renderer: Renderer
  lastLocation: Relocation | null
  open(book: BookSource): Promise<void>
  init(options: { lastLocation?: string; showTextStart?: boolean }): Promise<void>
  close(): void
  goTo(target: string | number): Promise<unknown>
  goToFraction(fraction: number): Promise<void>
  goLeft(): Promise<void>
  goRight(): Promise<void>
  next(distance?: number): Promise<void>
  prev(distance?: number): Promise<void>
  /** Where each section (spine item) starts, as a share of the book. */
  getSectionFractions(): number[]
  resolveNavigation(target: string): { index: number; anchor?: (doc: Document) => unknown } | undefined
  getCFI(index: number, range: Range): string
}

interface BookViewEvents {
  relocate(location: Relocation): void
  /** Key presses inside the book, which lives in iframes. */
  key(event: KeyboardEvent): void
  /** Mouse movement inside the book: the distance from the window top. */
  pointer(y: number): void
  /** A tap in the middle of the page (touch screens): show or hide the menu. */
  menu(): void
  /**
   * Presses inside the book, which lives in iframes (the main document never sees them).
   * True when the press closed a panel, so the click that follows it can be swallowed.
   */
  pointerDown(): boolean
  externalLink(href: string): void
  /** The reader selected text in the book (once the selection rests), or let go of it (null). Not in a fixed-layout book. */
  select?(selection: TextSelection | null): void
  /** A mark (see `setMarks`) was clicked or tapped; `rect` is its place in the window. */
  mark?(id: string, rect: DOMRect): void
  /** The chapter on screen has marks whose text isn't at their place; they aren't drawn. */
  marksMissing?(ids: string[]): void
}

/** How long a selection has to rest before the app is told of it. */
const SELECTION_REST_MS = 250
/** A mark's line, and how far from the text a finger or the mouse still hits it. */
const MARK_WIDTH_PX = 2
const MARK_SLACK_PX = 4

/** Footnote pop-ups: note headings (often just the note number) stay small. */
const NOTE_CSS = `
  h1, h2, h3, h4, h5, h6 {
    font-size: 1em !important;
    text-align: start !important;
    margin: 0 !important;
  }
  .title {
    margin: 0 0 0.4em !important;
  }
`
const NOTE_MARGIN_PX = 16
/** The pop-up's border, which box-sizing takes out of its height (see book-view.css). */
const NOTE_BORDER_PX = 2

/** Share of the book's width, at each side, that turns pages when clicked. */
const EDGE_CLICK = 0.2
const WHEEL_PAUSE_MS = 250
const LINE_PX = 60
/** Share of a column treated as rounding noise when counting the columns text fills. */
const COLUMN_EDGE_TOLERANCE = 0.01

const formatLang = (x?: LangMap) => (!x ? '' : typeof x === 'string' ? x : (Object.values(x)[0] ?? ''))

const formatAuthor = (author?: Contributor | Contributor[]) =>
  (Array.isArray(author) ? author : author ? [author] : [])
    .map(c => (typeof c === 'string' ? c : formatLang(c.name)))
    .filter(Boolean)
    .join(', ')

/** Where a frame's page is in the window. */
const frameOffset = (doc: Document) => {
  const frame = doc.defaultView?.frameElement?.getBoundingClientRect()
  return { x: frame?.left ?? 0, y: frame?.top ?? 0 }
}

/** A range's place in the window. */
const windowRect = (doc: Document, range: Range) => {
  const { x, y } = frameOffset(doc)
  const rect = range.getBoundingClientRect()
  return new DOMRect(rect.x + x, rect.y + y, rect.width, rect.height)
}

/** The range a resolved CFI leads to in its chapter; null when it leads nowhere. */
function rangeAt(anchor: ((doc: Document) => unknown) | undefined, doc: Document): Range | null {
  try {
    const at = anchor?.(doc)
    return at && typeof at === 'object' && 'startContainer' in at ? (at as Range) : null
  } catch {
    return null
  }
}

const isWebLink = (href: string) => /^https?:/i.test(href)

/** How a fixed-layout page scales to the window: to fit it whole, to its width, or by a factor. */
export type Zoom = 'fit-page' | 'fit-width' | number

/** How the app draws the book (see appearance.ts). */
export interface BookStyle {
  css: string
  /** The reader's line length in px: a paginated column longer than this splits into two. */
  lineWidth: number
}

interface OpenOptions {
  flow: Flow
  lastLocation?: string
  style: BookStyle
  /** Whether each column shows its page within the chapter ("5 / 18") in the bottom margin; it does unless this is false. */
  pageNumbers?: boolean
}

/** A book rendered by foliate-js, with the app's input handling attached. */
export class BookView {
  readonly view = document.createElement('foliate-view') as FoliateView
  #footnotes = new FootnoteHandler()
  #css = ''
  #lastWheel = 0
  /** The wheel's current spin scrolls an enlarged page, so it doesn't turn it too. */
  #wheelScrolls = false
  #lineWidth = 0
  #onResize = () => this.#fillWindow()
  /** A press that closed a panel swallows the click that follows it (like the scrim does). */
  #justClosedPanel = false
  /** Where the current touch on the page began; touches are read as taps (see touch.ts). */
  #touchStart: Touch | null = null
  /** Whether a finger's sideways swipe turns pages (foliate-js's own gesture). */
  #swipe = true
  /** Whether the bottom margin shows page numbers. */
  #pageNumbers = true
  /** The last press was a finger: the click the browser adds after a tap is then ignored. */
  #lastPressWasTouch = false

  /** Consumes the flag set by a panel-closing press. */
  #consumePanelClose() {
    const closed = this.#justClosedPanel
    this.#justClosedPanel = false
    return closed
  }

  /** Forwards a primary press, remembering whether it closed a panel. */
  #onPress(e: PointerEvent) {
    if (e.button !== 0) return
    this.#lastPressWasTouch = e.pointerType === 'touch'
    this.#justClosedPanel = this.events.pointerDown()
  }

  /** The footnote pop-up (laid out by book-view.css), shown over the page. */
  readonly #note = Object.assign(document.createElement('aside'), { className: 'book-view-footnote', hidden: true })

  private constructor(
    host: HTMLElement,
    private events: BookViewEvents,
  ) {
    host.classList.add('book-view')
    host.append(this.view, this.#note)
  }

  /** Opens `source` in `host`, which the book fills (see book-view.css). */
  static async open(host: HTMLElement, source: BookSource, options: OpenOptions, events: BookViewEvents): Promise<BookView> {
    const book = new BookView(host, events)
    try {
      await book.#open(source, options)
    } catch (e) {
      book.destroy()
      throw e
    }
    return book
  }

  get title() {
    return formatLang(this.view.book.metadata?.title)
  }

  get author() {
    return formatAuthor(this.view.book.metadata?.author)
  }

  get toc() {
    return this.view.book.toc ?? []
  }

  /** The pages as small pictures, for an app that shows them beside the book; null unless this is a PDF. */
  get thumbnails(): Thumbnails | null {
    return this.view.book.thumbnails ?? null
  }

  /** The current reading position (a CFI), if the book has been laid out. */
  get location() {
    return this.view.lastLocation?.cfi
  }

  /**
   * Whether this is a fixed-layout book (a PDF, or a pre-paginated EPUB):
   * its pages are whole, so the paginator's columns, flow and text styles do not
   * apply — see `zoom` instead.
   */
  get fixedLayout(): boolean {
    return this.view.isFixedLayout
  }

  /** How a fixed-layout page scales to the window (meaningful only when `fixedLayout`). */
  get zoom(): Zoom {
    const zoom = this.view.renderer?.getAttribute('zoom')
    if (zoom === 'fit-page' || zoom === 'fit-width') return zoom
    const factor = parseFloat(zoom ?? '')
    return Number.isFinite(factor) && factor > 0 ? factor : 'fit-page'
  }

  /** Scales a fixed-layout page as `zoom` says; a reflowable book ignores it. */
  setZoom(zoom: Zoom) {
    if (this.fixedLayout) this.view.renderer.setAttribute('zoom', String(zoom))
  }

  get flow(): Flow {
    // A fixed-layout book has no scrolled flow to offer.
    return !this.fixedLayout && this.view.renderer.getAttribute('flow') === 'scrolled' ? 'scrolled' : 'paginated'
  }

  set flow(flow: Flow) {
    if (this.fixedLayout) return
    this.view.renderer.setAttribute('flow', flow)
    this.#fillWindow()
  }

  /** Lays the text across the window: see columnLayout(). */
  #fillWindow() {
    // A fixed-layout renderer has no columns to lay out.
    if (this.fixedLayout) return
    const renderer = this.view.renderer
    // The book fills the window (its host does, up to safe areas), so the window is the paginator's box.
    const viewport = { width: innerWidth, height: innerHeight }
    const current = parseFloat(renderer.getAttribute('max-inline-size') ?? '') || undefined
    const { columns, maxInlineSize } = columnLayout(viewport, this.#lineWidth, this.flow, current)
    // Every change to these attributes re-lays the whole book out.
    const set = (name: string, value: string) => renderer.getAttribute(name) !== value && renderer.setAttribute(name, value)
    set('max-column-count', String(columns))
    set('max-inline-size', `${maxInlineSize}px`)
  }

  /**
   * Scrolls a line in scrolled mode, turns a page in paginated mode. An enlarged
   * fixed-layout page scrolls to its end first.
   */
  lineDown() {
    if (this.#scrollsFurther(1)) return this.view.renderer.scrollBy(0, LINE_PX)
    return this.view.next(this.#lineDistance())
  }

  lineUp() {
    if (this.#scrollsFurther(-1)) return this.view.renderer.scrollBy(0, -LINE_PX)
    return this.#scrollBack()
  }

  /** Goes a line or a page back. An enlarged fixed-layout page shows its end first, to be scrolled up from there. */
  async #scrollBack() {
    const from = this.location
    await this.view.prev(this.#lineDistance())
    const { renderer } = this.view
    if (this.fixedLayout && this.location !== from) renderer.scrollTop = renderer.scrollHeight
  }

  #lineDistance() {
    return this.flow === 'scrolled' ? LINE_PX : undefined
  }

  /** Whether more of an enlarged fixed-layout page lies below (1) or above (-1) what the window shows. */
  #scrollsFurther(direction: 1 | -1) {
    if (!this.fixedLayout) return false
    const { scrollTop, scrollHeight, clientHeight } = this.view.renderer
    // (A scroll position can be a fraction of a pixel short of the end.)
    return direction > 0 ? scrollTop + clientHeight < scrollHeight - 1 : scrollTop > 0
  }

  /** Turns page-turning swipes on or off; taps, keys and the wheel turn pages either way. */
  setSwipe(on: boolean) {
    this.#swipe = on
  }

  /**
   * Holds a finger's moves back from foliate-js's page swipe while swipes are
   * off: caught on the way down (capture), they never reach its listeners, so
   * the page stays put and the finger's lift snaps back to it.
   */
  #guardSwipe(target: HTMLElement | Document) {
    target.addEventListener('touchmove', e => !this.#swipe && e.stopImmediatePropagation(), { capture: true })
  }

  /** Restyles the book, keeping the reading position. An open note would keep the old style, so it closes. */
  setStyle({ css, lineWidth }: BookStyle) {
    this.hideFootnote()
    this.#css = css
    this.view.renderer.setStyles?.(css)
    this.#lineWidth = lineWidth
    this.#fillWindow()
  }

  goToChapterEdge(edge: 'start' | 'end') {
    const index = this.view.lastLocation?.section?.current
    if (index == null) return
    const anchor = edge === 'start' ? 0 : 1
    return this.view.renderer.goTo({ index, anchor: () => anchor })
  }

  /** A footnote is shown. */
  get footnoteOpen() {
    return !this.#note.hidden
  }

  hideFootnote() {
    this.#note.hidden = true
    this.#note.replaceChildren()
  }

  destroy() {
    removeEventListener('resize', this.#onResize)
    this.hideFootnote()
    this.view.close()
    this.view.book?.destroy?.()
    this.view.remove()
    this.#note.remove()
  }

  async #open(source: BookSource, { flow, lastLocation, style, pageNumbers = true }: OpenOptions) {
    const { view } = this
    this.#pageNumbers = pageNumbers
    await view.open(source)
    if (!this.fixedLayout) view.renderer.setAttribute('gap', PAGE_GAP)
    this.setStyle(style)
    this.flow = flow
    if (this.fixedLayout && !view.renderer.getAttribute('zoom')) this.setZoom('fit-page')
    addEventListener('resize', this.#onResize)

    view.addEventListener('relocate', e => {
      this.#showPageNumbers()
      this.events.relocate((e as CustomEvent<Relocation>).detail)
    })
    view.addEventListener('load', e => {
      const { doc } = (e as CustomEvent<{ doc: Document }>).detail
      markTextDivs(doc)
      this.#attachInput(doc)
    })
    // The chapter gets its overlayer right after this event.
    view.addEventListener('create-overlay', () => queueMicrotask(() => this.#drawMarks()))
    view.addEventListener('external-link', e => this.#onExternalLink(e as CustomEvent))
    view.addEventListener('link', e => {
      this.#footnotes.handle(view.book, e)?.catch((err: unknown) => {
        console.error(err)
        this.hideFootnote()
      })
    })
    // The page margins lie outside the book's iframes.
    view.addEventListener('wheel', e => this.#onWheel(e), { passive: true })
    this.#guardSwipe(view)
    this.#attachPresses(view, e => ({ x: e.clientX, y: e.clientY }))
    view.addEventListener('click', e => {
      if (this.#lastPressWasTouch || this.#consumePanelClose()) return
      this.#onEdgeClick(e.clientX)
    })
    this.#setUpFootnotes()

    // A saved location can stop resolving (the book changed, or foliate-js did); start over then.
    await view.init({ lastLocation, showTextStart: true }).catch(error => {
      if (!lastLocation) throw error
      return view.init({ showTextStart: true })
    })
  }

  /**
   * Paginated: "5 / 18" under each column, counting pages within the chapter,
   * unless the app turned the numbers off.
   * Vertical text gets none: there the bottom cells don't match its columns.
   */
  #showPageNumbers() {
    this.#chapterPage = null
    const renderer = this.view.renderer
    const { feet, page, pages } = renderer
    if (this.fixedLayout || !feet) return
    // The paginator lays vertical text out in rows ('height'); its bottom cells aren't columns.
    if (renderer.sideProp === 'height') return feet.forEach(foot => (foot.textContent = ''))
    const layout = { page, pages, columns: feet.length, textColumns: this.#textColumns(feet.length) }
    this.#chapterPage = chapterPage(layout)
    if (!this.#pageNumbers) return
    const labels = pageLabels(layout)
    feet.forEach((foot, i) => (foot.textContent = labels[i]))
  }

  #chapterPage: ChapterPage | null = null

  /**
   * The page within the chapter (paginated, horizontal text), as of the last
   * relocate: the first column's, whether or not the bottom margin shows it. Null
   * when scrolled, for vertical text, or on a blank edge screen.
   */
  get chapterPage(): ChapterPage | null {
    return this.#chapterPage
  }

  /** Where each top-level chapter of the contents starts, as a share of the book (for ticks on a progress bar). */
  chapterStarts(): number[] {
    const fractions = this.view.getSectionFractions()
    const starts = this.toc
      .map(item => (item.href ? this.view.resolveNavigation(item.href)?.index : undefined))
      .map(index => (index == null ? undefined : fractions[index]))
      .filter((f): f is number => f != null && f > 0 && f < 1)
    return [...new Set(starts)].sort((a, b) => a - b)
  }

  /** The last measurement, kept until the chapter or its layout changes. */
  #measured: { doc: Document; layout: string; columns: number | undefined } | null = null

  /**
   * How many columns of the chapter hold text, so a half-empty last spread
   * isn't counted as two pages. Measured the way paginator.expand() sizes
   * the chapter, in either text direction.
   */
  #textColumns(columns: number) {
    const renderer = this.view.renderer
    const doc = renderer.getContents()[0]?.doc
    if (!doc) return undefined
    const layout = `${renderer.pages}:${renderer.size}:${columns}`
    if (this.#measured?.doc === doc && this.#measured.layout === layout) return this.#measured.columns

    const text = doc.createRange()
    text.selectNodeContents(doc.body)
    const textRect = text.getBoundingClientRect()
    const rootRect = doc.documentElement.getBoundingClientRect()
    const start = renderer.getAttribute('dir') === 'rtl' ? rootRect.right - textRect.right : textRect.left - rootRect.left
    const textSize = start + textRect.width
    const columnPitch = renderer.size / columns
    // Text ending exactly on a column edge must not count the next column.
    const measured = textSize > 0 && columnPitch > 0 ? Math.ceil(textSize / columnPitch - COLUMN_EDGE_TOLERANCE) : undefined
    this.#measured = { doc, layout, columns: measured }
    return measured
  }

  #marks: Mark[] = []
  /** The marks drawn in the chapter on screen, and where. */
  #drawn = new Map<string, Range>()

  /**
   * Underlines places in the text, in the colour `--book-view-mark`, instead of
   * the ones given before. The text itself stays as it is, and with it every
   * CFI. A fixed-layout book shows none.
   */
  setMarks(marks: Mark[]) {
    this.#marks = marks
    this.#drawMarks()
  }

  /** Draws the marks of the chapter on screen, and tells of those whose text isn't there. */
  #drawMarks() {
    const { index, doc, overlayer } = this.view.renderer?.getContents()[0] ?? {}
    if (this.fixedLayout || index === undefined || !doc || !overlayer) return
    for (const id of this.#drawn.keys()) overlayer.remove(id)
    const { writingMode } = doc.defaultView!.getComputedStyle(doc.body)
    this.#drawn.clear()
    const missing: string[] = []
    for (const mark of this.#marks) {
      const place = this.view.resolveNavigation(mark.cfi)
      if (place?.index !== index) continue
      const range = rangeAt(place.anchor, doc)
      if (!range || !holds(range, mark)) {
        missing.push(mark.id)
        continue
      }
      this.#drawn.set(mark.id, range)
      overlayer.add(mark.id, range, Overlayer.underline, { color: 'var(--book-view-mark, currentColor)', width: MARK_WIDTH_PX, writingMode })
    }
    if (missing.length) this.events.marksMissing?.(missing)
  }

  /** Tells the app when a press is on a mark; false when it isn't. */
  #pressMark(doc: Document, e: MouseEvent) {
    if (!this.events.mark || this.view.renderer.getContents()[0]?.doc !== doc) return false
    for (const [id, range] of this.#drawn) {
      if (!isOn(range, e.clientX, e.clientY, MARK_SLACK_PX)) continue
      this.hideFootnote()
      this.events.mark(id, windowRect(doc, range))
      return true
    }
    return false
  }

  /** Lets go of the text the reader selected. */
  clearSelection() {
    for (const { doc } of this.view.renderer.getContents()) doc.getSelection()?.removeAllRanges()
  }

  /** Whether the app was last told of a selection, not of its end. */
  #selectionTold = false

  /** Tells the app that no text is selected any more, if it was. */
  #tellDeselected() {
    if (this.#selectionTold) this.events.select?.(null)
    this.#selectionTold = false
  }

  /** Tells the app of the text selected in a chapter, once the selection rests, and at once when it is gone. */
  #watchSelection(doc: Document) {
    if (!this.events.select || this.fixedLayout) return
    // The chapter before went with its selection, and says nothing of it.
    this.#tellDeselected()
    let timer: number | undefined
    const tell = () => {
      const selection = doc.getSelection()
      const contents = this.view.renderer.getContents()[0]
      const range = selection?.rangeCount && contents?.doc === doc ? trimRange(selection.getRangeAt(0)) : null
      if (!range) {
        // A chapter that is gone has nothing to say about the one on screen.
        if (contents?.doc === doc) this.#tellDeselected()
        return
      }
      this.#selectionTold = true
      this.events.select?.({ cfi: this.view.getCFI(contents.index, range), ...describeRange(range), rect: windowRect(doc, range) })
    }
    doc.addEventListener('selectionchange', () => {
      clearTimeout(timer)
      if (doc.getSelection()?.isCollapsed) tell()
      else timer = window.setTimeout(tell, SELECTION_REST_MS)
    })
  }

  #setUpFootnotes() {
    this.#footnotes.addEventListener('before-render', e => {
      const note = (e as CustomEvent<{ view: FoliateView }>).detail.view
      note.addEventListener('link', ev => {
        ev.preventDefault()
        this.hideFootnote()
        this.view.goTo((ev as CustomEvent<{ href: string }>).detail.href)
      })
      note.addEventListener('external-link', ev => this.#onExternalLink(ev as CustomEvent))
      note.addEventListener('load', ev => {
        const { doc } = (ev as CustomEvent<{ doc: Document }>).detail
        markTextDivs(doc)
        doc.addEventListener('keydown', k => this.events.key(k))
        doc.addEventListener('pointerdown', () => void this.events.pointerDown())
        suppressContextMenu(doc)
      })
      // The renderer re-lays the note out (and relocates) whenever it reflows;
      // fit the pop-up to it. CSS max-height caps long notes, which then scroll.
      note.addEventListener('relocate', () => {
        this.#note.style.height = `${Math.ceil(note.renderer.viewSize) + NOTE_BORDER_PX}px`
      })
      note.renderer.setAttribute('flow', 'scrolled')
      note.renderer.setAttribute('margin', `${NOTE_MARGIN_PX}px`)
      note.renderer.setAttribute('gap', '6%')
      note.renderer.setStyles?.(this.#css + NOTE_CSS)
      // Lay the note out off-screen so it has a size before it is shown.
      this.#note.style.visibility = 'hidden'
      this.#note.style.height = ''
      this.#note.hidden = false
      this.#note.replaceChildren(note)
    })
    this.#footnotes.addEventListener('render', () => {
      this.#note.style.visibility = ''
    })
  }

  #onExternalLink(e: CustomEvent<{ href_: string }>) {
    e.preventDefault()
    if (isWebLink(e.detail.href_)) this.events.externalLink(e.detail.href_)
  }

  #attachInput(doc: Document) {
    const toWindow = (ev: MouseEvent) => {
      const { x, y } = frameOffset(doc)
      return { x: x + ev.clientX, y: y + ev.clientY }
    }
    doc.addEventListener('keydown', ev => this.events.key(ev))
    doc.addEventListener('wheel', ev => this.#onWheel(ev), { passive: true })
    this.#guardSwipe(doc)
    // Mouse only: a tap's emulated mouse events would hide the menu it just showed.
    doc.addEventListener('pointermove', ev => ev.pointerType === 'mouse' && this.events.pointer(toWindow(ev).y))
    // A press on a link follows it, and one that ends a selection keeps it.
    const onLinkOrSelection = (ev: MouseEvent) => !!(ev.target as Element).closest?.('a[href]') || !!doc.getSelection()?.toString()
    // A tap on a mark is the app's; on a link or with text selected it does what it always did.
    this.#attachPresses(doc, toWindow, ev => onLinkOrSelection(ev) || this.#pressMark(doc, ev))
    this.#watchSelection(doc)
    suppressContextMenu(doc)
    doc.addEventListener('click', ev => {
      if (this.#lastPressWasTouch || this.#consumePanelClose()) return
      if (ev.defaultPrevented || onLinkOrSelection(ev) || this.#pressMark(doc, ev)) return
      this.hideFootnote()
      this.#onEdgeClick(toWindow(ev).x)
    })
  }

  /**
   * Presses on the page margins (`target` = the view) or on a page (`target`
   * = its document; `toWindow` maps its coordinates): forwarded to the app,
   * and a finger's tap (not one that closed a panel, nor an `ignored` one)
   * turns the page or shows the menu.
   */
  #attachPresses(
    target: HTMLElement | Document,
    toWindow: (e: MouseEvent) => { x: number; y: number },
    ignored: (e: MouseEvent) => boolean = () => false,
  ) {
    // (A view and a document type their listeners apart; both get PointerEvents here.)
    target.addEventListener('pointerdown', ev => {
      const e = ev as PointerEvent
      this.#onPress(e)
      this.#touchStart = e.pointerType === 'touch' ? { ...toWindow(e), time: e.timeStamp } : null
    })
    target.addEventListener('pointerup', ev => {
      const e = ev as PointerEvent
      const start = this.#touchStart
      this.#touchStart = null
      if (e.pointerType !== 'touch' || !start) return
      const end = { ...toWindow(e), time: e.timeStamp }
      if (!isTap(start, end)) {
        // Not a tap: on a fixed-layout page a sideways swipe is the page turn
        // (the paginator swipes its own pages; the FXL renderer does not).
        if (this.fixedLayout && this.#swipe && !this.#consumePanelClose() && !ignored(e)) this.#onSwipe(start, end)
        return
      }
      if (this.#consumePanelClose() || ignored(e)) return
      this.hideFootnote()
      this.#onTap(end.x)
    })
  }

  /** A finger's sideways swipe on a fixed-layout page: left goes forward, right back. */
  #onSwipe(start: Touch, end: Touch) {
    const direction = swipeDirection(start, end)
    if (direction === 'next') void this.view.goRight()
    else if (direction === 'prev') void this.view.goLeft()
  }

  /** `x` in the window as a place in the book, which may have something beside it (a page strip). */
  #inBook(x: number) {
    const { left, width } = this.view.getBoundingClientRect()
    return { x: x - left, width }
  }

  /** A finger's tap: the sides turn pages (paginated), the middle shows the menu. */
  #onTap(windowX: number) {
    const { x, width } = this.#inBook(windowX)
    const zone = tapZone(x, width)
    if (zone === 'menu') this.events.menu()
    else if (this.flow === 'paginated') void (zone === 'prev' ? this.view.goLeft() : this.view.goRight())
  }

  #onEdgeClick(windowX: number) {
    if (this.flow !== 'paginated') return
    const { x, width } = this.#inBook(windowX)
    if (x < width * EDGE_CLICK) this.view.goLeft()
    else if (x > width * (1 - EDGE_CLICK)) this.view.goRight()
  }

  #onWheel(e: WheelEvent) {
    if (this.flow !== 'paginated' || e.deltaY === 0) return
    const now = performance.now()
    if (this.#scrollsFurther(e.deltaY > 0 ? 1 : -1)) {
      // The browser scrolls the page.
      this.#lastWheel = now
      this.#wheelScrolls = true
      return
    }
    if (now - this.#lastWheel < WHEEL_PAUSE_MS) {
      // Reaching the page's end doesn't turn it until the wheel has rested.
      if (this.#wheelScrolls) this.#lastWheel = now
      return
    }
    this.#wheelScrolls = false
    this.#lastWheel = now
    if (e.deltaY > 0) this.view.next()
    else void this.#scrollBack()
  }
}
