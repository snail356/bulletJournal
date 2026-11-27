export interface PomodoroTodo {
  id: string;
  text: string;
  done: boolean;
}

export const POMODORO_TODO_LIMIT = 30;
export const POMODORO_TODO_TEXT_MAX = 80;

function isTodo(value: unknown): value is PomodoroTodo {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<PomodoroTodo>;
  return typeof record.id === "string" && typeof record.text === "string";
}

export function sanitizeTodos(raw: unknown): PomodoroTodo[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const todos: PomodoroTodo[] = [];
  for (const item of raw) {
    if (!isTodo(item)) continue;
    const id = item.id.trim();
    const text = item.text.trim().slice(0, POMODORO_TODO_TEXT_MAX);
    if (!id || !text || seen.has(id)) continue;
    seen.add(id);
    todos.push({ id, text, done: item.done === true });
    if (todos.length >= POMODORO_TODO_LIMIT) break;
  }
  return todos;
}

export function addPomodoroTodo(
  list: PomodoroTodo[],
  text: string,
  id: string,
): PomodoroTodo[] {
  const trimmed = text.trim().slice(0, POMODORO_TODO_TEXT_MAX);
  const nextId = id.trim();
  if (!trimmed || !nextId || list.length >= POMODORO_TODO_LIMIT) return list;
  if (list.some((item) => item.id === nextId)) return list;
  return [...list, { id: nextId, text: trimmed, done: false }];
}

export function togglePomodoroTodo(
  list: PomodoroTodo[],
  id: string,
): PomodoroTodo[] {
  const index = list.findIndex((item) => item.id === id);
  if (index < 0) return list;
  return list.map((item) =>
    item.id === id ? { ...item, done: !item.done } : item,
  );
}

export function removePomodoroTodo(
  list: PomodoroTodo[],
  id: string,
): PomodoroTodo[] {
  if (!list.some((item) => item.id === id)) return list;
  return list.filter((item) => item.id !== id);
}
