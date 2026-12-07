/**
 * 依內容撐開 textarea。
 * 父層 display:none（任務收合）時 scrollHeight 是 0，寫進去會把輸入框鎖成一條線。
 */
export function resizeTextarea(el: HTMLTextAreaElement): boolean {
  if (el.getClientRects().length === 0 || el.clientWidth === 0) return false

  const previous = el.style.height
  el.style.height = 'auto'
  const next = el.scrollHeight
  if (next <= 0) {
    el.style.height = previous
    return false
  }

  el.style.height = `${next}px`
  return true
}
