/** Where a touch landed and when (ms). */
export interface Touch {
  x: number
  y: number
  time: number
}

/** A finger that moved further than this (px) swiped rather than tapped. */
const TAP_SLOP_PX = 10
/** A press held longer than this (ms) is not a tap (it may be selecting text). */
const TAP_MAX_MS = 400

/** Whether a touch from `start` to `end` was a tap, not a swipe or a long press. */
export function isTap(start: Touch, end: Touch): boolean {
  return Math.hypot(end.x - start.x, end.y - start.y) <= TAP_SLOP_PX && end.time - start.time <= TAP_MAX_MS
}

/** A sideways move shorter than this (px) is a tap or a pan, not a page-turning swipe. */
const SWIPE_MIN_PX = 48
/** A swipe held longer than this (ms) is a pan, not a page turn. */
const SWIPE_MAX_MS = 600
/** How much further sideways than up-or-down a swipe must travel, so a mostly vertical pan never turns a page. */
const SWIPE_DOMINANCE = 1.5

/**
 * Whether a touch from `start` to `end` was a sideways swipe, and the way it turns:
 * left is `next`, right is `prev` (screen-wise; a right-to-left book turns through
 * `goLeft`/`goRight` at the call site). Null when it was not a swipe.
 */
export function swipeDirection(start: Touch, end: Touch): 'next' | 'prev' | null {
  const dx = end.x - start.x
  const dy = end.y - start.y
  if (end.time - start.time > SWIPE_MAX_MS) return null
  if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < SWIPE_DOMINANCE * Math.abs(dy)) return null
  return dx < 0 ? 'next' : 'prev'
}

export type TapZone = 'prev' | 'menu' | 'next'

/** The page's tap zones: the left third goes back, the right third forward, the middle shows the menu. */
export function tapZone(x: number, width: number): TapZone {
  if (x < width / 3) return 'prev'
  if (x > (width * 2) / 3) return 'next'
  return 'menu'
}
