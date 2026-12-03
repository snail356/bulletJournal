export interface PomodoroTodo {
  id: string;
  text: string;
  done: boolean;
  /** 任務標籤 id，可為空。 */
  labelIds: string[];
}

export const POMODORO_TODO_LIMIT = 30;
export const POMODORO_TODO_TEXT_MAX = 80;
export const POMODORO_TODO_LABEL_LIMIT = 20;

export function sanitizeLabelIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= POMODORO_TODO_LABEL_LIMIT) break;
  }
  return ids;
}

function sameLabelIds(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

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
    todos.push({
      id,
      text,
      done: item.done === true,
      labelIds: sanitizeLabelIds(item.labelIds),
    });
    if (todos.length >= POMODORO_TODO_LIMIT) break;
  }
  return orderPomodoroTodos(todos);
}

/** 未完成在前、已完成在後，兩邊各自維持原本順序。 */
export function orderPomodoroTodos(list: PomodoroTodo[]): PomodoroTodo[] {
  const open: PomodoroTodo[] = [];
  const done: PomodoroTodo[] = [];
  for (const item of list) {
    if (item.done) done.push(item);
    else open.push(item);
  }
  const ordered = [...open, ...done];
  const unchanged = ordered.every((item, index) => item === list[index]);
  return unchanged ? list : ordered;
}

export function addPomodoroTodo(
  list: PomodoroTodo[],
  text: string,
  id: string,
  labelIds: readonly string[] = [],
): PomodoroTodo[] {
  const trimmed = text.trim().slice(0, POMODORO_TODO_TEXT_MAX);
  const nextId = id.trim();
  if (!trimmed || !nextId || list.length >= POMODORO_TODO_LIMIT) return list;
  if (list.some((item) => item.id === nextId)) return list;
  const item: PomodoroTodo = {
    id: nextId,
    text: trimmed,
    done: false,
    labelIds: sanitizeLabelIds(labelIds),
  };
  const firstDone = list.findIndex((entry) => entry.done);
  if (firstDone < 0) return [...list, item];
  return [...list.slice(0, firstDone), item, ...list.slice(firstDone)];
}

export function updatePomodoroTodo(
  list: PomodoroTodo[],
  id: string,
  text: string,
): PomodoroTodo[] {
  const trimmed = text.trim().slice(0, POMODORO_TODO_TEXT_MAX);
  if (!trimmed) return list;
  const index = list.findIndex((item) => item.id === id);
  if (index < 0 || list[index].text === trimmed) return list;
  return list.map((item) => (item.id === id ? { ...item, text: trimmed } : item));
}

export function setPomodoroTodoLabels(
  list: PomodoroTodo[],
  id: string,
  labelIds: readonly string[],
): PomodoroTodo[] {
  const index = list.findIndex((item) => item.id === id);
  if (index < 0) return list;
  const nextIds = sanitizeLabelIds(labelIds);
  const current = list[index].labelIds ?? [];
  if (sameLabelIds(current, nextIds)) return list;
  return list.map((item) => (item.id === id ? { ...item, labelIds: nextIds } : item));
}

export function togglePomodoroTodo(
  list: PomodoroTodo[],
  id: string,
): PomodoroTodo[] {
  const index = list.findIndex((item) => item.id === id);
  if (index < 0) return list;
  const current = list[index];
  const next = { ...current, done: !current.done };
  const rest = list.filter((item) => item.id !== id);
  if (next.done) return [...rest, next];
  const firstDone = rest.findIndex((item) => item.done);
  if (firstDone < 0) return [...rest, next];
  return [...rest.slice(0, firstDone), next, ...rest.slice(firstDone)];
}

export function removePomodoroTodo(
  list: PomodoroTodo[],
  id: string,
): PomodoroTodo[] {
  if (!list.some((item) => item.id === id)) return list;
  return list.filter((item) => item.id !== id);
}
