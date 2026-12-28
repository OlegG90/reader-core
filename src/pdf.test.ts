// @vitest-environment jsdom
/// <reference types="node" />
// The File here is jsdom's own, on purpose: pdf.js checks `instanceof ArrayBuffer`
// and a Node-realm Blob's buffer fails that check (the app's File is the page's).
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Thumbnails } from './book-view'

// Guards the PDF requirements that rely on the vendored foliate-js parser and
// pdf.js: metadata, the outline, and a page's place as a fake CFI (the FXL
// renderer reports no range, so foliate-js builds the position from the
// section index alone — see view.js getCFI).

/** The parts of the book makePDF builds that these tests rely on (foliate-js infers only part of it). */
interface PdfBook {
  rendition?: { layout?: string; spread?: string }
  metadata: { title?: string; author?: string }
  toc?: { label: string; href?: string }[]
  sections: { load(): Promise<{ release(): void }>; unload(): void }[]
  thumbnails: Thumbnails
  resolveHref?: (href: string) => Promise<{ index: number } | null> | { index: number } | null
  splitTOCHref?: (href?: string) => Promise<[number, null] | []>
  destroy?: () => void
}

/** Opens a PDF (the sample, unless given another) through foliate-js's makePDF. */
const openSample = async (file = sample()): Promise<PdfBook> =>
  (await makePDF(file)) as unknown as PdfBook

