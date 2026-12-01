export const PANEL_EDGE = 8
export const PANEL_MIN_WIDTH = 280
export const PANEL_MAX_WIDTH = 720
export const PANEL_MIN_HEIGHT = 420
export const PANEL_MAX_HEIGHT = 900
export const PANEL_DEFAULT_WIDTH = 304
export const PANEL_DEFAULT_HEIGHT = 640
export const PANEL_ANCHOR_RIGHT = 16
export const PANEL_ANCHOR_BOTTOM = 188
/** 預設位置要留出頁首，避免彈窗蓋住日期列。 */
export const PANEL_TOP_CLEARANCE = 80

export interface PanelFrame {
  x: number
  y: number
  width: number
  height: number
}

/** 右下角固定在按鈕上方；放不下時縮小，而不是把整塊推到畫面頂端。 */
export function frameAnchoredToCorner(
  viewportWidth: number,
  viewportHeight: number,
  width: number,
  height: number,
  rightGap: number,
  bottomGap: number,
  topLimit = PANEL_EDGE,
): PanelFrame {
  const right = Math.max(0, rightGap)
  const bottom = Math.max(0, bottomGap)
  const top = Math.max(PANEL_EDGE, topLimit)
  const maxWidth = Math.max(0, viewportWidth - right - PANEL_EDGE)
  const maxHeight = Math.max(0, viewportHeight - bottom - top)
  const fittedWidth = Math.round(Math.min(Math.max(0, width), maxWidth))
  const fittedHeight = Math.round(Math.min(Math.max(0, height), maxHeight))
  const x = Math.round(viewportWidth - fittedWidth - right)
  const y = Math.round(viewportHeight - fittedHeight - bottom)
  if (y >= top && x >= PANEL_EDGE) {
    return { x, y, width: fittedWidth, height: fittedHeight }
  }
  return {
    x: Math.max(PANEL_EDGE, x),
    y: Math.max(PANEL_EDGE, y),
    width: fittedWidth,
    height: Math.max(
      0,
      Math.min(fittedHeight, viewportHeight - PANEL_EDGE * 2),
    ),
  }
}

export function defaultPanelFrame(viewportWidth: number, viewportHeight: number): PanelFrame {
  return frameAnchoredToCorner(
    viewportWidth,
    viewportHeight,
    PANEL_DEFAULT_WIDTH,
    PANEL_DEFAULT_HEIGHT,
    PANEL_ANCHOR_RIGHT,
    PANEL_ANCHOR_BOTTOM,
    PANEL_TOP_CLEARANCE,
  )
}
