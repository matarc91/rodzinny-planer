import { Capacitor, registerPlugin } from '@capacitor/core';
import { todayStr, addDaysStr, occursOnDate, getPeriodKey, isTaskDoneForPeriod } from './dateUtils.js';
import { extractTextSummaryFromDoc } from './noteMigration.js';
import { COLORS } from './constants.js';

const RodzinnyPlanerWidget = registerPlugin('RodzinnyPlanerWidget');

export function isAndroidNative() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

function resolveApiUrlForNative(apiClient) {
  const baseUrl = apiClient?.baseUrl || '';
  if (baseUrl.startsWith('http://') || baseUrl.startsWith('https://')) {
    return baseUrl;
  }
  if (typeof window !== 'undefined' && baseUrl.startsWith('/')) {
    return `${window.location.origin}${baseUrl}`;
  }
  return baseUrl;
}

function resolveEventColor(ev, peopleById, currentPersonId) {
  const ids = Array.isArray(ev?.personIds) ? ev.personIds.filter(Boolean) : [];
  if (ids.length === 0) return COLORS.accent;
  if (currentPersonId && ids.includes(currentPersonId)) {
    return peopleById.get(currentPersonId)?.color || COLORS.accent;
  }
  return peopleById.get(ids[0])?.color || COLORS.accent;
}

function formatPeopleMeta(personIds, peopleById, currentPersonId) {
  const ids = Array.isArray(personIds) ? personIds.filter(Boolean) : [];
  if (ids.length === 0) return '';
  if (currentPersonId && ids.length === 1 && ids[0] === currentPersonId) return '';
  const names = ids.map((id) => peopleById.get(id)?.name?.trim()).filter(Boolean);
  return names.join(', ');
}

function buildDayItems(data, dateStr, isToday, peopleById, currentPersonId) {
  const items = [];
  const tasks = Array.isArray(data?.tasks) ? data.tasks : [];
  const events = Array.isArray(data?.events) ? data.events : [];

  // 1. Zaległe zadania (tylko na dzisiejszym widoku)
  if (isToday) {
    const overdueTasks = tasks
      .filter(
        (t) =>
          (t.recurrence?.freq || 'none') === 'none' &&
          t.dueDate &&
          t.dueDate < dateStr &&
          !isTaskDoneForPeriod(t, dateStr)
      )
      .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));

    for (const t of overdueTasks) {
      const freq = t.recurrence?.freq || 'none';
      const personMeta = formatPeopleMeta(t.personIds, peopleById, currentPersonId);
      const metaParts = ['Zaległe'];
      if (t.dueDate) metaParts.push(t.dueDate.slice(5).split('-').reverse().join('.'));
      if (personMeta) metaParts.push(personMeta);

      items.push({
        type: 'task',
        id: String(t.id),
        title: String(t.title || ''),
        meta: metaParts.join(' • '),
        color: COLORS.accent,
        overdue: true,
        done: false,
        periodKey: getPeriodKey(freq, dateStr),
        targetDate: dateStr,
        tab: 'tasks',
      });
    }
  }

  // 2. Wydarzenia danego dnia (posortowane po godzinie)
  const dayEvents = events
    .filter((ev) => ev?.date && occursOnDate(ev, dateStr))
    .sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));

  for (const ev of dayEvents) {
    const personMeta = formatPeopleMeta(ev.personIds, peopleById, currentPersonId);
    const metaParts = [];
    metaParts.push(ev.time ? ev.time : 'Cały dzień');
    if (personMeta) metaParts.push(personMeta);

    items.push({
      type: 'event',
      id: String(ev.id),
      title: String(ev.title || ''),
      meta: metaParts.join(' • '),
      color: resolveEventColor(ev, peopleById, currentPersonId),
      overdue: false,
      done: false,
      periodKey: '',
      targetDate: dateStr,
      tab: 'calendar',
    });
  }

  // 3. Zadania na dany dzień (w tym cykliczne)
  const dayTasks = tasks
    .filter((t) => {
      if (!t?.dueDate) return false;
      const freq = t.recurrence?.freq || 'none';
      if (freq === 'none') {
        return t.dueDate === dateStr && !isTaskDoneForPeriod(t, dateStr);
      }
      if (t.dueDate > dateStr) return false;
      return !isTaskDoneForPeriod(t, dateStr) && (freq === 'daily' || occursOnDate({ ...t, date: t.dueDate }, dateStr) || t.dueDate <= dateStr);
    })
    .sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));

  for (const t of dayTasks) {
    const freq = t.recurrence?.freq || 'none';
    const personMeta = formatPeopleMeta(t.personIds, peopleById, currentPersonId);
    const metaParts = [];
    if (t.time) metaParts.push(t.time);
    if (personMeta) metaParts.push(personMeta);

    items.push({
      type: 'task',
      id: String(t.id),
      title: String(t.title || ''),
      meta: metaParts.join(' • '),
      color: resolveEventColor(t, peopleById, currentPersonId),
      overdue: false,
      done: false,
      periodKey: getPeriodKey(freq, dateStr),
      targetDate: dateStr,
      tab: 'tasks',
    });
  }

  return items;
}

