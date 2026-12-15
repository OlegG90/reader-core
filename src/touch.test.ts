import { describe, expect, it } from 'vitest'
import { isTap, swipeDirection, tapZone } from './touch'

describe('touch', () => {
  it('tells taps from swipes and long presses', () => {
    const start = { x: 100, y: 100, time: 0 }
    expect(isTap(start, { x: 104, y: 97, time: 150 })).toBe(true)
    expect(isTap(start, { x: 160, y: 100, time: 150 })).toBe(false)
    expect(isTap(start, { x: 100, y: 100, time: 900 })).toBe(false)
  })

  it('tells a sideways swipe from a tap, a vertical pan and a slow drag', () => {
    const start = { x: 200, y: 200, time: 0 }
    expect(swipeDirection(start, { x: 120, y: 210, time: 200 })).toBe('next')
    expect(swipeDirection(start, { x: 285, y: 195, time: 200 })).toBe('prev')
    // Too short, too vertical, or too slow to be a page turn.
    expect(swipeDirection(start, { x: 180, y: 200, time: 200 })).toBeNull()
    expect(swipeDirection(start, { x: 130, y: 270, time: 200 })).toBeNull()
    expect(swipeDirection(start, { x: 120, y: 210, time: 900 })).toBeNull()
  })

  it('splits the page into thirds', () => {
    expect(tapZone(10, 400)).toBe('prev')
    expect(tapZone(200, 400)).toBe('menu')
    expect(tapZone(390, 400)).toBe('next')
  })
})
