// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { pdfjsAssets } from './vite-pdfjs.mjs'

interface Emitted { type: string; fileName: string; source: Buffer }

/** Runs the plugin's build hook with a capturing emitFile, as Rollup would. */
function emittedAssets(): Emitted[] {
  const emitted: Emitted[] = []
  const plugin = pdfjsAssets()
  plugin.buildStart.call({ emitFile: (file: Emitted) => void emitted.push(file) })
  return emitted
}

describe('pdfjsAssets', () => {
  it('emits the worker, the layer CSS, the cmaps and the standard fonts', () => {
    const names = emittedAssets().map(f => f.fileName)
    expect(names).toContain('pdfjs/pdf.worker.mjs')
    expect(names).toContain('pdfjs/text_layer_builder.css')
    expect(names).toContain('pdfjs/annotation_layer_builder.css')
    expect(names.some(n => n.startsWith('pdfjs/cmaps/') && n.endsWith('.bcmap'))).toBe(true)
    expect(names.some(n => n.startsWith('pdfjs/standard_fonts/'))).toBe(true)
  })

  it('leaves out the bundled pdf.mjs and the source maps', () => {
    const names = emittedAssets().map(f => f.fileName)
    expect(names).not.toContain('pdfjs/pdf.mjs')
    expect(names.some(n => n.endsWith('.map'))).toBe(false)
  })

  it('emits real bytes, not placeholders', () => {
    const worker = emittedAssets().find(f => f.fileName === 'pdfjs/pdf.worker.mjs')
    expect(worker?.source.length).toBeGreaterThan(100_000)
  })
})