export function buildWidgetPayload(data, profile, family) {
  const today = todayStr();
  const people = Array.isArray(data?.people) ? data.people : [];
  const peopleById = new Map(people.map((p) => [p.id, p]));
  const currentPersonId = profile?.person_id || null;

  const days = {};
  for (let offset = 0; offset < 3; offset++) {
    const dateStr = addDaysStr(today, offset);
    days[dateStr] = buildDayItems(data, dateStr, offset === 0, peopleById, currentPersonId);
  }

  const shoppingCount = (Array.isArray(data?.shopping) ? data.shopping : []).filter(
    (s) => s && !s.isCompleted
  ).length;

  let pinnedNote = '';
  if (data?.settings?.enableWall) {
    const pinned = (Array.isArray(data?.wall) ? data.wall : [])
      .filter((w) => w && w.isPinned)
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))[0];
    if (pinned) {
      const authorName = peopleById.get(pinned.personId)?.name?.trim();
      const rawText = extractTextSummaryFromDoc(pinned.text || pinned.content).replace(/\s+/g, ' ').trim();
      if (rawText) {
        pinnedNote = authorName ? `${authorName}: ${rawText}` : rawText;
      }
    }
  }

  return {
    familyName: family?.name || 'Rodzinny Planer',
    generatedAt: Date.now(),
    shoppingCount,
    pinnedNote,
    days,
  };
}

export async function syncAndroidWidget(data, profile, family, apiClient) {
  if (!isAndroidNative() || !data || !family?.id) return;
  try {
    const payload = buildWidgetPayload(data, profile, family);
    await RodzinnyPlanerWidget.syncWidgetData({
      payloadJson: JSON.stringify(payload),
      apiUrl: resolveApiUrlForNative(apiClient),
      authToken: apiClient?.token || '',
      familyId: String(family.id),
    });
  } catch (err) {
    console.warn('[WidgetBridge] Błąd synchronizacji danych widżetu:', err?.message || err);
  }
}

export async function reconcileWidgetPendingToggles(data, persistFn) {
  if (!isAndroidNative() || !data || typeof persistFn !== 'function') return false;
  try {
    const res = await RodzinnyPlanerWidget.getPendingToggles();
    const toggles = Array.isArray(res?.toggles) ? res.toggles : [];
    if (toggles.length === 0) return false;

    const tasks = Array.isArray(data.tasks) ? data.tasks : [];
    let changed = false;
    const toggleByKey = new Map();
    for (const item of toggles) {
      if (!item?.taskId || !item?.periodKey) continue;
      const mapKey = `${item.taskId}::${item.periodKey}`;
      const existing = toggleByKey.get(mapKey);
      if (!existing || (item.timestamp || 0) >= (existing.timestamp || 0)) {
        toggleByKey.set(mapKey, item);
      }
    }

    const nextTasks = tasks.map((task) => {
      let updatedTask = task;
      for (const item of toggleByKey.values()) {
        if (String(item.taskId) !== String(task.id)) continue;
        const prevCompletions =
          updatedTask.completions && typeof updatedTask.completions === 'object'
            ? { ...updatedTask.completions }
            : {};
        const isCurrentlyDone = Boolean(prevCompletions[item.periodKey]);
        const desiredDone = Boolean(item.done);
        if (isCurrentlyDone === desiredDone) continue;

        if (desiredDone) {
          prevCompletions[item.periodKey] = item.targetDate || todayStr();
        } else {
          delete prevCompletions[item.periodKey];
        }
        updatedTask = {
          ...updatedTask,
          completions: prevCompletions,
          completedAt: desiredDone ? (updatedTask.completedAt || new Date().toISOString()) : null,
        };
        changed = true;
      }
      return updatedTask;
    });

    if (changed) {
      await persistFn({ ...data, tasks: nextTasks });
    }

    const syncedItems = toggles.filter((t) => t?.synced);
    if (syncedItems.length > 0) {
      await RodzinnyPlanerWidget.clearPendingToggles({ items: syncedItems });
    } else if (changed) {
      await RodzinnyPlanerWidget.clearPendingToggles({ items: toggles });
    }

    return changed;
  } catch (err) {
    console.warn('[WidgetBridge] Błąd scalania odhaczeń z widżetu:', err?.message || err);
    return false;
  }
}

export async function clearAndroidWidget() {
  if (!isAndroidNative()) return;
  try {
    await RodzinnyPlanerWidget.clearWidgetData();
  } catch (err) {
    console.warn('[WidgetBridge] Błąd czyszczenia danych widżetu:', err?.message || err);
  }
}

export async function openExternalUrl(url) {
  if (!url) return;
  if (isAndroidNative()) {
    try {
      await RodzinnyPlanerWidget.openExternalUrl({ url });
      return;
    } catch (err) {
      console.warn('[WidgetBridge] Fallback openExternalUrl:', err?.message || err);
    }
  }
  window.location.href = url;
}
