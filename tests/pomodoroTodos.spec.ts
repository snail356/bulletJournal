import { describe, expect, it } from 'vitest'
import {
  POMODORO_TODO_LABEL_LIMIT,
  POMODORO_TODO_LIMIT,
  POMODORO_TODO_TEXT_MAX,
  addPomodoroTodo,
  removePomodoroTodo,
  sanitizeTodos,
  setPomodoroTodoLabels,
  togglePomodoroTodo,
  updatePomodoroTodo,
  type PomodoroTodo,
} from '@/utils/pomodoroTodos'

const sample: PomodoroTodo[] = [
  { id: 'a', text: '寫註解', done: false, labelIds: [] },
  { id: 'b', text: '跑測試', done: true, labelIds: [] },
]

describe('番茄鐘待辦', () => {
  it('空白內容不會新增', () => {
    expect(addPomodoroTodo(sample, '   ', 'c')).toBe(sample)
    expect(addPomodoroTodo(sample, '', 'c')).toBe(sample)
  })

  it('新增時去掉前後空白，並截斷過長文字', () => {
    const next = addPomodoroTodo(sample, `  ${'整'.repeat(POMODORO_TODO_TEXT_MAX + 5)}  `, 'c')
    expect(next).toHaveLength(3)
    expect(next.map((item) => item.id)).toEqual(['a', 'c', 'b'])
    expect(next[1]).toEqual({
      id: 'c',
      text: '整'.repeat(POMODORO_TODO_TEXT_MAX),
      done: false,
      labelIds: [],
    })
    expect(sample).toHaveLength(2)
  })

  it('滿額後不再新增，重複 id 也不會新增', () => {
    const full = Array.from({ length: POMODORO_TODO_LIMIT }, (_, index) => ({
      id: `id-${index}`,
      text: `項目 ${index}`,
      done: false,
      labelIds: [] as string[],
    }))
    expect(addPomodoroTodo(full, '再一項', 'extra')).toBe(full)
    expect(addPomodoroTodo(sample, '重複', 'a')).toBe(sample)
    expect(addPomodoroTodo(sample, '沒有編號', '  ')).toBe(sample)
  })

  it('完成後排到最後，取消完成則回到未完成區最後一項', () => {
    const done = togglePomodoroTodo(sample, 'a')
    expect(done.map((item) => item.id)).toEqual(['b', 'a'])
    expect(done[1]).toEqual({ id: 'a', text: '寫註解', done: true, labelIds: [] })
    expect(done[0]).toBe(sample[1])

    const reopened = togglePomodoroTodo(done, 'a')
    expect(reopened.map((item) => ({ id: item.id, done: item.done }))).toEqual([
      { id: 'a', done: false },
      { id: 'b', done: true },
    ])
    const back = togglePomodoroTodo(reopened, 'b')
    expect(back.map((item) => ({ id: item.id, done: item.done }))).toEqual([
      { id: 'a', done: false },
      { id: 'b', done: false },
    ])
    expect(togglePomodoroTodo(sample, 'missing')).toBe(sample)
  })

  it('可以修改內容，空白或相同內容不更動', () => {
    const next = updatePomodoroTodo(sample, 'a', '  改寫註解  ')
    expect(next[0]).toEqual({ id: 'a', text: '改寫註解', done: false, labelIds: [] })
    expect(next[1]).toBe(sample[1])
    expect(updatePomodoroTodo(sample, 'a', '   ')).toBe(sample)
    expect(updatePomodoroTodo(sample, 'a', '寫註解')).toBe(sample)
    expect(updatePomodoroTodo(sample, 'missing', '沒有')).toBe(sample)
  })

  it('刪除不存在的項目時維持原清單', () => {
    expect(removePomodoroTodo(sample, 'missing')).toBe(sample)
    expect(removePomodoroTodo(sample, 'a').map((item) => item.id)).toEqual(['b'])
  })

  it('髒資料會清成可用清單', () => {
    expect(sanitizeTodos(null)).toEqual([])
    expect(sanitizeTodos({ id: 'a', text: '不是陣列' })).toEqual([])
    const cleaned = sanitizeTodos([
      { id: ' a ', text: '  第一件  ', done: true, labelIds: [' 工作 ', '工作', '', '深度', 3] },
      { id: 'a', text: '重複 id' },
      { id: '', text: '沒有編號' },
      { id: 'b', text: '   ' },
      { id: 'c', text: 12, done: true },
      { id: 'd', text: `  ${'長'.repeat(90)}`, done: 'yes' },
      null,
    ])
    expect(cleaned).toEqual([
      { id: 'd', text: '長'.repeat(POMODORO_TODO_TEXT_MAX), done: false, labelIds: [] },
      { id: 'a', text: '第一件', done: true, labelIds: ['工作', '深度'] },
    ])
  })

  it('新增時可帶標籤，沒選則為空，並清掉無效值', () => {
    const next = addPomodoroTodo(sample, '看書', 'c', [' 工作 ', '工作', '', '  ', 1 as unknown as string])
    expect(next[1]).toEqual({ id: 'c', text: '看書', done: false, labelIds: ['工作'] })
    expect(addPomodoroTodo(sample, '散步', 'd').find((item) => item.id === 'd')?.labelIds).toEqual([])
  })

  it('標籤超過上限時只保留前面的', () => {
    const ids = Array.from({ length: POMODORO_TODO_LABEL_LIMIT + 3 }, (_, index) => `tag-${index}`)
    const next = addPomodoroTodo(sample, '太多標籤', 'c', ids)
    expect(next[1].labelIds).toEqual(ids.slice(0, POMODORO_TODO_LABEL_LIMIT))
  })

  it('可以改標籤，相同或找不到時不更動', () => {
    const labeled = addPomodoroTodo(sample, '看書', 'c', ['工作'])
    const changed = setPomodoroTodoLabels(labeled, 'c', [' 生活 ', '生活', '工作'])
    expect(changed.find((item) => item.id === 'c')?.labelIds).toEqual(['生活', '工作'])
    expect(changed.find((item) => item.id === 'a')).toBe(labeled[0])
    expect(setPomodoroTodoLabels(changed, 'c', ['生活', '工作'])).toBe(changed)
    expect(setPomodoroTodoLabels(labeled, 'missing', ['工作'])).toBe(labeled)
  })

  it('改文字或切換完成時保留標籤', () => {
    const labeled = addPomodoroTodo(sample, '看書', 'c', ['工作'])
    const edited = updatePomodoroTodo(labeled, 'c', '讀完一章')
    expect(edited.find((item) => item.id === 'c')).toEqual({
      id: 'c',
      text: '讀完一章',
      done: false,
      labelIds: ['工作'],
    })
    const done = togglePomodoroTodo(edited, 'c')
    expect(done.at(-1)).toEqual({
      id: 'c',
      text: '讀完一章',
      done: true,
      labelIds: ['工作'],
    })
  })

  it('超過上限的項目會被捨棄', () => {
    const raw = Array.from({ length: POMODORO_TODO_LIMIT + 4 }, (_, index) => ({
      id: `id-${index}`,
      text: `項目 ${index}`,
      done: false,
    }))
    expect(sanitizeTodos(raw)).toHaveLength(POMODORO_TODO_LIMIT)
  })
})
