/** Text the reader selected in the book. */
export interface TextSelection {
  /** Where the text is, as a range. */
  cfi: string
  text: string
  /** The text right before and after it in the chapter, to know the place by. */
  before: string
  after: string
  /** Whether it starts and ends in the same paragraph. */
  oneParagraph: boolean
  /** Its place in the window. */
  rect: DOMRect
}

/** A place in the book to underline. */
export interface Mark {
  id: string
  /** The range's CFI, as a `TextSelection` gave it. */
  cfi: string
  /** The text that has to be there: elsewhere the mark isn't drawn. */
  text: string
}

/** How much text on each side a place is known by. */
const CONTEXT = 40

const BLOCK = 'p, div, li, dt, dd, td, th, h1, h2, h3, h4, h5, h6, blockquote, pre, figcaption, section, article, body'

/** The paragraph, or the like, a node is in. */
const blockOf = (node: Node) => (node.nodeType === 1 ? (node as Element) : node.parentElement)?.closest(BLOCK)

/** `range` without the white space at its ends (a double click takes the space after the word along); null when nothing is left. */
export function trimRange(range: Range): Range | null {
  const doc = range.startContainer.ownerDocument!
  const root = range.commonAncestorContainer
  // A walker doesn't visit its root, which is the text itself when the range is inside one.
  const nodes: Text[] = []
  if (root.nodeType === 3 || root.nodeType === 4) nodes.push(root as Text)
  else {
    const walker = doc.createTreeWalker(root, 4 | 8 /* NodeFilter.SHOW_TEXT and SHOW_CDATA_SECTION */)
    while (walker.nextNode()) if (range.intersectsNode(walker.currentNode)) nodes.push(walker.currentNode as Text)
  }
  let start: [Text, number] | undefined
  let end: [Text, number] | undefined
  for (const node of nodes) {
    const from = node === range.startContainer ? range.startOffset : 0
    const to = node === range.endContainer ? range.endOffset : node.length
    const text = node.data.slice(from, to)
    if (!text.trim()) continue
    start ??= [node, from + text.length - text.trimStart().length]
    end = [node, from + text.trimEnd().length]
  }
  if (!start || !end) return null
  const trimmed = doc.createRange()
  trimmed.setStart(...start)
  trimmed.setEnd(...end)
  return trimmed
}

/** The text of a range and right around it. */
export function describeRange(range: Range): Pick<TextSelection, 'text' | 'before' | 'after' | 'oneParagraph'> {
  const body = range.startContainer.ownerDocument!.body
  const before = range.cloneRange()
  before.setStart(body, 0)
  before.setEnd(range.startContainer, range.startOffset)
  const after = range.cloneRange()
  after.setEnd(body, body.childNodes.length)
  after.setStart(range.endContainer, range.endOffset)
  return {
    text: range.toString(),
    before: before.toString().slice(-CONTEXT),
    after: after.toString().slice(0, CONTEXT),
    oneParagraph: blockOf(range.startContainer) === blockOf(range.endContainer),
  }
}

/** Whether a mark's text is what `range` holds. */
export const holds = (range: Range, mark: Mark) => range.toString() === mark.text

/** Whether a point is on one of a range's lines, or nearer than `slack`. */
export const isOn = (range: Range, x: number, y: number, slack: number) =>
  [...range.getClientRects()].some(r => x >= r.left - slack && x <= r.right + slack && y >= r.top - slack && y <= r.bottom + slack)
