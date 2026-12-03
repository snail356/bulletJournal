<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import { useTaskStore } from '@/stores/taskStore'
import type { Label } from '@/types'
import { moveItemById, useReorderDrag } from '@/composables/useReorderDrag'
import {
  clampMinutes,
  defaultPomodoroSnapshot,
  formatCountdown,
  hydratePomodoro,
  minutesToMs,
  pointerAngleToMinutes,
  POMODORO_PRESETS,
  remainingSweepDeg,
  sessionProgress,
  timeUpBody,
  type PomodoroPhase,
  type PomodoroSnapshot,
} from '@/utils/pomodoro'
import {
  readNotificationPermission,
  requestNotificationPermission,
  showTimeUpNotification,
  startPomodoroAlarm,
  stopPomodoroAlarm,
  unlockPomodoroAudio,
  type NotifyPermission,
} from '@/utils/pomodoroAlarm'
import {
  addPomodoroTodo,
  POMODORO_TODO_LIMIT,
  POMODORO_TODO_TEXT_MAX,
  removePomodoroTodo,
  sanitizeTodos,
  setPomodoroTodoLabels,
  togglePomodoroTodo,
  updatePomodoroTodo,
  type PomodoroTodo,
} from '@/utils/pomodoroTodos'
import {
  PANEL_ANCHOR_BOTTOM,
  PANEL_ANCHOR_RIGHT,
  PANEL_EDGE,
  PANEL_MAX_HEIGHT,
  PANEL_MAX_WIDTH,
  PANEL_MIN_HEIGHT,
  PANEL_MIN_WIDTH,
  defaultPanelFrame,
  frameAnchoredToCorner,
  type PanelFrame,
} from '@/utils/pomodoroPanel'
import { loadFromStorage, POMODORO_STATE_KEY, POMODORO_TODOS_KEY, saveToStorage } from '@/utils/storage'

interface Tick {
  x1: number
  y1: number
  x2: number
  y2: number
  long: boolean
}

interface DialLabel {
  text: string
  x: number
  y: number
}

function polar(degFromTop: number, radius: number) {
  const rad = ((degFromTop - 90) * Math.PI) / 180
  return {
    x: 100 + Math.cos(rad) * radius,
    y: 100 + Math.sin(rad) * radius,
  }
}

const DIAL_TICKS: Tick[] = Array.from({ length: 60 }, (_, index) => {
  const long = index % 5 === 0
  const outer = polar(index * 6, 96)
  const inner = polar(index * 6, long ? 84 : 90)
  return { x1: inner.x, y1: inner.y, x2: outer.x, y2: outer.y, long }
})

const DIAL_LABELS: DialLabel[] = Array.from({ length: 12 }, (_, index) => {
  const minute = index * 5
  const point = polar(minute * 6, 72)
  return { text: String(minute), x: point.x, y: point.y }
})

const router = useRouter()

const open = ref(false)
const dragging = ref(false)
const durationMs = ref(defaultPomodoroSnapshot().durationMs)
const remainingMs = ref(defaultPomodoroSnapshot().remainingMs)
const endsAt = ref<number | null>(null)
const phase = ref<PomodoroPhase>('idle')
const notifyPermission = ref<NotifyPermission>('default')
const ringing = ref(false)

const dialRef = ref<HTMLElement | null>(null)

let alarmTimer: ReturnType<typeof setTimeout> | null = null
let uiTimer: ReturnType<typeof setInterval> | null = null
let titleTimer: ReturnType<typeof setInterval> | null = null
let titleFlashOn = false
let alarmGeneration = 0

const readout = computed(() => formatCountdown(remainingMs.value))
const sweepDeg = computed(() => remainingSweepDeg(remainingMs.value))
const ringOffset = computed(
  () => 100 - sessionProgress(remainingMs.value, durationMs.value) * 100,
)
const dialMinutes = computed(() => {
  if (remainingMs.value <= 0) return 0
  return clampMinutes(remainingMs.value / 60_000)
})
const activePresetId = computed(
  () => POMODORO_PRESETS.find((preset) => minutesToMs(preset.minutes) === durationMs.value)?.id ?? null,
)
const wedgeBackground = computed(() => {
  const deg = sweepDeg.value
  if (deg <= 0) return 'transparent'
  if (deg >= 359.9) return '#2f9e4f'
  return `conic-gradient(from 0deg, #2f9e4f 0deg ${deg}deg, transparent ${deg}deg)`
})
const statusText = computed(() => {
  if (phase.value === 'running') return '計時中，收合後仍會繼續'
  if (phase.value === 'paused') return '已暫停'
  if (phase.value === 'done' && ringing.value) return '時間到，鬧鐘會一直響到你關閉'
  if (phase.value === 'done') return '時間到'
  return '拖曳鐘面，或點右上角橘色鍵開始'
})
const fabLabel = computed(() => {
  if (ringing.value && !open.value) return '番茄鐘時間到，鬧鐘響著'
  if (open.value) return '收合番茄鐘'
  if (phase.value === 'running') return `番茄鐘計時中，剩餘 ${readout.value}`
  if (phase.value === 'paused') return `番茄鐘已暫停，剩餘 ${readout.value}`
  if (phase.value === 'done') return '番茄鐘時間到'
  return '開啟番茄鐘'
})
const orangeLabel = computed(() => {
  if (phase.value === 'running') return '暫停'
  if (phase.value === 'paused') return '繼續'
  if (phase.value === 'done') return '再開始'
  return '開始'
})

function snapshot(): PomodoroSnapshot {
  return {
    durationMs: durationMs.value,
    remainingMs: remainingMs.value,
    endsAt: endsAt.value,
    phase: phase.value,
  }
}

function persist() {
  saveToStorage(POMODORO_STATE_KEY, snapshot())
}

const taskStore = useTaskStore()
const todos = ref<PomodoroTodo[]>([])
const todoDraft = ref('')
const todoDraftLabelIds = ref<string[]>([])
const editingTodoId = ref<string | null>(null)
const editingTodoText = ref('')
const editingTodoLabelIds = ref<string[]>([])
const labelMenuOpen = ref(false)
const labelMenuStyle = ref({ top: '0px', left: '0px', maxHeight: '180px' })
const todosFull = computed(() => todos.value.length >= POMODORO_TODO_LIMIT)

function knownLabelIds(ids: readonly string[]) {
  const known = new Set(taskStore.labels.map((label) => label.id))
  return ids.filter((id) => known.has(id))
}

