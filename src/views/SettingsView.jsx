import { useState, useEffect, useCallback } from 'react';
import {
  LogOut,
  Wifi,
  Users,
  ChevronDown,
  ChevronRight,
  Plus,
  Pencil,
  Trash2,
  Sparkles,
  ToggleRight,
  ToggleLeft,
  Key,
  AlertCircle,
  Bell,
  CheckCircle,
  X,
  Terminal,
  RefreshCw,
  UserX,
  Calendar,
  Unlink,
} from 'lucide-react';
import { Chip } from '../components/ui/Chip.jsx';
import { AppLogsSection } from './AppLogsSection.jsx';
import { addLog } from '../utils/logger.js';
import { APP_VERSION } from '../utils/constants.js';
import { apiClient } from '../api.js';
import { openExternalUrl } from '../utils/widgetBridge.js';
import {
  isNativeApp,
  getNotificationPermission,
  checkPushSubscription,
  subscribeToPushNotifications,
  sendSystemNotification,
  unsubscribeFromPushNotifications,
} from '../utils/pushService.js';

export function SettingsView({
  family,
  profile,
  settings,
  onUpdateSettings,
  people,
  onAddPerson,
  onEditPerson,
  onDeletePerson,
  onSignOut,
  supabase,
  showToast,
  onLeaveFamily,
  onDeleteFamily,
  onDeleteUserAccount,
}) {
  const [expandedSection, setExpandedSection] = useState(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwdLoading, setPwdLoading] = useState(false);
  const [pwdMessage, setPwdMessage] = useState(null);
  const [notifErrorDetails, setNotifErrorDetails] = useState(null);
  const [notifLoading, setNotifLoading] = useState(false);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [notifPermission, setNotifPermission] = useState('default');
  const [gcalStatus, setGcalStatus] = useState(null);
  const [gcalLoading, setGcalLoading] = useState(false);
  const [gcalSyncing, setGcalSyncing] = useState(false);
  const [gcalError, setGcalError] = useState(null);
  const nativeAndroid = isNativeApp();

  const refreshGoogleCalendarStatus = useCallback(async () => {
    try {
      const status = await apiClient.googleCalendar.getStatus();
      setGcalStatus(status);
      setGcalError(null);
    } catch (err) {
      addLog('warn', `Błąd pobierania statusu Kalendarza Google: ${err?.message || err}`);
      setGcalError(err?.message || 'Nie udało się pobrać statusu Kalendarza Google.');
    }
  }, []);

  useEffect(() => {
    let active = true;
    apiClient.googleCalendar
      .getStatus()
      .then((status) => {
        if (!active) return;
        setGcalStatus(status);
        setGcalError(null);
      })
      .catch((err) => {
        if (!active) return;
        addLog('warn', `Błąd pobierania statusu Kalendarza Google: ${err?.message || err}`);
        setGcalError(err?.message || 'Nie udało się pobrać statusu Kalendarza Google.');
      });
    const handleGcalUpdated = () => refreshGoogleCalendarStatus();
    window.addEventListener('rp-gcal-updated', handleGcalUpdated);
    return () => {
      active = false;
      window.removeEventListener('rp-gcal-updated', handleGcalUpdated);
    };
  }, [refreshGoogleCalendarStatus]);

  const handleConnectGoogleCalendar = async () => {
    setGcalLoading(true);
    setGcalError(null);
    try {
      const platform = nativeAndroid ? 'android' : 'web';
      const res = await apiClient.googleCalendar.getAuthUrl(platform);
      if (res?.url) {
        await openExternalUrl(res.url);
      } else {
        throw new Error('Brak linku autoryzacji Google.');
      }
    } catch (err) {
      setGcalError(err?.message || 'Nie udało się rozpocząć łączenia z Google.');
      showToast?.('Błąd łączenia z Kalendarzem Google');
    } finally {
      setGcalLoading(false);
    }
  };

  const handleToggleGoogleSync = async () => {
    if (!gcalStatus?.connected) return;
    setGcalLoading(true);
    setGcalError(null);
    const nextEnabled = !gcalStatus.syncEnabled;
    try {
      await apiClient.googleCalendar.toggle(nextEnabled);
      setGcalStatus((prev) => (prev ? { ...prev, syncEnabled: nextEnabled } : prev));
      showToast?.(
        nextEnabled
          ? 'Włączono synchronizację z Kalendarzem Google'
          : 'Wstrzymano synchronizację z Kalendarzem Google'
      );
    } catch (err) {
      setGcalError(err?.message || 'Nie udało się zmienić ustawienia synchronizacji.');
    } finally {
      setGcalLoading(false);
    }
  };

  const handleSyncGoogleNow = async () => {
    setGcalSyncing(true);
    setGcalError(null);
    try {
      const res = await apiClient.googleCalendar.syncNow();
      await refreshGoogleCalendarStatus();
      if (res?.queued) {
        showToast?.('Synchronizacja już trwa w tle...');
      } else if (res?.stats) {
        const s = res.stats;
        showToast?.(`Zsynchronizowano: +${s.created}, ↻${s.updated}, -${s.deleted}`);
      } else {
        showToast?.('Synchronizacja zakończona');
      }
    } catch (err) {
      setGcalError(err?.message || 'Nie udało się zsynchronizować Kalendarza Google.');
      await refreshGoogleCalendarStatus();
    } finally {
      setGcalSyncing(false);
    }
  };

  const handleDisconnectGoogleCalendar = async () => {
    if (!confirm('Czy na pewno chcesz rozłączyć Kalendarz Google? Wpisy w Twoim kalendarzu Google nie zostaną usunięte.')) {
      return;
    }
    setGcalLoading(true);
    setGcalError(null);
    try {
      await apiClient.googleCalendar.disconnect();
      await refreshGoogleCalendarStatus();
      showToast?.('Rozłączono Kalendarz Google');
    } catch (err) {
      setGcalError(err?.message || 'Nie udało się rozłączyć Kalendarza Google.');
    } finally {
      setGcalLoading(false);
    }
  };

  const formatLastSynced = (iso) => {
    if (!iso) return 'Jeszcze nie synchronizowano';
    try {
      return new Date(iso).toLocaleString('pl-PL', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  const refreshNotificationStatus = useCallback(async () => {
    try {
      const perm = await getNotificationPermission();
      setNotifPermission(perm);

      const res = await checkPushSubscription();
      setPushSubscribed(res.subscribed);
      return { perm, subscribed: res.subscribed };
    } catch (err) {
      addLog('warn', `Błąd odświeżania statusu powiadomień: ${err?.message || err}`);
      return { perm: 'unsupported', subscribed: false };
    }
  }, []);

  const toggleSection = (sectionId) => {
    setExpandedSection((prev) => {
      const next = prev === sectionId ? null : sectionId;
      if (next === 'notifications') {
        refreshNotificationStatus();
      }
      if (next === 'google_calendar') {
        refreshGoogleCalendarStatus();
      }
      return next;
    });
  };

  useEffect(() => {
    let isMounted = true;
    let permStatusObj = null;

    async function initialLoad() {
      const { perm, subscribed } = await refreshNotificationStatus();
      if (isMounted) {
        setNotifPermission(perm);
        setPushSubscribed(subscribed);
      }
    }
    initialLoad();

    // Automatyczne nasłuchiwanie zmian uprawnień w systemie Android i przeglądarce
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'notifications' })
        .then((status) => {
          if (!isMounted) return;
          permStatusObj = status;
          status.onchange = () => {
            if (!isMounted) return;
            const updatedPerm = status.state === 'prompt' ? 'default' : status.state;
            setNotifPermission(updatedPerm);
            addLog('info', `Wykryto zmianę uprawnień powiadomień: ${updatedPerm}`);
            refreshNotificationStatus();
          };
        })
        .catch(() => {});
    }

    const handleVisibilityOrFocus = () => {
      if (isMounted) {
        refreshNotificationStatus();
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    return () => {
      isMounted = false;
      if (permStatusObj) {
        permStatusObj.onchange = null;
      }
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [refreshNotificationStatus]);

  const handleEnableNotifications = async () => {
    setNotifErrorDetails(null);
    setNotifLoading(true);
    addLog('info', 'Uruchomiono konfigurację powiadomień...');

    try {
      const sub = await subscribeToPushNotifications(supabase, profile, family?.id);
      const currentPerm = await getNotificationPermission();
      setNotifPermission(currentPerm);
      setPushSubscribed(Boolean(sub));
      showToast('Powiadomienia zostały włączone!');
      addLog('success', 'Pomyślnie włączono powiadomienia.');
    } catch (e) {
      const errFormatted = `${e.name || 'Błąd'}: ${e.message || e}`;
      addLog('error', `Błąd podczas włączania powiadomień: ${errFormatted}`);
      setNotifErrorDetails(e.message || 'Wystąpił problem z aktywacją powiadomień.');
      showToast('Nie udało się włączyć powiadomień.');
    } finally {
      setNotifLoading(false);
      refreshNotificationStatus();
    }
  };

  const handleSendTestNotification = async () => {
    setNotifErrorDetails(null);
    try {
      addLog('info', 'Wysyłanie testowego powiadomienia...');
      let serverSent = false;

      if (!nativeAndroid && supabase?.push?.send) {
        try {
          const res = await supabase.push.send({
            testOnly: true,
            title: 'Rodzinny Planer 🔔',
            body: 'Testowe powiadomienie Web Push z serwera działa prawidłowo!',
            url: '/?tab=settings',
          });
          if (res?.sentCount > 0) {
            serverSent = true;
            showToast('Wysłano testowe powiadomienie Web Push z serwera!');
            addLog('success', `Serwer wysłał testowe powiadomienie Web Push (sentCount=${res.sentCount}).`);
          } else {
            addLog('warn', 'Serwer nie wysłał Web Push (sentCount=0) – sprawdź subskrypcję lub ponów rejestrację.');
          }
        } catch (pushErr) {
          addLog('warn', `Błąd testowego Web Push z serwera: ${pushErr.message}`);
        }
      }

      if (!serverSent) {
        const shown = await sendSystemNotification('Rodzinny Planer 🔔', {
          body: nativeAndroid
            ? 'Testowe powiadomienie działa prawidłowo!'
            : 'Test lokalny działa, ale Web Push z serwera nie dotarł (sprawdź subskrypcję).',
          tab: 'settings',
        });

        if (shown) {
          showToast(
            nativeAndroid
              ? 'Wysłano testowe powiadomienie!'
              : 'Wyświetlono test lokalny (Web Push z serwera nie został wysłany).'
          );
        } else {
          setNotifErrorDetails('Najpierw włącz powiadomienia, aby przetestować ich wyświetlanie.');
          showToast('Powiadomienia nie są jeszcze włączone.');
        }
      }
    } catch (e) {
      addLog('error', `Błąd testu powiadomień: ${e.message}`);
      setNotifErrorDetails(e.message);
    }
  };

  const handleDisableNotifications = async () => {
    if (!confirm('Czy na pewno chcesz wyłączyć powiadomienia na tym urządzeniu?')) return;
    setNotifLoading(true);
    try {
      await unsubscribeFromPushNotifications(supabase);
      setPushSubscribed(false);
      showToast('Wyłączono powiadomienia na tym urządzeniu.');
    } catch (e) {
      showToast('Błąd wyłączania powiadomień: ' + e.message);
    } finally {
      setNotifLoading(false);
      refreshNotificationStatus();
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    if (!newPassword || newPassword.length < 6) {
      setPwdMessage({ type: 'error', text: 'Hasło musi mieć co najmniej 6 znaków.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdMessage({ type: 'error', text: 'Hasła nie są identyczne.' });
      return;
    }

    setPwdLoading(true);
    setPwdMessage(null);

    try {
      const { error } = (await supabase?.auth?.updateUser({ password: newPassword })) || {};
      if (error) {
        setPwdMessage({ type: 'error', text: error.message || 'Nie udało się zmienić hasła.' });
      } else {
        setPwdMessage({ type: 'success', text: 'Hasło zostało pomyślnie zmienione!' });
        setNewPassword('');
        setConfirmPassword('');
        if (showToast) showToast('Hasło zmienione pomyślnie!');
      }
    } catch {
      setPwdMessage({ type: 'error', text: 'Wystąpił błąd podczas zmiany hasła.' });
    } finally {
      setPwdLoading(false);
    }
  };

  return (
    <div className="space-y-4 animate-fadeIn pb-8">
      <div className="flex items-center justify-between px-1">
        <div>
          <h2 style={{ fontFamily: 'Fraunces' }} className="text-2xl font-bold text-stone-100">
            Ustawienia
          </h2>
          <p className="text-xs text-stone-400 mt-0.5">Zarządzaj profilem, rodziną i powiadomieniami</p>
        </div>
        <button
          onClick={onSignOut}
          className="px-3.5 py-2 bg-stone-800 rounded-xl border border-stone-700 text-xs font-bold flex items-center gap-2 hover:bg-red-900/30 hover:text-red-400 hover:border-red-800/50 transition active:scale-95"
        >
          <LogOut size={14} /> Wyloguj
        </button>
      </div>

      <div className="bg-[#1E1E22] border border-emerald-900/50 rounded-2xl p-4 flex items-center justify-between shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-emerald-950/80 border border-emerald-800/60 flex items-center justify-center shrink-0">
            <Wifi size={18} className="text-emerald-400" />
          </div>
          <div>
            <div className="text-sm font-bold text-emerald-400 flex items-center gap-2">
              Połączono z chmurą
              <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            </div>
            <div className="text-xs text-stone-400">Synchronizacja danych w czasie rzeczywistym jest aktywna.</div>
          </div>
        </div>
      </div>

      {/* SEKCJA 1: Twoja Rodzina */}
      <div className="bg-[#1E1E22] border border-[#33333C] rounded-2xl overflow-hidden transition-all shadow-sm">
        <button
          type="button"
          onClick={() => toggleSection('family')}
          className="w-full p-4 flex items-center justify-between text-left hover:bg-stone-800/40 transition active:bg-stone-800/70"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
              <Users size={18} />
            </div>
            <div>
              <div className="text-sm font-bold text-stone-100">Twoja rodzina</div>
              <div className="text-xs text-stone-400">
                {family?.name ? `${family.name} (kod: ${family.join_code || 'brak'})` : 'Dane Twojej grupy rodzinnej'}
              </div>
            </div>
          </div>
          <div className="text-stone-400 p-1">
            {expandedSection === 'family' ? <ChevronDown size={18} className="text-amber-400" /> : <ChevronRight size={18} />}
          </div>
        </button>

        {expandedSection === 'family' && (
          <div className="p-4 pt-3 border-t border-[#33333C] space-y-4 bg-stone-900/40">
            <div>
              <label className="text-xs font-semibold mb-1.5 block text-stone-400">Nazwa Rodziny</label>
              <input
                type="text"
                value={family?.name || ''}
                readOnly
                className="w-full border border-[#33333C] rounded-xl px-3.5 py-2 text-sm bg-stone-900 text-stone-300 cursor-not-allowed font-medium"
              />
            </div>
            <div>
              <label className="text-xs font-semibold mb-1.5 block text-stone-400">Kod dołączenia dla innych</label>
              <div className="text-lg font-mono font-bold tracking-widest text-amber-400 bg-amber-900/20 px-4 py-2.5 rounded-xl inline-block border border-amber-900/50">
                {family?.join_code}
              </div>
              <p className="text-[11px] text-stone-500 mt-1.5 leading-relaxed">
                Podaj ten kod innym domownikom, by dołączyli do tej rodziny na swoich telefonach.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* SEKCJA 2: Członkowie Rodziny */}
      <div className="bg-[#1E1E22] border border-[#33333C] rounded-2xl overflow-hidden transition-all shadow-sm">
        <button
          type="button"
          onClick={() => toggleSection('members')}
          className="w-full p-4 flex items-center justify-between text-left hover:bg-stone-800/40 transition active:bg-stone-800/70"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-blue-500/10 border border-blue-500/30 flex items-center justify-center text-blue-400 shrink-0">
              <Users size={18} />
            </div>
            <div>
              <div className="text-sm font-bold text-stone-100">Członkowie rodziny</div>
              <div className="text-xs text-stone-400">
                {people.length} {people.length === 1 ? 'osoba' : people.length < 5 ? 'osoby' : 'osób'} w grupie
              </div>
            </div>
          </div>
          <div className="text-stone-400 p-1">
            {expandedSection === 'members' ? <ChevronDown size={18} className="text-amber-400" /> : <ChevronRight size={18} />}
          </div>
        </button>

        {expandedSection === 'members' && (
          <div className="p-4 pt-3 border-t border-[#33333C] space-y-3 bg-stone-900/40">
            <div className="flex items-center justify-between pb-1">
              <span className="text-xs text-stone-400 font-medium">Lista domowników</span>
              <button
                onClick={onAddPerson}
                className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-stone-950 rounded-xl text-xs font-bold flex items-center gap-1 transition active:scale-95 shadow-sm"
              >
                <Plus size={14} /> Dodaj osobę
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2">
              {people.map((p) => {
                const isCurrent = profile?.person_id === p.id;
                return (
                  <div
                    key={p.id}
                    className={`bg-stone-900 border ${
                      isCurrent ? 'border-amber-500/40 bg-amber-500/5' : 'border-[#33333C]'
                    } rounded-xl p-3 flex items-center justify-between`}
                  >
                    <div className="flex items-center gap-3">
                      <Chip person={p} size="lg" />
                      <div>
                        <div className="text-sm font-bold text-stone-100 flex items-center gap-2">
                          {p.name}
                          {isCurrent && (
                            <span className="text-[10px] bg-amber-500/20 text-amber-400 px-1.5 py-0.5 rounded font-semibold">
                              To ja
                            </span>
                          )}
                        </div>
                        {isCurrent && (
                          <div className="text-[11px] text-stone-500 font-mono mt-0.5">ID: {p.id}</div>
                        )}
                      </div>
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        onClick={() => onEditPerson(p)}
                        className="p-2 text-stone-400 hover:text-stone-200 bg-stone-800 hover:bg-stone-700 rounded-lg transition"
                        title="Edytuj profil"
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        onClick={() => onDeletePerson(p.id)}
                        className="p-2 text-stone-400 hover:text-red-400 bg-stone-800 hover:bg-red-950/60 rounded-lg transition"
                        title="Usuń profil"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* SEKCJA: Moduły */}
      <div className="bg-[#1E1E22] border border-[#33333C] rounded-2xl p-4 space-y-3 shadow-sm">
        <h3 className="text-sm font-bold border-b border-[#33333C] pb-2 text-stone-100 flex items-center gap-2">
          <Sparkles size={16} className="text-amber-400" /> Moduły aplikacji
        </h3>
        <div className="flex items-center justify-between py-1">
          <div>
            <div className="text-sm font-semibold text-stone-200">Tablica (Lodówka)</div>
            <div className="text-xs text-stone-400">Wspólna przestrzeń na wiadomości i notatki domowników.</div>
          </div>
          <button
            type="button"
            onClick={() => onUpdateSettings({ ...settings, enableWall: !settings.enableWall })}
            className="p-1 transition active:scale-90"
          >
            {settings.enableWall ? (
              <ToggleRight size={32} className="text-amber-400" />
            ) : (
              <ToggleLeft size={32} className="text-stone-600" />
            )}
          </button>
        </div>
        <div className="flex items-center justify-between py-1 pt-2 border-t border-stone-800">
          <div>
            <div className="text-sm font-semibold text-stone-200">Planowanie Budżetu</div>
            <div className="text-xs text-stone-400">Miesięczny podział przychodów, stałych kosztów i limitów.</div>
          </div>
          <button
            type="button"
            onClick={() => onUpdateSettings({ ...settings, enableBudget: settings.enableBudget === false ? true : false })}
            className="p-1 transition active:scale-90"
          >
            {settings.enableBudget !== false ? (
              <ToggleRight size={32} className="text-amber-400" />
            ) : (
              <ToggleLeft size={32} className="text-stone-600" />
            )}
          </button>
        </div>
      </div>

      {/* SEKCJA 3: Ustawienia konta */}
      <div className="bg-[#1E1E22] border border-[#33333C] rounded-2xl overflow-hidden transition-all shadow-sm">
        <button
          type="button"
          onClick={() => toggleSection('account')}
          className="w-full p-4 flex items-center justify-between text-left hover:bg-stone-800/40 transition active:bg-stone-800/70"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-purple-500/10 border border-purple-500/30 flex items-center justify-center text-purple-400 shrink-0">
              <Key size={18} />
            </div>
            <div>
              <div className="text-sm font-bold text-stone-100">Ustawienia konta</div>
              <div className="text-xs text-stone-400">Zmiana hasła i dane logowania</div>
            </div>
          </div>
          <div className="text-stone-400 p-1">
            {expandedSection === 'account' ? <ChevronDown size={18} className="text-amber-400" /> : <ChevronRight size={18} />}
          </div>
        </button>

        {expandedSection === 'account' && (
          <div className="p-4 pt-3 border-t border-[#33333C] space-y-3.5 bg-stone-900/40">
            <form onSubmit={handleChangePassword} className="space-y-3">
              <div>
                <label className="text-xs font-semibold mb-1.5 block text-stone-400">Nowe hasło</label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Minimum 6 znaków"
                  className="w-full border border-[#33333C] rounded-xl px-3.5 py-2 text-sm bg-stone-900 text-stone-200 focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="text-xs font-semibold mb-1.5 block text-stone-400">Powtórz nowe hasło</label>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Wpisz ponownie nowe hasło"
                  className="w-full border border-[#33333C] rounded-xl px-3.5 py-2 text-sm bg-stone-900 text-stone-200 focus:outline-none focus:border-amber-500"
                />
              </div>
              {pwdMessage && (
                <div
                  className={`text-xs p-3 rounded-xl flex items-center gap-2 ${
                    pwdMessage.type === 'error'
                      ? 'bg-red-950/50 text-red-400 border border-red-900/50'
                      : 'bg-emerald-950/50 text-emerald-400 border border-emerald-900/50'
                  }`}
                >
                  <AlertCircle size={15} className="shrink-0" /> {pwdMessage.text}
                </div>
              )}
              <button
                type="submit"
                disabled={pwdLoading}
                className="px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-stone-950 rounded-xl text-xs font-bold transition disabled:opacity-50 active:scale-95 shadow-sm"
              >
                {pwdLoading ? 'Zapisywanie...' : 'Zmień hasło'}
              </button>
            </form>
          </div>
        )}
      </div>

      {/* SEKCJA 4: Powiadomienia */}
      <div className="bg-[#1E1E22] border border-[#33333C] rounded-2xl overflow-hidden transition-all shadow-sm">
        <button
          type="button"
          onClick={() => toggleSection('notifications')}
          className="w-full p-4 flex items-center justify-between text-left hover:bg-stone-800/40 transition active:bg-stone-800/70"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
              <Bell size={18} />
            </div>
            <div>
              <div className="text-sm font-bold text-stone-100">Powiadomienia</div>
              <div className="text-xs text-stone-400">
                {pushSubscribed
                  ? 'Aktywne na tym urządzeniu'
                  : notifPermission === 'denied'
                  ? 'Zablokowane w systemie'
                  : 'Wyłączone — kliknij, aby skonfigurować'}
              </div>
            </div>
          </div>
          <div className="text-stone-400 p-1">
            {expandedSection === 'notifications' ? (
              <ChevronDown size={18} className="text-amber-400" />
            ) : (
              <ChevronRight size={18} />
            )}
          </div>
        </button>

        {expandedSection === 'notifications' && (
          <div className="p-4 pt-3 border-t border-[#33333C] space-y-3.5 bg-stone-900/40">
            <div className="flex items-center justify-between bg-stone-900/90 p-3 rounded-xl border border-stone-800">
              <div className="flex items-center gap-2 text-xs font-semibold">
                {pushSubscribed ? (
                  <>
                    <CheckCircle size={16} className="text-emerald-400 shrink-0" />
                    <span className="text-emerald-400">Powiadomienia aktywne</span>
                  </>
                ) : notifPermission === 'denied' ? (
                  <>
                    <X size={16} className="text-red-400 shrink-0" />
                    <span className="text-red-400">Zablokowane w ustawieniach</span>
                  </>
                ) : notifPermission === 'unsupported' ? (
                  <>
                    <AlertCircle size={16} className="text-stone-500 shrink-0" />
                    <span className="text-stone-400">Nieobsługiwane na tym urządzeniu</span>
                  </>
                ) : (
                  <>
                    <AlertCircle size={16} className="text-amber-400 shrink-0" />
                    <span className="text-amber-400">Powiadomienia wyłączone</span>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={refreshNotificationStatus}
                className="text-[11px] text-stone-400 hover:text-stone-200 flex items-center gap-1 transition"
                title="Odśwież status uprawnień"
              >
                <RefreshCw size={12} className={notifLoading ? 'animate-spin' : ''} /> Odśwież
              </button>
            </div>

            {notifPermission === 'denied' && (
              <div className="bg-red-950/40 border border-red-800/60 p-3 rounded-xl text-xs text-red-200 space-y-1">
                <div className="font-bold flex items-center gap-1.5 text-red-300">
                  <X size={14} /> Brak zgody systemowej
                </div>
                <p className="leading-relaxed text-[11px] text-red-200/90">
                  {nativeAndroid
                    ? 'Wejdź w Ustawienia telefonu → Aplikacje → Rodzinny Planer → Powiadomienia → Zezwól, a następnie kliknij „Odśwież”.'
                    : 'Zezwól na powiadomienia w ustawieniach przeglądarki lub ekranu głównego (PWA), a następnie kliknij „Odśwież”.'}
                </p>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {!pushSubscribed ? (
                <button
                  type="button"
                  onClick={handleEnableNotifications}
                  disabled={notifLoading || notifPermission === 'unsupported'}
                  className="flex-1 py-2.5 px-4 bg-amber-500 text-stone-950 rounded-xl text-xs font-bold hover:bg-amber-400 transition flex items-center justify-center gap-1.5 disabled:opacity-50 min-w-[160px] active:scale-95 shadow-sm"
                >
                  <Bell size={14} />
                  {notifLoading ? 'Włączanie...' : 'Włącz powiadomienia'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleDisableNotifications}
                  disabled={notifLoading}
                  className="py-2.5 px-4 bg-stone-900 text-red-400 border border-red-900/40 rounded-xl text-xs font-semibold hover:bg-red-950/40 transition active:scale-95"
                >
                  Wyłącz powiadomienia
                </button>
              )}

              <button
                type="button"
                onClick={handleSendTestNotification}
                disabled={notifLoading || !pushSubscribed}
                className="py-2.5 px-3.5 bg-stone-800 text-stone-200 border border-stone-700 rounded-xl text-xs font-bold hover:bg-stone-700 transition flex items-center justify-center gap-1.5 disabled:opacity-40 active:scale-95"
              >
                <Bell size={14} /> Wyślij test
              </button>
            </div>

            {notifErrorDetails && (
              <div className="bg-red-950/50 border border-red-900/60 p-3 rounded-xl text-xs text-red-300 space-y-1">
                <div className="font-bold flex items-center gap-1 text-red-400">
                  <AlertCircle size={14} /> Problem z powiadomieniami:
                </div>
                <p className="leading-relaxed">{notifErrorDetails}</p>
              </div>
            )}

            <p className="text-[11px] text-stone-400 leading-relaxed bg-stone-900/70 p-3 rounded-xl border border-stone-800">
              {nativeAndroid
                ? 'Tryb natywny Android: powiadomienia o przypomnieniach i zmianach rodziny wyświetlają się bezpośrednio jako alerty systemowe.'
                : 'Tryb PWA: na iPhonie (Safari) dodaj aplikację do ekranu głównego („Udostępnij → Do ekranu początkowego”), aby otrzymywać powiadomienia Web Push w tle.'}
            </p>
          </div>
        )}
      </div>

      {/* SEKCJA 4B: Kalendarz Google (jednokierunkowa synchronizacja per użytkownik) */}
      <div className="bg-[#1E1E22] border border-[#33333C] rounded-2xl overflow-hidden transition-all shadow-sm">
        <button
          type="button"
          onClick={() => toggleSection('google_calendar')}
          className="w-full p-4 flex items-center justify-between text-left hover:bg-stone-800/40 transition active:bg-stone-800/70"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
              <Calendar size={18} />
            </div>
            <div>
              <div className="text-sm font-bold text-stone-100">Kalendarz Google</div>
              <div className="text-xs text-stone-400">
                {gcalStatus?.connected
                  ? gcalStatus.status === 'expired'
                    ? 'Połączenie wygasło — połącz ponownie'
                    : gcalStatus.syncEnabled
                    ? `Połączono${gcalStatus.googleEmail ? ` (${gcalStatus.googleEmail})` : ''}`
                    : 'Połączono (synchronizacja wstrzymana)'
                  : 'Jednokierunkowy eksport wydarzeń i zadań'}
              </div>
            </div>
          </div>
          <div className="text-stone-400 p-1">
            {expandedSection === 'google_calendar' ? (
              <ChevronDown size={18} className="text-amber-400" />
            ) : (
              <ChevronRight size={18} />
            )}
          </div>
        </button>

        {expandedSection === 'google_calendar' && (
          <div className="p-4 pt-3 border-t border-[#33333C] space-y-3.5 bg-stone-900/40">
            <p className="text-[11px] text-stone-400 leading-relaxed">
              Synchronizacja wypycha w jedną stronę (<strong className="text-stone-200">Planer → Google</strong>) wszystkie wydarzenia rodziny (cudze z prefiksem imienia) oraz Twoje zadania (<span className="font-mono">☐ / ☑</span>) do dedykowanego podkalendarza{' '}
              <strong className="text-stone-200">„{gcalStatus?.calendarName || 'Rodzinny Planer'}”</strong>. Zadania przypisane wyłącznie do innych domowników są pomijane.
            </p>

            {gcalStatus && !gcalStatus.configured && (
              <div className="bg-amber-950/40 border border-amber-800/50 p-3 rounded-xl text-xs text-amber-200 flex items-start gap-2">
                <AlertCircle size={15} className="text-amber-400 shrink-0 mt-0.5" />
                <span>
                  Backend nie ma jeszcze skonfigurowanych kluczy <code className="font-mono text-amber-300">GOOGLE_CLIENT_ID</code> i <code className="font-mono text-amber-300">GOOGLE_CLIENT_SECRET</code> w pliku <code className="font-mono">.env</code>.
                </span>
              </div>
            )}

            {gcalStatus?.connected ? (
              <>
                <div className="bg-stone-900/90 p-3 rounded-xl border border-stone-800 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold min-w-0">
                      {gcalStatus.status === 'expired' ? (
                        <>
                          <AlertCircle size={16} className="text-red-400 shrink-0" />
                          <span className="text-red-400">Dostęp wygasł</span>
                        </>
                      ) : gcalStatus.syncEnabled ? (
                        <>
                          <CheckCircle size={16} className="text-emerald-400 shrink-0" />
                          <span className="text-emerald-400 truncate">
                            {gcalStatus.googleEmail || 'Połączono z Google'}
                          </span>
                        </>
                      ) : (
                        <>
                          <AlertCircle size={16} className="text-amber-400 shrink-0" />
                          <span className="text-amber-400 truncate">
                            Synchronizacja wstrzymana
                          </span>
                        </>
                      )}
                    </div>

                    {gcalStatus.status !== 'expired' && (
                      <button
                        type="button"
                        onClick={handleToggleGoogleSync}
                        disabled={gcalLoading}
                        className="p-0.5 transition active:scale-90 shrink-0 disabled:opacity-50"
                        title={gcalStatus.syncEnabled ? 'Wstrzymaj synchronizację' : 'Włącz synchronizację'}
                      >
                        {gcalStatus.syncEnabled ? (
                          <ToggleRight size={30} className="text-amber-400" />
                        ) : (
                          <ToggleLeft size={30} className="text-stone-600" />
                        )}
                      </button>
                    )}
                  </div>

                  <div className="text-[11px] text-stone-400 flex items-center justify-between gap-2 pt-1 border-t border-stone-800/80">
                    <span>Ostatnia synchronizacja:</span>
                    <span className="font-mono text-stone-300">
                      {formatLastSynced(gcalStatus.lastSyncedAt)}
                    </span>
                  </div>
                </div>

                {(gcalStatus.lastError || gcalError) && (
                  <div className="bg-red-950/50 border border-red-900/60 p-3 rounded-xl text-xs text-red-300 flex items-start gap-2">
                    <AlertCircle size={14} className="text-red-400 shrink-0 mt-0.5" />
                    <span>{gcalError || gcalStatus.lastError}</span>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  {gcalStatus.status === 'expired' ? (
                    <button
                      type="button"
                      onClick={handleConnectGoogleCalendar}
                      disabled={gcalLoading || !gcalStatus.configured}
                      className="flex-1 py-2.5 px-4 bg-amber-500 text-stone-950 rounded-xl text-xs font-bold hover:bg-amber-400 transition flex items-center justify-center gap-1.5 disabled:opacity-50 active:scale-95"
                    >
                      <Calendar size={14} /> Połącz ponownie
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleSyncGoogleNow}
                      disabled={gcalSyncing || gcalLoading || !gcalStatus.syncEnabled}
                      className="flex-1 py-2.5 px-4 bg-amber-500 text-stone-950 rounded-xl text-xs font-bold hover:bg-amber-400 transition flex items-center justify-center gap-1.5 disabled:opacity-50 active:scale-95 min-w-[160px]"
                    >
                      <RefreshCw size={14} className={gcalSyncing ? 'animate-spin' : ''} />
                      {gcalSyncing ? 'Synchronizuję...' : 'Synchronizuj teraz'}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleDisconnectGoogleCalendar}
                    disabled={gcalLoading}
                    className="py-2.5 px-3.5 bg-stone-900 text-red-400 border border-red-900/40 rounded-xl text-xs font-semibold hover:bg-red-950/40 transition flex items-center justify-center gap-1.5 disabled:opacity-50 active:scale-95"
                  >
                    <Unlink size={14} /> Rozłącz
                  </button>
                </div>
              </>
            ) : (
              <>
                {gcalError && (
                  <div className="bg-red-950/50 border border-red-900/60 p-3 rounded-xl text-xs text-red-300 flex items-start gap-2">
                    <AlertCircle size={14} className="text-red-400 shrink-0 mt-0.5" />
                    <span>{gcalError}</span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleConnectGoogleCalendar}
                  disabled={gcalLoading || gcalStatus?.configured === false}
                  className="w-full py-2.5 px-4 bg-amber-500 text-stone-950 rounded-xl text-xs font-bold hover:bg-amber-400 transition flex items-center justify-center gap-2 disabled:opacity-50 active:scale-95 shadow-sm"
                >
                  <Calendar size={15} />
                  {gcalLoading ? 'Otwieranie Google...' : 'Połącz z Kalendarzem Google'}
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* SEKCJA 5: Logi Aplikacji */}
      <div className="bg-[#1E1E22] border border-[#33333C] rounded-2xl overflow-hidden transition-all shadow-sm">
        <button
          type="button"
          onClick={() => toggleSection('logs')}
          className="w-full p-4 flex items-center justify-between text-left hover:bg-stone-800/40 transition active:bg-stone-800/70"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
              <Terminal size={18} />
            </div>
            <div>
              <div className="text-sm font-bold text-stone-100">Logi Aplikacji i Diagnostyka</div>
              <div className="text-xs text-stone-400">Podgląd zdarzeń systemowych, błędów i synchronizacji</div>
            </div>
          </div>
          <div className="text-stone-400 p-1">
            {expandedSection === 'logs' ? <ChevronDown size={18} className="text-amber-400" /> : <ChevronRight size={18} />}
          </div>
        </button>

        {expandedSection === 'logs' && (
          <div className="p-4 pt-3 border-t border-[#33333C] bg-stone-900/40">
            <AppLogsSection />
          </div>
        )}
      </div>

      {/* SEKCJA 6: Strefa niebezpieczna */}
      <div className="bg-[#1E1E22] border border-red-900/40 rounded-2xl overflow-hidden transition-all shadow-sm">
        <button
          type="button"
          onClick={() => toggleSection('danger')}
          className="w-full p-4 flex items-center justify-between text-left hover:bg-red-950/20 transition active:bg-red-950/40"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-red-950/60 border border-red-900/60 flex items-center justify-center text-red-400 shrink-0">
              <Trash2 size={18} />
            </div>
            <div>
              <div className="text-sm font-bold text-red-400 flex items-center gap-1.5">Strefa niebezpieczna</div>
              <div className="text-xs text-stone-400">Odpięcie od rodziny, usuwanie konta lub usuwanie całej rodziny</div>
            </div>
          </div>
          <div className="text-stone-400 p-1">
            {expandedSection === 'danger' ? (
              <ChevronDown size={18} className="text-red-400" />
            ) : (
              <ChevronRight size={18} className="text-red-400/70" />
            )}
          </div>
        </button>

        {expandedSection === 'danger' && (
          <div className="p-4 pt-3 border-t border-red-900/40 space-y-4 bg-red-950/10">
            {/* Opcja 1: Tylko odpięcie od rodziny */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-stone-200 flex items-center gap-1.5">
                <Users size={14} className="text-amber-400" /> Odpięcie od bieżącej rodziny (Opuść rodzinę)
              </div>
              <p className="text-xs text-stone-400 leading-relaxed">
                Odłącza Twoje konto od rodziny <strong className="text-stone-200">{family?.name}</strong>. Twoje konto
                użytkownika pozostanie aktywne, a aplikacja przekieruje Cię do menu dołączenia z kodem lub stworzenia nowej rodziny.
              </p>
              <button
                type="button"
                onClick={onLeaveFamily}
                className="w-full py-2.5 bg-stone-900 border border-amber-500/40 text-amber-300 hover:bg-stone-800 text-xs font-bold rounded-xl transition flex items-center justify-center gap-2 active:scale-95 shadow-sm"
              >
                <Users size={15} /> Odepnij się od rodziny i przejdź do wyboru
              </button>
            </div>

            {/* Opcja 2: Usuwanie konta */}
            <div className="space-y-2 pt-3 border-t border-red-900/30">
              <div className="text-xs font-semibold text-stone-200 flex items-center gap-1.5">
                <UserX size={14} className="text-red-400" /> Usuwanie konta użytkownika
              </div>
              <p className="text-xs text-stone-400 leading-relaxed">
                Spowoduje wyczyszczenie Twoich prywatnych notatek, odpięcie profilu od członka rodziny oraz wylogowanie
                z aplikacji.
              </p>
              <button
                type="button"
                onClick={onDeleteUserAccount}
                className="w-full py-2.5 bg-red-950/60 border border-red-800/60 text-red-300 hover:bg-red-900 text-xs font-bold rounded-xl transition flex items-center justify-center gap-2 active:scale-95 shadow-sm"
              >
                <UserX size={15} /> Usuń moje konto i odepnij od rodziny
              </button>
            </div>

            {/* Opcja 3: Usuwanie całej rodziny */}
            <div className="space-y-2 pt-3 border-t border-red-900/30">
              <div className="text-xs font-semibold text-stone-200 flex items-center gap-1.5">
                <Trash2 size={14} className="text-red-400" /> Usuwanie całej rodziny
              </div>
              <p className="text-xs text-stone-400 leading-relaxed">
                Usunięcie rodziny spowoduje skasowanie całego wspólnego kalendarza, zadań, notatek i całej listy domowników
                z bazy.
              </p>
              <button
                type="button"
                onClick={onDeleteFamily}
                className="w-full py-2.5 bg-red-950/90 border border-red-800/90 text-red-400 hover:bg-red-900 text-xs font-bold rounded-xl transition flex items-center justify-center gap-2 active:scale-95 shadow-sm"
              >
                <Trash2 size={15} /> Usuń całą rodzinę i zresetuj dane
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
