import { describe, expect, it } from 'vitest'
import { resizeTextarea } from '@/utils/resizeTextarea'

function createTextarea(options: {
  clientWidth: number
  scrollHeight: number
  hidden?: boolean
  height?: string
}) {
  const el = {
    style: { height: options.height ?? '' },
    clientWidth: options.clientWidth,
    scrollHeight: options.scrollHeight,
    getClientRects: () =>
      options.hidden || options.clientWidth === 0
        ? ([] as unknown as DOMRectList)
        : ([{}] as unknown as DOMRectList),
  }
  return el as unknown as HTMLTextAreaElement
}

describe('resizeTextarea', () => {
  it('有寬度時依內容高度撐開', () => {
    const el = createTextarea({ clientWidth: 320, scrollHeight: 72 })
    expect(resizeTextarea(el)).toBe(true)
    expect(el.style.height).toBe('72px')
  })

  it('尚未排版時不把高度寫成 0', () => {
    const el = createTextarea({
      clientWidth: 0,
      scrollHeight: 0,
      hidden: true,
      height: '56px',
    })
    expect(resizeTextarea(el)).toBe(false)
    expect(el.style.height).toBe('56px')
  })

  it('量到的高度是 0 時保留原本高度', () => {
    const el = createTextarea({
      clientWidth: 320,
      scrollHeight: 0,
      height: '36px',
    })
    expect(resizeTextarea(el)).toBe(false)
    expect(el.style.height).toBe('36px')
  })
})
