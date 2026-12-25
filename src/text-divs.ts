/** Marks the divs `markTextDivs` found, for the book's stylesheet (see `bookCss`). */
export const TEXT_DIV = 'data-reader-text'

const BLOCKS =
  'address, article, aside, blockquote, center, div, dl, figure, footer, form, h1, h2, h3, h4, h5, h6, ' +
  'header, hr, main, nav, ol, p, pre, section, table, ul'

/**
 * Marks the divs that hold the text itself: some books (converted FB2, mostly) have
 * a div for every paragraph, and those get the reader's line spacing and hyphenation
 * like any paragraph. A div around other blocks or only a picture stays as the book
 * made it, and so does one inside a heading, a table or code.
 *
 * Done once as a section loads: the same choice in CSS, with `:has()`, takes seconds
 * in a section of many thousand divs.
 */
export function markTextDivs(doc: Document) {
  for (const div of doc.querySelectorAll('div')) {
    if (div.querySelector(BLOCKS) || !div.textContent?.trim()) continue
    if (div.closest('h1, h2, h3, h4, h5, h6, pre, table')) continue
    div.setAttribute(TEXT_DIV, '')
  }
}
