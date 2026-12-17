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
  rendition?: { layout?: string; spread?: string }
  metadata: { title?: string; author?: string }
  toc?: { label: string; href?: string }[]
  sections: unknown[]
  resolveHref?: (href: string) => Promise<{ index: number } | null> | { index: number } | null
  splitTOCHref?: (href?: string) => Promise<[number, null] | []>
  destroy?: () => void
}

/** Opens the sample PDF through foliate-js's makePDF. */
const openSample = async (): Promise<PdfBook> =>
  (await makePDF(sample())) as unknown as PdfBook

/** A PDF of two blank pages with these contents entries (the body of each entry's dictionary, after its title). */
const withOutline = (...entries: string[]) => {
  const items = entries.map((entry, i) => {
    const next = i < entries.length - 1 ? `/Next ${i + 6} 0 R` : ''
    const prev = i ? `/Prev ${i + 4} 0 R` : ''
    return `<< /Title (Entry ${i + 1}) /Parent 4 0 R ${prev} ${next} ${entry} >>`
  })
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /Outlines 4 0 R >>',
    `<< /Type /Pages /Kids [3 0 R ${items.length + 5} 0 R] /Count 2 /MediaBox [0 0 100 100] >>`,
    '<< /Type /Page /Parent 2 0 R >>',
    `<< /Type /Outlines /First 5 0 R /Last ${items.length + 4} 0 R >>`,
    ...items,
    '<< /Type /Page /Parent 2 0 R >>',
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
    const book = (await makePDF(
      withOutline(
        '', // a heading
        '/A << /S /URI /URI (https://example.com) >>',
        '/Dest (nobody-defined-this)',
        '/Dest [3 0 R /Fit]',
        '/Dest [1 /Fit]', // the page's number instead of the page
        '/Dest [9 /Fit]', // past the last page
      ),
    )) as unknown as PdfBook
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

  it('a page position is the fake CFI of its index, and round-trips', () => {
    for (const index of [0, 1, 2]) {
      const cfi = CFI.fake.fromIndex(index)
      const parts = CFI.parse(cfi)
      expect(CFI.fake.toIndex((parts.parent ?? parts).shift())).toBe(index)
    }
  })
})