/** A PDF of two blank pages with these contents entries (the body of each entry's dictionary, after its title). */
const withOutline = (...entries: string[]) => {
  const items = entries.map((entry, i) => {
    const next = i < entries.length - 1 ? `/Next ${i + 7} 0 R` : ''
    const prev = i ? `/Prev ${i + 5} 0 R` : ''
    return `<< /Title (Entry ${i + 1}) /Parent 5 0 R ${prev} ${next} ${entry} >>`
  })
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /Outlines 5 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 100 100] >>',
    '<< /Type /Page /Parent 2 0 R >>',
    '<< /Type /Page /Parent 2 0 R >>',
    `<< /Type /Outlines /First 6 0 R /Last ${items.length + 5} 0 R >>`,
    ...items,
  ]
  let text = '%PDF-1.4\n'
  const offsets = objects.map((body, i) => {
    const offset = text.length
    text += `${i + 1} 0 obj\n${body}\nendobj\n`
    return offset
  })
  const rows = offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`)
  const size = objects.length + 1
  const xref = `xref\n0 ${size}\n0000000000 65535 f \n${rows.join('')}`
  return new File([`${text}${xref}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${text.length}\n%%EOF\n`], 'outline.pdf')
}

let makePDF: typeof import('./vendor/foliate-js/pdf.js').makePDF
let CFI: typeof import('./vendor/foliate-js/epubcfi.js')

const pdfjsDir = resolve(import.meta.dirname, 'vendor/foliate-js/vendor/pdfjs')

beforeAll(async () => {
  // jsdom has no object URLs; pdf.js creates them for its page documents.
  URL.createObjectURL = () => 'blob:stub'
  // pdf.js builds a DOMMatrix at import; jsdom has one on window but the test global does not.
  // Minimal DOMMatrix for pdf.js: it constructs one at import and chains
  // multiply/translate/scale while rendering. These tests never render a page
  // (canvas), so identity, copying and the multiply family are all it touches.
  class DOMMatrix {
    a = 1; b = 0; c = 0; d = 1; e = 0; f = 0
    constructor(init?: DOMMatrix | number[]) {
      if (Array.isArray(init)) [this.a, this.b, this.c, this.d, this.e, this.f] = init
      else if (init) Object.assign(this, { a: init.a, b: init.b, c: init.c, d: init.d, e: init.e, f: init.f })
    }
    multiplySelf(o: DOMMatrix) {
      const { a, b, c, d, e, f } = this
      this.a = a * o.a + c * o.b; this.b = b * o.a + d * o.b
      this.c = a * o.c + c * o.d; this.d = b * o.c + d * o.d
      this.e = a * o.e + c * o.f + e; this.f = b * o.e + d * o.f + f
      return this
    }
    preMultiplySelf(o: DOMMatrix) { const copy = new DOMMatrix(o); return copy.multiplySelf(this), Object.assign(this, copy), this }
    translate(x: number, y: number) { return this.multiplySelf(new DOMMatrix([1, 0, 0, 1, x, y])) }
    scale(x: number, y = x) { return this.multiplySelf(new DOMMatrix([x, 0, 0, y, 0, 0])) }
    invertSelf() {
      const { a, b, c, d, e, f } = this
      const det = a * d - b * c
      if (!det) throw new Error('DOMMatrix: not invertible')
      this.a = d / det; this.b = -b / det; this.c = -c / det; this.d = a / det
      this.e = (c * f - d * e) / det; this.f = (b * e - a * f) / det
      return this
    }
  }
  vi.stubGlobal('DOMMatrix', DOMMatrix)
  // pdf.js fetches its layer CSS, cmaps and fonts from `/pdfjs/` (the app's
  // Vite plugin serves that folder); here the vendored folder itself answers.
  vi.stubGlobal('fetch', async (url: string) => {
    const rel = String(url).replace(/^.*\/pdfjs\//, '')
    return new Response(readFileSync(resolve(pdfjsDir, rel)))
  })
  const pdf = await import('./vendor/foliate-js/pdf.js')
  makePDF = pdf.makePDF
  // No Web Worker in jsdom: point pdf.js at the vendored worker by file URL so
  // its fake-worker fallback can load it.
  const pdfjsLib = (globalThis as unknown as { pdfjsLib: { GlobalWorkerOptions: { workerSrc: string } } }).pdfjsLib
  pdfjsLib.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve(pdfjsDir, 'pdf.worker.mjs')).href
  CFI = await import('./vendor/foliate-js/epubcfi.js')
})

const sample = () =>
  new File([new Uint8Array(readFileSync(resolve(import.meta.dirname, '../samples/alice-in-wonderland.pdf')))], 'alice-in-wonderland.pdf')

describe('PDF', () => {
  it('reads metadata, outline and page count, as a pre-paginated book', async () => {
    const book = await openSample()
    expect(book.rendition?.layout).toBe('pre-paginated')
    expect(book.rendition?.spread).toBe('none')
    expect(book.metadata.title).toBe('Alice in Wonderland - sample')
    expect(book.metadata.author).toBe('Lewis Carroll')
    expect(book.sections).toHaveLength(3)
    expect(book.toc?.map(item => item.label)).toEqual(['Chapter One', 'Chapter Two', 'Chapter Three'])
    book.destroy?.()
  })

  it('resolves a TOC destination to its page index', async () => {
    const book = await openSample()
    const chapterTwo = book.toc?.[1]
    expect(chapterTwo?.href).toBeTruthy()
    expect(await book.resolveHref?.(chapterTwo!.href!)).toEqual({ index: 1 })
    expect(await book.splitTOCHref?.(chapterTwo!.href!)).toEqual([1, null])
    book.destroy?.()
  })

  it('opens a book whose contents have entries that lead nowhere', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const book = await openSample(
      withOutline(
        '', // a heading
        '/A << /S /URI /URI (https://example.com) >>',
        '/Dest (nobody-defined-this)',
        '/Dest [3 0 R /Fit]',
        '/Dest [1 /Fit]', // the page's number instead of the page
        '/Dest [9 /Fit]', // past the last page
      ),
    )
    const toc = book.toc ?? []
    expect(toc.map(item => item.label)).toEqual(['Entry 1', 'Entry 2', 'Entry 3', 'Entry 4', 'Entry 5', 'Entry 6'])
    expect(toc.slice(0, 2).map(item => item.href)).toEqual([undefined, undefined])
    // This is how foliate-js reads the contents as it opens the book.
    const { TOCProgress } = await import('./vendor/foliate-js/progress.js')
    const progress = new TOCProgress()
    await progress.init({ toc, ids: [0, 1], splitHref: book.splitTOCHref, getFragment: () => null })
    expect(progress.getProgress(0, null)?.label).toBe('Entry 4')
    expect(progress.getProgress(1, null)?.label).toBe('Entry 5')
    expect(book.resolveHref?.(toc[2].href!)).toBeNull()
    expect(book.resolveHref?.(toc[5].href!)).toBeNull()
    book.destroy?.()
  })

  it('resolves a contents entry at once after the book opened', async () => {
    // BookView.chapterStarts() reads the index without waiting.
    const book = await openSample()
    const href = book.toc![1].href!
    await book.splitTOCHref?.(href)
    expect(book.resolveHref?.(href)).toEqual({ index: 1 })
    book.destroy?.()
  })

  describe('thumbnails', () => {
    // jsdom has no canvas, so the drawing itself is stubbed: what is left is the size,
    // stopping a drawing, and letting go of the page.
    interface Page {
      render(options: { viewport: { width: number } }): { promise: Promise<void>; cancel(): void }
      cleanup(): boolean
    }
    interface PdfjsLib {
      getDocument(options: unknown): { promise: Promise<{ getPage(number: number): Promise<Page> }> }
    }

    /** The sample, with the drawing of its page `index` stubbed: it takes as long as `drawn`. */
    const openStubbed = async (index: number, drawn = Promise.resolve()) => {
      const getDocument = vi.spyOn((globalThis as unknown as { pdfjsLib: PdfjsLib }).pdfjsLib, 'getDocument')
      const book = await openSample()
      const pdf = await getDocument.mock.results[0].value.promise
      const page: Page = await pdf.getPage(index + 1)
      const cancel = vi.fn()
      const render = vi.spyOn(page, 'render').mockReturnValue({ promise: drawn, cancel })
      const cleanup = vi.spyOn(page, 'cleanup')
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
      return { book, render, cancel, cleanup }
    }

    afterEach(() => void vi.restoreAllMocks())

    it('draws a page as wide as asked, then lets go of it', async () => {
      vi.stubGlobal('devicePixelRatio', 2)
      const { book, render, cleanup } = await openStubbed(1)
      expect(book.thumbnails.count).toBe(3)
      const canvas = await book.thumbnails.draw(1, 120)
      expect(canvas.style.width).toBe('120px')
      expect(canvas.width).toBe(240)
      expect(render.mock.calls[0][0].viewport.width).toBeCloseTo(240)
      expect(cleanup).toHaveBeenCalledOnce()
      vi.stubGlobal('devicePixelRatio', 1)
      book.destroy?.()
    })

    it('leaves a page that is also on screen to the renderer', async () => {
      const { book, cleanup } = await openStubbed(0)
      await book.sections[0].load()
      await book.thumbnails.draw(0, 120)
      expect(cleanup).not.toHaveBeenCalled()
      book.destroy?.()
    })

    it('stops a drawing with the reason of its signal', async () => {
      let fail = (_: Error) => {}
      const drawing = new Promise<void>((_, reject) => (fail = reject))
      const { book, render, cancel, cleanup } = await openStubbed(1, drawing)
      cancel.mockImplementation(() => fail(new Error('cancelled by pdf.js')))
      const abort = new AbortController()
      const drawn = book.thumbnails.draw(1, 120, abort.signal)
      await vi.waitFor(() => expect(render).toHaveBeenCalled())
      abort.abort(new Error('scrolled away'))
      await expect(drawn).rejects.toThrow('scrolled away')
      expect(cleanup).toHaveBeenCalledOnce()
      await expect(book.thumbnails.draw(1, 120, abort.signal)).rejects.toThrow('scrolled away')
      expect(render).toHaveBeenCalledOnce()
      book.destroy?.()
    })
  })

  it('a page position is the fake CFI of its index, and round-trips', () => {
    for (const index of [0, 1, 2]) {
      const cfi = CFI.fake.fromIndex(index)
      const parts = CFI.parse(cfi)
      expect(CFI.fake.toIndex((parts.parent ?? parts).shift())).toBe(index)
    }
  })
})
