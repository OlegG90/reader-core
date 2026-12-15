// @vitest-environment jsdom
/// <reference types="node" />
// The File here is jsdom's own, on purpose: pdf.js checks `instanceof ArrayBuffer`
// and a Node-realm Blob's buffer fails that check (the app's File is the page's).
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { beforeAll, describe, expect, it, vi } from 'vitest'

// Guards the PDF requirements that rely on the vendored foliate-js parser and
// pdf.js: metadata, the outline, and a page's place as a fake CFI (the FXL
// renderer reports no range, so foliate-js builds the position from the
// section index alone — see view.js getCFI).

/** The parts of the book makePDF builds that these tests rely on (foliate-js infers only part of it). */
interface PdfBook {
  rendition?: { layout?: string }
  metadata: { title?: string; author?: string }
  toc?: { label: string; href?: string }[]
  sections: unknown[]
  resolveHref?: (href: string) => Promise<{ index: number }>
  splitTOCHref?: (href: string) => Promise<[number, null]>
  destroy?: () => void
}

/** Opens the sample PDF through foliate-js's makePDF. */
const openSample = async (): Promise<PdfBook> =>
  (await makePDF(sample())) as unknown as PdfBook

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

  it('a page position is the fake CFI of its index, and round-trips', () => {
    for (const index of [0, 1, 2]) {
      const cfi = CFI.fake.fromIndex(index)
      const parts = CFI.parse(cfi)
      expect(CFI.fake.toIndex((parts.parent ?? parts).shift())).toBe(index)
    }
  })
})
