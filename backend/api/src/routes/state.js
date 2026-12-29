import express from 'express';
import { query, pool } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { broadcastToFamily } from '../services/websocket.js';
import { sendPushToFamily } from '../services/webpush.js';
import {
  getPeriodKey,
  getZonedTodayYmd,
  scheduleGoogleSyncForFamily,
} from '../services/googleCalendar.js';

const router = express.Router({ mergeParams: true });

// GET /api/families/:id/state — Pobierz aktualny stan
router.get('/', requireAuth, async (req, res) => {
  const { id: familyId } = req.params;

  try {
    // Sprawdź dostęp
    const memberCheck = await query(
      'SELECT id FROM profiles WHERE family_id = $1 AND (user_id = $2 OR id = $2)',
      [familyId, req.userId]
    );
    if (memberCheck.rows.length === 0) {
      return res.status(403).json({ error: 'Brak dostępu do tej rodziny' });
    }

    const result = await query(
      'SELECT data, updated_at FROM family_state WHERE family_id = $1',
      [familyId]
    );

    if (result.rows.length === 0) {
      // Inicjalizuj pusty stan jeśli nie istnieje
      await query(
        'INSERT INTO family_state (family_id, data) VALUES ($1, $2)',
        [familyId, JSON.stringify({})]
      );
      return res.json({ data: {}, updatedAt: null });
    }

    res.json({
      data: result.rows[0].data,
      updatedAt: result.rows[0].updated_at
    });
  } catch (err) {
    console.error('Get state error:', err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// PUT /api/families/:id/state — Zapisz stan + broadcast WebSocket + (opcjonalnie) push
router.put('/', requireAuth, async (req, res) => {
  const { id: familyId } = req.params;
  const { data, pushNotification } = req.body;

  if (data === undefined) return res.status(400).json({ error: 'Pole data jest wymagane' });

  try {
    // Sprawdź dostęp
    const memberCheck = await query(
      'SELECT id FROM profiles WHERE family_id = $1 AND (user_id = $2 OR id = $2)',
      [familyId, req.userId]
    );
    if (memberCheck.rows.length === 0) {
      return res.status(403).json({ error: 'Brak dostępu do tej rodziny' });
    }

    // Upsert stanu
    const result = await query(
      `INSERT INTO family_state (family_id, data, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (family_id) DO UPDATE
       SET data = $2, updated_at = NOW()
       RETURNING updated_at`,
      [familyId, JSON.stringify(data)]
    );

    const updatedAt = result.rows[0].updated_at;

    // Broadcast przez WebSocket do innych członków rodziny
    broadcastToFamily(
      familyId,
      { type: 'state_update', data, updatedAt, updatedBy: req.userId },
      req.ws // wyłącz nadawcę (jest ustawiane w index.js dla żądań WS-aware)
    );

    // Asynchroniczna synchronizacja do Google Calendar w tle (per użytkownik)
    scheduleGoogleSyncForFamily(familyId, data);

    // Opcjonalne push powiadomienie (np. przy dodaniu zadania)
    if (pushNotification) {
      const { title, body, url } = pushNotification;
      // Wyślij tylko do innych członków rodziny (nie do nadawcy)
      sendPushToFamily(familyId, req.userId, { title, body, url }).catch(err => {
        console.warn('Push notification failed (non-critical):', err.message);
      });
    }

    res.json({ success: true, updatedAt });
  } catch (err) {
    console.error('Put state error:', err);
    res.status(500).json({ error: 'Błąd serwera' });
  }
});

// POST /api/families/:id/state/tasks/:taskId/toggle — Atomowe przełączanie zadania (m.in. dla widżetu Android)
router.post('/tasks/:taskId/toggle', requireAuth, async (req, res) => {
  const { id: familyId, taskId } = req.params;
  const { periodKey: bodyPeriodKey, targetDate: bodyTargetDate, desiredDone } = req.body || {};

  let client;
  try {
    const memberCheck = await query(
      'SELECT id FROM profiles WHERE family_id = $1 AND (user_id = $2 OR id = $2)',
      [familyId, req.userId]
    );
    if (memberCheck.rows.length === 0) {
      return res.status(403).json({ error: 'Brak dostępu do tej rodziny' });
    }

    client = await pool.connect();
    await client.query('BEGIN');

    const stateRes = await client.query(
      'SELECT data FROM family_state WHERE family_id = $1 FOR UPDATE',
      [familyId]
    );

    if (stateRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Stan rodziny nie istnieje' });
    }

    const data = stateRes.rows[0].data || {};
    const tasks = Array.isArray(data.tasks) ? data.tasks : [];
    const taskIdx = tasks.findIndex((t) => t && String(t.id) === String(taskId));

    if (taskIdx === -1) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Nie znaleziono zadania' });
    }

    const task = tasks[taskIdx];
    const freq = task.recurrence?.freq || 'none';
    const targetDate =
      typeof bodyTargetDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(bodyTargetDate)
        ? bodyTargetDate.slice(0, 10)
        : getZonedTodayYmd();
    const periodKey =
      typeof bodyPeriodKey === 'string' && bodyPeriodKey.trim()
        ? bodyPeriodKey.trim()
        : getPeriodKey(freq, targetDate);

    const prevCompletions = task.completions && typeof task.completions === 'object'
      ? { ...task.completions }
      : {};
    const currentlyDone = Boolean(prevCompletions[periodKey]);
    const nextDone = typeof desiredDone === 'boolean' ? desiredDone : !currentlyDone;

    if (nextDone) {
      prevCompletions[periodKey] = targetDate;
    } else {
      delete prevCompletions[periodKey];
    }

    const nextTasks = [...tasks];
    nextTasks[taskIdx] = {
      ...task,
      completions: prevCompletions,
      completedAt: nextDone ? (task.completedAt || new Date().toISOString()) : null,
    };

    const nextData = {
      ...data,
      tasks: nextTasks,
      lastUpdatedAt: Date.now(),
    };

    const updateRes = await client.query(
      'UPDATE family_state SET data = $1, updated_at = NOW() WHERE family_id = $2 RETURNING updated_at',
      [JSON.stringify(nextData), familyId]
    );

    await client.query('COMMIT');

    const updatedAt = updateRes.rows[0]?.updated_at || new Date().toISOString();

    broadcastToFamily(
      familyId,
      { type: 'state_update', data: nextData, updatedAt, updatedBy: req.userId },
      req.ws
    );

    scheduleGoogleSyncForFamily(familyId, nextData);

    res.json({
      success: true,
      taskId: String(taskId),
      done: nextDone,
      periodKey,
      updatedAt,
    });
  } catch (err) {
    if (client) {
      await client.query('ROLLBACK').catch(() => {});
    }
    console.error('Toggle task error:', err);
    res.status(500).json({ error: 'Błąd serwera podczas zmiany statusu zadania' });
  } finally {
    if (client) {
      client.release();
    }
  }
});

export default router;