function toggleLabelId(list: readonly string[], id: string) {
  const next = [...list]
  const index = next.indexOf(id)
  if (index >= 0) next.splice(index, 1)
  else next.push(id)
  return next
}

function labelsOf(item: PomodoroTodo): Label[] {
  return (item.labelIds ?? [])
    .map((id) => taskStore.labels.find((label) => label.id === id))
    .filter((label): label is Label => Boolean(label))
}

const editingLabels = computed(() =>
  editingTodoLabelIds.value
    .map((id) => taskStore.labels.find((label) => label.id === id))
    .filter((label): label is Label => Boolean(label)),
)

const editingLabelText = computed(() => {
  if (!editingLabels.value.length) return '標籤'
  return editingLabels.value.map((label) => label.name).join('、')
})

function persistTodos() {
  saveToStorage(POMODORO_TODOS_KEY, todos.value)
}

function createTodoId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `todo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function toggleDraftLabel(id: string) {
  todoDraftLabelIds.value = toggleLabelId(todoDraftLabelIds.value, id)
}

function toggleEditingLabel(id: string) {
  editingTodoLabelIds.value = toggleLabelId(editingTodoLabelIds.value, id)
}

function placeLabelMenu(trigger: HTMLElement) {
  const rect = trigger.getBoundingClientRect()
  const gap = 4
  const menuMax = 180
  const spaceBelow = window.innerHeight - rect.bottom - gap
  const spaceAbove = rect.top - gap
  const openUp = spaceBelow < 120 && spaceAbove > spaceBelow
  const maxHeight = Math.max(80, Math.min(menuMax, openUp ? spaceAbove : spaceBelow))
  const left = Math.min(Math.max(8, rect.left), window.innerWidth - 168)
  labelMenuStyle.value = {
    top: openUp ? `${rect.top - gap - maxHeight}px` : `${rect.bottom + gap}px`,
    left: `${left}px`,
    maxHeight: `${maxHeight}px`,
  }
}

function toggleLabelMenu(event: MouseEvent) {
  const trigger = event.currentTarget as HTMLElement
  if (labelMenuOpen.value) {
    labelMenuOpen.value = false
    return
  }
  placeLabelMenu(trigger)
  labelMenuOpen.value = true
}

function onEditEscape() {
  if (labelMenuOpen.value) {
    labelMenuOpen.value = false
    return
  }
  cancelEditTodo()
}

function submitTodo() {
  const next = addPomodoroTodo(
    todos.value,
    todoDraft.value,
    createTodoId(),
    knownLabelIds(todoDraftLabelIds.value),
  )
  if (next === todos.value) return
  todoDraft.value = ''
  todoDraftLabelIds.value = []
  todos.value = next
  persistTodos()
}

function toggleTodo(id: string) {
  const next = togglePomodoroTodo(todos.value, id)
  if (next === todos.value) return
  todos.value = next
  persistTodos()
}

function removeTodo(id: string) {
  if (editingTodoId.value === id) cancelEditTodo()
  const next = removePomodoroTodo(todos.value, id)
  if (next === todos.value) return
  todos.value = next
  persistTodos()
}

function startEditTodo(item: PomodoroTodo) {
  labelMenuOpen.value = false
  editingTodoId.value = item.id
  editingTodoText.value = item.text
  editingTodoLabelIds.value = knownLabelIds(item.labelIds ?? [])
  void nextTick(() => {
    document.getElementById(`pomodoro-todo-${item.id}`)?.focus()
  })
}

function cancelEditTodo() {
  labelMenuOpen.value = false
  editingTodoId.value = null
  editingTodoText.value = ''
  editingTodoLabelIds.value = []
}

function commitEditTodo() {
  const id = editingTodoId.value
  if (!id) return
  if (!editingTodoText.value.trim()) {
    cancelEditTodo()
    return
  }
  const withText = updatePomodoroTodo(todos.value, id, editingTodoText.value)
  const next = setPomodoroTodoLabels(
    withText,
    id,
    knownLabelIds(editingTodoLabelIds.value),
  )
  cancelEditTodo()
  if (next === todos.value) return
  todos.value = next
  persistTodos()
}

const {
  draggingId: todoDraggingId,
  dragOverId: todoDragOverId,
  onDragStart: onTodoDragStart,
  onDragOver: onTodoDragOver,
  onDrop: onTodoDrop,
  onDragEnd: onTodoDragEnd,
} = useReorderDrag(
  () => todos.value.map((item) => ({ ...item, completed: item.done })),
  (fromId, toId) => {
    const next = moveItemById(todos.value, fromId, toId)
    if (!next) return
    todos.value = next
    persistTodos()
  },
)

function applySnapshot(next: PomodoroSnapshot) {
  durationMs.value = next.durationMs
  remainingMs.value = next.remainingMs
  endsAt.value = next.endsAt
  phase.value = next.phase
}

function clearAlarmTimer() {
  if (!alarmTimer) return
  clearTimeout(alarmTimer)
  alarmTimer = null
}

function armAlarm() {
  clearAlarmTimer()
  if (phase.value !== 'running' || endsAt.value == null) return
  alarmTimer = setTimeout(() => {
    void finish()
  }, Math.max(0, endsAt.value - Date.now()))
}

function routeTitle() {
  const title = (router.currentRoute.value.meta.title as string) ?? 'Bullet Journal'
  return `${title} · Bullet Journal`
}

function startTitleFlash() {
  if (titleTimer) return
  titleFlashOn = false
  titleTimer = setInterval(() => {
    titleFlashOn = !titleFlashOn
    document.title = titleFlashOn ? '⏰ 時間到了 · Bullet Journal' : routeTitle()
  }, 700)
}

function stopTitleFlash() {
  if (titleTimer) {
    clearInterval(titleTimer)
    titleTimer = null
  }
  titleFlashOn = false
  document.title = routeTitle()
}

function dismissAlarm() {
  alarmGeneration += 1
  ringing.value = false
  stopPomodoroAlarm()
  stopTitleFlash()
}

async function alertTimeUp() {
  const generation = alarmGeneration
  open.value = true
  const started = await startPomodoroAlarm()
  if (generation !== alarmGeneration) {
    stopPomodoroAlarm()
    return
  }
  ringing.value = started
  if (started) startTitleFlash()
  showTimeUpNotification(timeUpBody(durationMs.value))
}

async function finish() {
  if (phase.value !== 'running') return
  phase.value = 'done'
  remainingMs.value = 0
  endsAt.value = null
  clearAlarmTimer()
  persist()
  await alertTimeUp()
}

function syncTick() {
  if (phase.value !== 'running' || endsAt.value == null) return
  const left = endsAt.value - Date.now()
  if (left <= 0) {
    void finish()
    return
  }
  remainingMs.value = left
}

function onVisibility() {
  if (document.visibilityState !== 'visible') return
  syncTick()
  if (phase.value === 'running') armAlarm()
}

async function start() {
  dismissAlarm()
  unlockPomodoroAudio()
  const ms = phase.value === 'done' || remainingMs.value <= 0 ? durationMs.value : remainingMs.value
  remainingMs.value = ms
  endsAt.value = Date.now() + ms
  phase.value = 'running'
  armAlarm()
  persist()
  notifyPermission.value = await requestNotificationPermission()
}

function pause() {
  if (phase.value !== 'running' || endsAt.value == null) return
  const left = Math.max(0, endsAt.value - Date.now())
  clearAlarmTimer()
  if (left <= 0) {
    void finish()
    return
  }
  remainingMs.value = left
  endsAt.value = null
  phase.value = 'paused'
  persist()
}

function onOrangeClick() {
  if (phase.value === 'running') pause()
  else void start()
}

function reset() {
  dismissAlarm()
  clearAlarmTimer()
  endsAt.value = null
  remainingMs.value = durationMs.value
  phase.value = 'idle'
  persist()
}

function setDurationMinutes(minutes: number) {
  dismissAlarm()
  const ms = minutesToMs(minutes)
  durationMs.value = ms
  remainingMs.value = ms
  endsAt.value = null
  phase.value = 'idle'
}

function applyPreset(minutes: number) {
  if (phase.value === 'running') return
  clearAlarmTimer()
  setDurationMinutes(minutes)
  persist()
}

function dialPoint(event: PointerEvent) {
  const dial = dialRef.value
  if (!dial) return null
  const rect = dial.getBoundingClientRect()
  return {
    dx: event.clientX - (rect.left + rect.width / 2),
    dy: event.clientY - (rect.top + rect.height / 2),
    radius: rect.width / 2,
  }
}

function applyPointer(dx: number, dy: number) {
  const minutes = pointerAngleToMinutes(dx, dy)
  if (minutes == null) return
  setDurationMinutes(minutes)
}

function onDialPointerDown(event: PointerEvent) {
  if (phase.value === 'running') return
  const point = dialPoint(event)
  if (!point || Math.hypot(point.dx, point.dy) < point.radius * 0.16) return
  dragging.value = true
  dialRef.value?.setPointerCapture(event.pointerId)
  applyPointer(point.dx, point.dy)
}

function onDialPointerMove(event: PointerEvent) {
  if (!dragging.value) return
  const point = dialPoint(event)
  if (!point || Math.hypot(point.dx, point.dy) < point.radius * 0.16) return
  applyPointer(point.dx, point.dy)
}

function onDialPointerUp(event: PointerEvent) {
  if (!dragging.value) return
  dragging.value = false
  if (dialRef.value?.hasPointerCapture(event.pointerId)) {
    dialRef.value.releasePointerCapture(event.pointerId)
  }
  persist()
}

function onDialKeydown(event: KeyboardEvent) {
  if (phase.value === 'running') return
  const current = clampMinutes(durationMs.value / 60_000)
  let next = current
  if (event.key === 'ArrowUp' || event.key === 'ArrowRight') next = Math.min(60, current + 1)
  else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') next = Math.max(1, current - 1)
  else return
  event.preventDefault()
  clearAlarmTimer()
  setDurationMinutes(next)
  persist()
}

function onFabClick() {
  unlockPomodoroAudio()
  if (!open.value && !panelUserSized) placePanelFrame()
  open.value = !open.value
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && open.value) open.value = false
}

const RESIZE_THRESHOLD = 4

type PanelResizeMode = 'left' | 'right' | 'top' | 'bottom' | 'top-left'

const resizing = ref(false)
const frame = ref<PanelFrame>(defaultPanelFrame(window.innerWidth, window.innerHeight))
let panelUserSized = false
let panelRightGap = PANEL_ANCHOR_RIGHT
let panelBottomGap = PANEL_ANCHOR_BOTTOM
let resizeSession: {
  pointerId: number
  mode: PanelResizeMode
  startX: number
  startY: number
  originX: number
  originY: number
  originWidth: number
  originHeight: number
  moved: boolean
} | null = null

const panelStyle = computed(() => ({
  left: `${frame.value.x}px`,
  top: `${frame.value.y}px`,
  width: `${frame.value.width}px`,
  height: `${frame.value.height}px`,
}))

function maxPanelWidth() {
  return Math.max(PANEL_MIN_WIDTH, Math.min(PANEL_MAX_WIDTH, window.innerWidth - PANEL_EDGE * 2))
}

function clampPanelWidth(width: number) {
  return Math.round(Math.min(maxPanelWidth(), Math.max(PANEL_MIN_WIDTH, width)))
}

function maxPanelHeight() {
  return Math.max(PANEL_MIN_HEIGHT, Math.min(PANEL_MAX_HEIGHT, window.innerHeight - PANEL_EDGE * 2))
}

function clampPanelHeight(height: number) {
  return Math.round(Math.min(maxPanelHeight(), Math.max(PANEL_MIN_HEIGHT, height)))
}

function clampPanelFrame(next: PanelFrame): PanelFrame {
  const width = clampPanelWidth(next.width)
  const height = clampPanelHeight(next.height)
  return {
    width,
    height,
    x: Math.round(
      Math.min(Math.max(PANEL_EDGE, next.x), Math.max(PANEL_EDGE, window.innerWidth - width - PANEL_EDGE)),
    ),
    y: Math.round(
      Math.min(Math.max(PANEL_EDGE, next.y), Math.max(PANEL_EDGE, window.innerHeight - height - PANEL_EDGE)),
    ),
  }
}

function placePanelFrame() {
  panelRightGap = PANEL_ANCHOR_RIGHT
  panelBottomGap = PANEL_ANCHOR_BOTTOM
  frame.value = defaultPanelFrame(window.innerWidth, window.innerHeight)
}

function rememberPanelAnchor() {
  panelRightGap = window.innerWidth - (frame.value.x + frame.value.width)
  panelBottomGap = window.innerHeight - (frame.value.y + frame.value.height)
}

function beginPanelResize(event: PointerEvent, mode: PanelResizeMode) {
  if (event.button !== 0) return
  const handle = event.currentTarget
  if (handle instanceof HTMLElement) {
    try {
      handle.setPointerCapture(event.pointerId)
    } catch {
      // 指標已被釋放時，後續移動仍會跟著視窗事件走
    }
  }
  resizeSession = {
    pointerId: event.pointerId,
    mode,
    startX: event.clientX,
    startY: event.clientY,
    originX: frame.value.x,
    originY: frame.value.y,
    originWidth: frame.value.width,
    originHeight: frame.value.height,
    moved: false,
  }
}

function onPanelResizeMove(event: PointerEvent) {
  if (!resizeSession || event.pointerId !== resizeSession.pointerId) return
  const dx = event.clientX - resizeSession.startX
  const dy = event.clientY - resizeSession.startY
  if (!resizeSession.moved && Math.hypot(dx, dy) < RESIZE_THRESHOLD) return
  resizeSession.moved = true
  resizing.value = true
  const origin = resizeSession
  if (origin.mode === 'right') {
    frame.value = clampPanelFrame({
      x: origin.originX,
      y: origin.originY,
      width: origin.originWidth + dx,
      height: origin.originHeight,
    })
    return
  }
  if (origin.mode === 'left') {
    const width = clampPanelWidth(origin.originWidth - dx)
    frame.value = clampPanelFrame({
      x: origin.originX + origin.originWidth - width,
      y: origin.originY,
      width,
      height: origin.originHeight,
    })
    return
  }
  if (origin.mode === 'bottom') {
    const height = Math.min(
      clampPanelHeight(origin.originHeight + dy),
      Math.max(PANEL_MIN_HEIGHT, window.innerHeight - PANEL_EDGE - origin.originY),
    )
    frame.value = clampPanelFrame({
      x: origin.originX,
      y: origin.originY,
      width: origin.originWidth,
      height,
    })
    return
  }
  if (origin.mode === 'top') {
    const bottom = origin.originY + origin.originHeight
    const height = Math.min(
      clampPanelHeight(origin.originHeight - dy),
      Math.max(PANEL_MIN_HEIGHT, bottom - PANEL_EDGE),
    )
    frame.value = clampPanelFrame({
      x: origin.originX,
      y: bottom - height,
      width: origin.originWidth,
      height,
    })
    return
  }
  const right = origin.originX + origin.originWidth
  const bottom = origin.originY + origin.originHeight
  const width = Math.min(
    clampPanelWidth(origin.originWidth - dx),
    Math.max(PANEL_MIN_WIDTH, right - PANEL_EDGE),
  )
  const height = Math.min(
    clampPanelHeight(origin.originHeight - dy),
    Math.max(PANEL_MIN_HEIGHT, bottom - PANEL_EDGE),
  )
  frame.value = clampPanelFrame({
    x: right - width,
    y: bottom - height,
    width,
    height,
  })
}

function onPanelResizeEnd(event: PointerEvent) {
  if (!resizeSession || event.pointerId !== resizeSession.pointerId) return
  onPanelResizeMove(event)
  if (resizeSession.moved) {
    panelUserSized = true
    rememberPanelAnchor()
  }
  resizeSession = null
  resizing.value = false
}

function onPanelWindowResize() {
  if (!panelUserSized) {
    placePanelFrame()
    return
  }
  frame.value = frameAnchoredToCorner(
    window.innerWidth,
    window.innerHeight,
    frame.value.width,
    frame.value.height,
    panelRightGap,
    panelBottomGap,
  )
}

onMounted(() => {
  const saved = loadFromStorage<unknown>(POMODORO_STATE_KEY, null)
  if (saved) {
    const hydrated = hydratePomodoro(saved, Date.now())
    applySnapshot(hydrated.snapshot)
    if (hydrated.justFinished) {
      persist()
      void alertTimeUp()
    } else if (hydrated.snapshot.phase === 'running') {
      armAlarm()
    }
  }
  const savedTodos = loadFromStorage<unknown>(POMODORO_TODOS_KEY, [])
  const loadedTodos = sanitizeTodos(savedTodos)
  todos.value = loadedTodos
  if (JSON.stringify(savedTodos) !== JSON.stringify(loadedTodos)) persistTodos()
  notifyPermission.value = readNotificationPermission()
  uiTimer = setInterval(syncTick, 200)
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('resize', onPanelWindowResize)
  placePanelFrame()
})

onUnmounted(() => {
  dismissAlarm()
  clearAlarmTimer()
  if (uiTimer) clearInterval(uiTimer)
  document.removeEventListener('visibilitychange', onVisibility)
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('resize', onPanelWindowResize)
  resizeSession = null
})
</script>

<template>
  <Teleport to="body">
    <div class="anchor">
      <button v-if="ringing" type="button" class="silence" @click="dismissAlarm">
        關閉鬧鐘
      </button>
      <button
        type="button"
        class="fab"
        :class="{
          'is-open': open,
          'is-running': phase === 'running',
          'is-paused': phase === 'paused',
          'is-done': phase === 'done',
        }"
        :aria-expanded="open"
        :aria-label="fabLabel"
        @click="onFabClick"
      >
      <svg class="fab-svg" viewBox="0 0 80 80" aria-hidden="true">
        <circle class="fab-disc" cx="40" cy="40" r="30.2" />
        <circle class="ring-track" cx="40" cy="40" r="33.4" />
        <circle
          v-if="ringOffset < 100"
          class="ring-prog"
          cx="40"
          cy="40"
          r="33.4"
          pathLength="100"
          stroke-dasharray="100"
          :stroke-dashoffset="ringOffset"
        />
        <g class="alarm" :class="{ pulse: phase === 'done' }">
          <path
            transform="translate(29 16) scale(0.04296875)"
            d="M504.4 132.5c-4.5 10.5-18.4 9.8-24.9.4-27.8-40-66.1-72.2-111-92.6-10.4-4.7-13.7-18.3-4.1-24.6 15-9.9 33-15.7 52.3-15.7 52.6 0 95.2 42.6 95.2 95.2 0 13.2-2.7 25.8-7.6 37.3zm-471.9.4c-6.5 9.4-20.5 10.1-24.9-.4-4.9-11.5-7.6-24.1-7.6-37.3 0-52.6 42.6-95.2 95.2-95.2 19.3 0 37.3 5.8 52.3 15.7 9.6 6.3 6.3 19.9-4.1 24.6-44.8 20.4-83.1 52.6-111 92.6zM390.2 467.4C352.8 495.4 306.3 512 256 512s-96.8-16.6-134.1-44.6L86.6 502.6c-12.5 12.5-32.8 12.5-45.3 0s-12.5-32.8 0-45.3l35.2-35.2C48.6 384.8 32 338.3 32 288 32 164.3 132.3 64 256 64S480 164.3 480 288c0 50.3-16.6 96.8-44.6 134.2l35.2 35.2c12.5 12.5 12.5 32.8 0 45.3s-32.8 12.5-45.3 0l-35.2-35.2zM280 184c0-13.3-10.7-24-24-24s-24 10.7-24 24l0 104c0 6.4 2.5 12.5 7 17l56 56c9.4 9.4 24.6 9.4 33.9 0s9.4-24.6 0-33.9l-49-49 0-94.1z"
          />
        </g>
        <text class="fab-readout" x="40" y="51.5">{{ readout }}</text>
      </svg>
      </button>
    </div>

    <Transition name="panel-pop" :duration="{ enter: 220, leave: 180 }">
      <aside
        v-if="open"
        class="panel"
        :class="{ 'is-resizing': resizing }"
        :style="panelStyle"
        role="dialog"
        aria-label="番茄鐘"
        @pointerdown="unlockPomodoroAudio"
      >
        <div
          class="resize resize-left"
          role="separator"
          aria-orientation="vertical"
          aria-label="調整寬度"
          @pointerdown="beginPanelResize($event, 'left')"
          @pointermove="onPanelResizeMove"
          @pointerup="onPanelResizeEnd"
          @pointercancel="onPanelResizeEnd"
        />
        <div
          class="resize resize-right"
          role="separator"
          aria-orientation="vertical"
          aria-label="調整寬度"
          @pointerdown="beginPanelResize($event, 'right')"
          @pointermove="onPanelResizeMove"
          @pointerup="onPanelResizeEnd"
          @pointercancel="onPanelResizeEnd"
        />
        <div
          class="resize resize-top"
          role="separator"
          aria-orientation="horizontal"
          aria-label="調整高度"
          @pointerdown="beginPanelResize($event, 'top')"
          @pointermove="onPanelResizeMove"
          @pointerup="onPanelResizeEnd"
          @pointercancel="onPanelResizeEnd"
        />
        <div
          class="resize resize-bottom"
          role="separator"
          aria-orientation="horizontal"
          aria-label="調整高度"
          @pointerdown="beginPanelResize($event, 'bottom')"
          @pointermove="onPanelResizeMove"
          @pointerup="onPanelResizeEnd"
          @pointercancel="onPanelResizeEnd"
        />
        <div
          class="resize resize-top-left"
          role="separator"
          aria-label="調整大小"
          @pointerdown="beginPanelResize($event, 'top-left')"
          @pointermove="onPanelResizeMove"
          @pointerup="onPanelResizeEnd"
          @pointercancel="onPanelResizeEnd"
        />
        <div class="panel-body">
        <div class="clock-case">
          <span class="brand">番茄鐘
          </span>
          <button
            type="button"
            class="orange-btn"
            :aria-label="orangeLabel"
            @click="onOrangeClick"
          >
            <span class="orange-glyph" :class="phase === 'running' ? 'is-pause' : 'is-play'" />
          </button>

          <div
            ref="dialRef"
            class="dial"
            :class="{ 'is-locked': phase === 'running', 'is-dragging': dragging }"
            role="slider"
            aria-label="設定分鐘"
            :aria-valuemin="1"
            :aria-valuemax="60"
            :aria-valuenow="dialMinutes"
            :aria-disabled="phase === 'running'"
            tabindex="0"
            @pointerdown="onDialPointerDown"
            @pointermove="onDialPointerMove"
            @pointerup="onDialPointerUp"
            @pointercancel="onDialPointerUp"
            @keydown="onDialKeydown"
          >
            <div class="wedge" :style="{ background: wedgeBackground }" />
            <svg class="marks" viewBox="0 0 200 200" aria-hidden="true">
              <line
                v-for="(tick, index) in DIAL_TICKS"
                :key="index"
                :x1="tick.x1"
                :y1="tick.y1"
                :x2="tick.x2"
                :y2="tick.y2"
                :class="tick.long ? 'tick-long' : 'tick-short'"
              />
              <text
                v-for="label in DIAL_LABELS"
                :key="label.text"
                :x="label.x"
                :y="label.y"
              >
                {{ label.text }}
              </text>
            </svg>
            <p v-if="sweepDeg < 180" class="motto">
              Great things<br />take time.
            </p>
            <div class="knob" />
          </div>
        </div>

        <p class="readout" :class="{ 'is-done': phase === 'done' }">{{ readout }}</p>
        <p class="status" aria-live="polite">{{ statusText }}</p>

        <button v-if="ringing" type="button" class="silence-panel" @click="dismissAlarm">
          關閉鬧鐘
        </button>

        <div class="presets">
          <button
            v-for="preset in POMODORO_PRESETS"
            :key="preset.id"
            type="button"
            class="preset"
            :class="{ 'is-active': activePresetId === preset.id }"
            :disabled="phase === 'running'"
            :aria-pressed="activePresetId === preset.id"
            @click="applyPreset(preset.minutes)"
          >
            {{ preset.label }} {{ preset.minutes }}
          </button>
        </div>

        <button type="button" class="reset" @click="reset">重設</button>

        <section class="todos" aria-label="待辦">
          <h2 class="todos-title">待辦</h2>
          <ul v-if="todos.length" class="todo-list">
            <li
              v-for="(item, index) in todos"
              :key="item.id"
              class="todo-item"
              :class="{
                'is-dragging': todoDraggingId === item.id,
                'is-drag-over': todoDragOverId === item.id,
                'is-done': item.done,
              }"
              @dragover="onTodoDragOver($event, item.id)"
              @drop="onTodoDrop($event, item.id)"
            >
              <span
                class="todo-grip"
                draggable="true"
                aria-label="拖曳排序"
                @dragstart="onTodoDragStart($event, item.id)"
                @dragend="onTodoDragEnd"
              >
                <AppIcon name="grip-vertical" size="sm" />
              </span>
              <label class="todo-check">
                <input
                  type="checkbox"
                  :checked="item.done"
                  :aria-label="`完成第 ${index + 1} 項`"
                  @change="toggleTodo(item.id)"
                />
              </label>
              <span class="todo-index">{{ index + 1 }}.</span>
              <div class="todo-body">
                <div
                  v-if="editingTodoId === item.id && taskStore.labels.length"
                  class="todo-label-menu"
                  @mousedown.prevent
                >
                  <button
                    type="button"
                    class="todo-label-trigger"
                    :class="{ 'is-on': editingLabels.length }"
                    :style="editingLabels.length ? { '--lc': editingLabels[0].color } : undefined"
                    :aria-expanded="labelMenuOpen"
                    aria-haspopup="listbox"
                    aria-label="選擇標籤"
                    @click="toggleLabelMenu"
                  >
                    <span class="todo-label-trigger-text">{{ editingLabelText }}</span>
                    <AppIcon name="chevron-down" size="xs" class="todo-label-chevron" :class="{ 'is-open': labelMenuOpen }" />
                  </button>
                  <div
                    v-if="labelMenuOpen"
                    class="todo-label-options"
                    role="listbox"
                    aria-multiselectable="true"
                    :style="labelMenuStyle"
                  >
                    <button
                      v-for="label in taskStore.labels"
                      :key="label.id"
                      type="button"
                      class="todo-label-option"
                      role="option"
                      :class="{ 'is-on': editingTodoLabelIds.includes(label.id) }"
                      :style="{ '--lc': label.color }"
                      :aria-selected="editingTodoLabelIds.includes(label.id)"
                      @click="toggleEditingLabel(label.id)"
                    >
                      <span class="todo-label-dot" />
                      {{ label.name }}
                    </button>
                  </div>
                </div>
                <div v-else-if="labelsOf(item).length" class="todo-labels">
                  <span
                    v-for="label in labelsOf(item)"
                    :key="label.id"
                    class="todo-label is-on"
                    :style="{ '--lc': label.color }"
                  >
                    {{ label.name }}
                  </span>
                </div>
                <input
                  v-if="editingTodoId === item.id"
                  :id="`pomodoro-todo-${item.id}`"
                  v-model="editingTodoText"
                  class="todo-edit"
                  type="text"
                  :maxlength="POMODORO_TODO_TEXT_MAX"
                  :aria-label="`編輯第 ${index + 1} 項`"
                  @mousedown="labelMenuOpen = false"
                  @keydown.enter.prevent="commitEditTodo"
                  @keydown.escape.prevent="onEditEscape"
                  @blur="commitEditTodo"
                />
                <button
                  v-else
                  type="button"
                  class="todo-text"
                  :class="{ 'is-done': item.done }"
                  @click="startEditTodo(item)"
                >
                  {{ item.text }}
                </button>
              </div>
              <button
                type="button"
                class="todo-delete"
                :aria-label="`刪除待辦：${item.text}`"
                @click="removeTodo(item.id)"
              >
                ×
              </button>
            </li>
          </ul>
          <p v-else class="todo-note">還沒有待辦</p>
          <form class="todo-form" @submit.prevent="submitTodo">
            <div
              v-if="taskStore.labels.length"
              class="todo-labels"
              role="group"
              aria-label="新待辦標籤"
            >
              <button
                v-for="label in taskStore.labels"
                :key="label.id"
                type="button"
                class="todo-label"
                :class="{ 'is-on': todoDraftLabelIds.includes(label.id) }"
                :style="{ '--lc': label.color }"
                :disabled="todosFull"
                :aria-pressed="todoDraftLabelIds.includes(label.id)"
                @click="toggleDraftLabel(label.id)"
              >
                {{ label.name }}
              </button>
            </div>
            <input
              v-model="todoDraft"
              class="todo-input"
              type="text"
              :maxlength="POMODORO_TODO_TEXT_MAX"
              placeholder="加上待辦"
              :disabled="todosFull"
              aria-label="新待辦"
            />
            <button type="submit" class="todo-add" :disabled="todosFull || !todoDraft.trim()">
              加入
            </button>
          </form>
          <p v-if="todosFull" class="todo-note">最多 {{ POMODORO_TODO_LIMIT }} 項</p>
        </section>

        <p v-if="notifyPermission === 'default'" class="hint">
          開始後會詢問通知權限，時間到可跳出 Windows 提醒
        </p>
        <p v-else-if="notifyPermission === 'denied'" class="hint is-warn">
          通知已被封鎖，時間到仍會響鈴
        </p>
        <p v-else-if="notifyPermission === 'unsupported'" class="hint is-warn">
          這個瀏覽器沒有系統通知，時間到會響鈴
        </p>
        </div>
      </aside>
    </Transition>
  </Teleport>
</template>

<style scoped lang="scss">
.anchor {
  position: fixed;
  z-index: 40;
  right: max(18px, env(safe-area-inset-right));
  bottom: calc(80px + env(safe-area-inset-bottom));
  width: 76px;
  height: 76px;
  overflow: visible;
}

.fab {
  position: relative;
  width: 76px;
  height: 76px;
  padding: 0;
  overflow: visible;
  border-radius: 50%;
  box-shadow: 0 8px 18px rgba(90, 30, 30, 0.16);
}

.silence {
  position: absolute;
  left: 50%;
  bottom: calc(100% + 8px);
  z-index: 1;
  transform: translateX(-50%);
  padding: 6px 12px;
  border-radius: 999px;
  background: #c2410c;
  color: #fff;
  font-size: 13px;
  font-weight: 750;
  line-height: 1.2;
  white-space: nowrap;
  box-shadow: 0 8px 18px rgba(194, 65, 12, 0.4);
}

.silence-panel {
  display: block;
  width: 100%;
  margin-top: 10px;
  padding: 8px 12px;
  border-radius: 999px;
  background: #c2410c;
  color: #fff;
  font-size: 14px;
  font-weight: 750;
  box-shadow: 0 6px 14px rgba(194, 65, 12, 0.28);
}

.fab-svg {
  display: block;
  width: 76px;
  height: 76px;
}

.fab-disc {
  fill: #fffdfb;
}

.ring-track,
.ring-prog {
  fill: none;
  stroke-width: 6.6;
}

.ring-track {
  stroke: #e4e4e4;
}

.ring-prog {
  stroke: #e23b32;
  stroke-linecap: round;
  transform: rotate(-90deg);
  transform-origin: 40px 40px;
}

.fab.is-paused .ring-prog {
  stroke: #ef8d86;
}

.alarm {
  fill: #e23b32;
}

.alarm.pulse {
  transform-origin: 40px 27px;
  animation: alarm-pulse 1.1s ease-in-out infinite;
}

.fab-readout {
  fill: #e23b32;
  font-size: 16px;
  font-weight: 800;
  letter-spacing: -0.04em;
  text-anchor: middle;
  dominant-baseline: middle;
  font-variant-numeric: tabular-nums;
}

.panel {
  position: fixed;
  z-index: 41;
  display: flex;
  flex-direction: column;
  opacity: 1;
  overflow: hidden;
  padding: 16px 16px 12px;
  border-radius: 28px;
  background: #f6f3ec;
  color: #243028;
  box-shadow:
    0 18px 50px rgba(40, 30, 10, 0.18),
    0 2px 8px rgba(40, 30, 10, 0.08);
  transform-origin: right bottom;
}

.panel.is-resizing {
  user-select: none;
}

.panel-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: auto;
}

.resize {
  position: absolute;
  z-index: 2;
  touch-action: none;

  &::before {
    content: '';
    position: absolute;
    border-radius: 2px;
    background: rgba(47, 158, 79, 0.35);
    opacity: 0;
  }

  &:hover::before {
    opacity: 1;
  }
}

.resize-left,
.resize-right {
  top: 18px;
  bottom: 18px;
  width: 10px;
  cursor: ew-resize;

  &::before {
    top: 50%;
    width: 3px;
    height: 28px;
    margin-top: -14px;
  }
}

.resize-left {
  left: 0;

  &::before {
    left: 3px;
  }
}

.resize-right {
  right: 0;

  &::before {
    right: 3px;
  }
}

.resize-top,
.resize-bottom {
  left: 18px;
  right: 18px;
  height: 10px;
  cursor: ns-resize;

  &::before {
    left: 50%;
    width: 28px;
    height: 3px;
    margin-left: -14px;
  }
}

.resize-top {
  top: 0;

  &::before {
    top: 3px;
  }
}

.resize-bottom {
  bottom: 0;

  &::before {
    bottom: 3px;
  }
}

.resize-top-left {
  top: 0;
  left: 0;
  z-index: 3;
  width: 18px;
  height: 18px;
  cursor: nwse-resize;

  &::before {
    top: 4px;
    left: 4px;
    width: 8px;
    height: 8px;
    background: transparent;
    border-top: 2px solid rgba(47, 158, 79, 0.55);
    border-left: 2px solid rgba(47, 158, 79, 0.55);
    border-radius: 6px 0 0 0;
    opacity: 1;
  }
}

.clock-case {
  position: relative;
  width: min(100%, 272px);
  margin-inline: auto;
  aspect-ratio: 1;
  border-radius: 18%;
  background: linear-gradient(180deg, #fcfbf8 0%, #f3efe6 100%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.9),
    0 14px 28px rgba(70, 52, 24, 0.12);
  container-type: inline-size;
}

.brand {
  position: absolute;
  top: 6.5%;
  left: 8%;
  color: #2f9e4f;
  font-weight: 800;
  font-size: clamp(12px, 5.2cqw, 15px);
  letter-spacing: -0.04em;
  line-height: 1;
}

.orange-btn {
  position: absolute;
  top: 5.5%;
  right: 7%;
  width: 13%;
  height: 7%;
  min-width: 28px;
  min-height: 16px;
  padding: 0;
  border-radius: 999px;
  background: linear-gradient(#ffc15a, #f39a1f);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.7),
    0 1px 2px rgba(0, 0, 0, 0.18);
  display: flex;
  align-items: center;
  justify-content: center;
}

.orange-btn:active {
  transform: translateY(1px);
}

.orange-glyph.is-play {
  width: 0;
  height: 0;
  margin-left: 2px;
  border-style: solid;
  border-width: 4px 0 4px 7px;
  border-color: transparent transparent transparent #fff;
}

.orange-glyph.is-pause {
  width: 8px;
  height: 8px;
  border-left: 2.5px solid #fff;
  border-right: 2.5px solid #fff;
}

.dial {
  position: absolute;
  width: 80%;
  aspect-ratio: 1;
  left: 10%;
  top: 16%;
  border-radius: 50%;
  background: radial-gradient(circle at 50% 42%, #ffffff 0%, #fbfbfb 72%, #f2f2f2 100%);
  box-shadow:
    inset 0 0 0 1px rgba(0, 0, 0, 0.04),
    0 1px 2px rgba(0, 0, 0, 0.04);
  touch-action: none;
  user-select: none;
  cursor: grab;
  container-type: inline-size;
}

.dial.is-locked {
  cursor: default;
}

.dial.is-dragging {
  cursor: grabbing;
}

.dial:focus-visible,
.orange-btn:focus-visible,
.preset:focus-visible,
.fab:focus-visible,
.reset:focus-visible,
.todo-delete:focus-visible,
.todo-grip:focus-visible,
.silence:focus-visible,
.silence-panel:focus-visible {
  outline: 2px solid #2f9e4f;
  outline-offset: 2px;
}

.todo-input,
.todo-edit,
.todo-text,
.todo-add {
  &:focus,
  &:focus-visible {
    outline: none;
  }
}

.wedge {
  position: absolute;
  inset: 15%;
  border-radius: 50%;
  pointer-events: none;
}

.marks {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.tick-long {
  stroke: #b7bcc2;
  stroke-width: 1.6;
  stroke-linecap: round;
}

.tick-short {
  stroke: #d7dbdf;
  stroke-width: 1;
  stroke-linecap: round;
}

.marks text {
  fill: #8e949c;
  font-size: 8px;
  font-weight: 650;
  text-anchor: middle;
  dominant-baseline: central;
}

.motto {
  position: absolute;
  left: 16%;
  top: 61%;
  z-index: 1;
  width: 36%;
  margin: 0;
  text-align: left;
  color: #2c6b45;
  font-size: 4.3cqw;
  font-weight: 650;
  line-height: 1.25;
  letter-spacing: -0.02em;
  pointer-events: none;
}

.knob {
  position: absolute;
  z-index: 2;
  left: 50%;
  top: 50%;
  width: 18%;
  aspect-ratio: 1;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  pointer-events: none;
  background: radial-gradient(circle at 40% 35%, #ffe7b0 0%, #f0c56a 58%, #e3b45a 100%);
  box-shadow:
    -8px 10px 14px rgba(70, 55, 20, 0.16),
    inset 0 1px 0 rgba(255, 255, 255, 0.8);
}

.readout {
  margin: 12px 0 0;
  text-align: center;
  font-size: 28px;
  font-weight: 750;
  letter-spacing: 0.04em;
  font-variant-numeric: tabular-nums;
  color: #1f6b34;
  line-height: 1.1;
}

.readout.is-done {
  color: #c2410c;
}

.status {
  margin: 4px 0 0;
  text-align: center;
  font-size: 12px;
  line-height: 1.5;
  color: #66756c;
}

.presets {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}

.preset {
  flex: 1;
  min-width: 0;
  padding: 6px 4px;
  border-radius: 999px;
  border: 1px solid #d5e4d6;
  background: #fff;
  color: #246b38;
  font-size: 12px;
  font-weight: 650;
}

.preset.is-active {
  background: #2f9e4f;
  border-color: #2f9e4f;
  color: #fff;
}

.preset:disabled {
  opacity: 0.45;
  cursor: default;
}

.reset {
  display: block;
  width: 100%;
  margin-top: 6px;
  padding: 4px 0 0;
  color: #7b847e;
  font-size: 12px;
}

.todos {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid #e4ebe4;
}

.todos-title {
  margin: 0;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: #3d5346;
}

.todo-list {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 4px;
  max-height: 280px;
  margin: 8px 0 0;
  padding: 0;
  overflow: auto;
}

.todo-item {
  display: flex;
  align-items: flex-start;
  gap: 4px;
}

.todo-item.is-dragging {
  opacity: 0.45;
}

.todo-item.is-drag-over {
  box-shadow: inset 0 -2px 0 #2f9e4f;
}

.todo-grip {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  color: #8a948e;
  line-height: 1;
  cursor: grab;
  user-select: none;

  &:active {
    cursor: grabbing;
  }
}

.todo-check {
  display: flex;
  flex: none;
  align-items: flex-start;
  min-width: 0;
  color: #243028;
  font-size: 13px;
  line-height: 1.4;
}

.todo-index {
  flex: none;
  min-width: 1.4em;
  color: #3d5346;
  font-size: 13px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
}

.todo-item.is-done .todo-index {
  color: #8a948e;
}

.todo-check input {
  flex: none;
  width: 15px;
  height: 15px;
  margin: 2px 0 0;
  accent-color: #2f9e4f;
}

.todo-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-flow: row wrap;
  align-items: center;
  gap: 4px;
}

.todo-text {
  flex: 1;
  min-width: 4em;
  padding: 0;
  color: inherit;
  font: inherit;
  font-size: 13px;
  line-height: 1.4;
  text-align: left;
  overflow-wrap: anywhere;
  cursor: text;
}

.todo-text.is-done {
  color: #8a948e;
  text-decoration: line-through;
}

.todo-delete {
  flex: none;
  width: 22px;
  height: 22px;
  color: #8a948e;
  font-size: 16px;
  line-height: 1;
}

.todo-edit {
  flex: 1;
  width: auto;
  min-width: 4em;
  padding: 0;
  border: none;
  border-radius: 0;
  background: transparent;
  color: #243028;
  font: inherit;
  font-size: 13px;
  line-height: 1.4;
}

.todo-label-menu {
  position: relative;
  flex: none;
  max-width: 46%;
}

.todo-label-trigger {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  max-width: 100%;
  padding: 1px 8px;
  border: 1px solid var(--lc, #b7c4bb);
  border-radius: 999px;
  background: transparent;
  color: var(--lc, #66756c);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.45;

  &.is-on {
    background: var(--lc);
    color: #fff;
  }
}

.todo-label-trigger-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.todo-label-chevron {
  flex: none;
  transition: transform 0.15s;

  &.is-open {
    transform: rotate(180deg);
  }
}

.todo-label-options {
  position: fixed;
  z-index: 80;
  min-width: 148px;
  overflow: auto;
  padding: 4px;
  border: 1px solid #d5e4d6;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 10px 24px rgba(40, 30, 10, 0.16);
}

.todo-label-option {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 8px;
  color: var(--lc);
  font-size: 12px;
  line-height: 1.35;
  text-align: left;

  &.is-on {
    background: color-mix(in srgb, var(--lc) 16%, #fff);
    font-weight: 700;
  }
}

.todo-label-dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--lc);
}

.todo-labels {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  gap: 4px;
}

.todo-label {
  padding: 1px 8px;
  border: 1px solid var(--lc);
  border-radius: 999px;
  background: transparent;
  color: var(--lc);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.45;

  &.is-on {
    background: var(--lc);
    color: #fff;
  }

  &:disabled {
    opacity: 0.45;
    cursor: default;
  }
}

.todo-item.is-done .todo-label {
  opacity: 0.55;
}

.todo-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 6px;
  width: 100%;
  min-width: 0;
  margin-top: 8px;

  .todo-labels {
    grid-column: 1 / -1;
  }
}

.todo-input {
  width: 100%;
  min-width: 0;
  padding: 7px 10px;
  border: 1px solid #d5e4d6;
  border-radius: 999px;
  background: #fff;
  color: #243028;
  font-size: 13px;
}

.todo-input:disabled {
  background: #f3f4f2;
}

.todo-add {
  flex: none;
  padding: 7px 12px;
  border-radius: 999px;
  background: #2f9e4f;
  color: #fff;
  font-size: 12px;
  font-weight: 700;
}

.todo-add:disabled {
  opacity: 0.45;
  cursor: default;
}

.todo-note {
  margin: 6px 0 0;
  color: #66756c;
  font-size: 12px;
  line-height: 1.4;
}

.hint {
  margin: 6px 0 0;
  text-align: center;
  font-size: 12px;
  line-height: 1.45;
  color: #66756c;
}

.hint.is-warn {
  color: #b45309;
}

.panel-pop-enter-active {
  transition:
    opacity 0.2s ease,
    transform 0.22s cubic-bezier(0.34, 1.35, 0.64, 1);
}

.panel-pop-leave-active {
  transition:
    opacity 0.16s ease,
    transform 0.16s ease;
}

.panel-pop-enter-from,
.panel-pop-leave-to {
  transform: translateY(8px) scale(0.98);
}

@keyframes alarm-pulse {
  0%,
  100% {
    transform: scale(1);
  }
  50% {
    transform: scale(1.07);
  }
}

@media (prefers-reduced-motion: reduce) {
  .alarm.pulse,
  .panel-pop-enter-active,
  .panel-pop-leave-active {
    animation: none;
    transition: none;
  }
}
</style>
