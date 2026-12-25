// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { TEXT_DIV, markTextDivs } from './text-divs'

const marked = (body: string) => {
  const doc = new DOMParser().parseFromString(`<html xmlns="http://www.w3.org/1999/xhtml"><body>${body}</body></html>`, 'application/xhtml+xml')
  markTextDivs(doc)
  return [...doc.querySelectorAll(`[${TEXT_DIV}]`)].map(div => div.id)
}

describe('markTextDivs', () => {
  it('marks divs that hold text, with inline elements and pictures in it', () => {
    expect(marked('<div id="a">Some <i>text</i><br/>and more</div><div id="b">A <img src="x.png"/> sign</div>')).toEqual(['a', 'b'])
  })

  it('leaves divs around blocks alone, but not the text inside', () => {
    expect(marked('<div id="outer"><div id="text">Text</div><p>A paragraph</p></div><div id="title"><h2>Title</h2></div>')).toEqual(['text'])
  })

  it('leaves out divs with only a picture or nothing', () => {
    expect(marked('<div id="cover"><img src="cover.jpg"/></div><div id="svg"> <svg xmlns="http://www.w3.org/2000/svg"/> </div><div id="empty"/>')).toEqual([])
  })

  it('leaves out headings, tables and code', () => {
    expect(marked('<h1><div id="h">Title</div></h1><table><tr><td><div id="cell">Cell</div></td></tr></table><pre><div id="code">x = 1</div></pre>')).toEqual([])
  })
})
