import { describe, expect, it } from 'vitest'
import {
  PANEL_ANCHOR_BOTTOM,
  PANEL_ANCHOR_RIGHT,
  PANEL_DEFAULT_HEIGHT,
  PANEL_DEFAULT_WIDTH,
  PANEL_EDGE,
  PANEL_TOP_CLEARANCE,
  defaultPanelFrame,
  frameAnchoredToCorner,
} from '@/utils/pomodoroPanel'

describe('番茄鐘彈窗位置', () => {
  it('高視窗時停在按鈕上方，並使用預設大小', () => {
    const frame = defaultPanelFrame(1440, 1080)
    expect(frame.width).toBe(PANEL_DEFAULT_WIDTH)
    expect(frame.height).toBe(PANEL_DEFAULT_HEIGHT)
    expect(frame.x).toBe(1440 - PANEL_DEFAULT_WIDTH - PANEL_ANCHOR_RIGHT)
    expect(frame.y).toBe(1080 - PANEL_DEFAULT_HEIGHT - PANEL_ANCHOR_BOTTOM)
    expect(frame.y).toBeGreaterThan(PANEL_TOP_CLEARANCE)
  })

  it('矮視窗時縮小高度，底邊仍留在按鈕上方', () => {
    const frame = defaultPanelFrame(955, 609)
    expect(frame.y + frame.height).toBe(609 - PANEL_ANCHOR_BOTTOM)
    expect(frame.x + frame.width).toBe(955 - PANEL_ANCHOR_RIGHT)
    expect(frame.y).toBeGreaterThanOrEqual(PANEL_TOP_CLEARANCE)
    expect(frame.height).toBeLessThan(PANEL_DEFAULT_HEIGHT)
  })

  it('視窗變高後，沿用原本的右下間距把彈窗拉回按鈕上方', () => {
    const frame = frameAnchoredToCorner(
      1280,
      900,
      304,
      420,
      PANEL_ANCHOR_RIGHT,
      PANEL_ANCHOR_BOTTOM,
    )
    expect(frame.y + frame.height).toBe(900 - PANEL_ANCHOR_BOTTOM)
    expect(frame.x + frame.width).toBe(1280 - PANEL_ANCHOR_RIGHT)
    expect(frame.y).toBeGreaterThan(PANEL_EDGE)
  })
})
