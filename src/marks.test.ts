// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { describeRange, holds, isOn, trimRange } from './marks'

/** A range from `start` in the first text to `end` in the second one, each found by a selector. */
function range(html: string, [from, start]: [string, number], [to, end]: [string, number]) {
  document.body.innerHTML = html
  const range = document.createRange()
  range.setStart(document.querySelector(from)!.firstChild!, start)
  range.setEnd(document.querySelector(to)!.firstChild!, end)
  return range
}

it('leaves out the white space at the ends', () => {
  const trimmed = trimRange(range('<p>one two three</p>', ['p', 3], ['p', 8]))!
  expect([trimmed.toString(), trimmed.startOffset, trimmed.endOffset]).toEqual(['two', 4, 7])
})

it('ends in the word when the selection reaches the start of the next paragraph', () => {
  const trimmed = trimRange(range('<p id="a">one two</p>\n<p id="b">three</p>', ['#a', 4], ['#b', 0]))!
  expect(trimmed.toString()).toBe('two')
  expect(describeRange(trimmed).oneParagraph).toBe(true)
})

it('is nothing when only white space is selected', () => {
  expect(trimRange(range('<p>one   two</p>', ['p', 3], ['p', 6]))).toBeNull()
})

it('tells the text around, across tags and paragraphs', () => {
  const described = describeRange(range('<p>Before it. </p><p>A <i>wrnog</i> word.</p>', ['i', 0], ['i', 5]))
  expect(described).toEqual({ text: 'wrnog', before: 'Before it. A ', after: ' word.', oneParagraph: true })
})

it('knows a selection over two paragraphs', () => {
  expect(describeRange(range('<p id="a">one</p><p id="b">two</p>', ['#a', 0], ['#b', 3])).oneParagraph).toBe(false)
})

it('takes a mark only where its text is', () => {
  const word = range('<p>one two</p>', ['p', 4], ['p', 7])
  expect(holds(word, { id: 'x', cfi: '', text: 'two' })).toBe(true)
  expect(holds(word, { id: 'x', cfi: '', text: 'tow' })).toBe(false)
})

it('hits any line of a range, and a little around it', () => {
  // jsdom's ranges have no geometry.
  const lines = { getClientRects: () => [new DOMRect(80, 10, 20, 20), new DOMRect(0, 40, 30, 20)] } as unknown as Range
  expect(isOn(lines, 90, 20, 4)).toBe(true)
  expect(isOn(lines, 10, 63, 4)).toBe(true)
  expect(isOn(lines, 50, 30, 4)).toBe(false)
})

it('finds the text of a CDATA section', () => {
  const doc = new DOMParser().parseFromString('<html xmlns="http://www.w3.org/1999/xhtml"><body><p><![CDATA[ word ]]></p></body></html>', 'application/xhtml+xml')
  const range = doc.createRange()
  range.selectNodeContents(doc.querySelector('p')!)
  expect(trimRange(range)?.toString()).toBe('word')
  range.selectNodeContents(doc.querySelector('p')!.firstChild!)
  expect(trimRange(range)?.toString()).toBe('word')
})
