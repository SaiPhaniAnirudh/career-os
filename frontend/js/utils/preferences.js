// ─── Career OS: User Preferences & Currency Formatting ───
import { supabase } from '../auth.js';
import { store } from '../state.js';
export { CURRENCY_META, formatMoney } from './currency.js';

const STORAGE_KEY = 'career_os_preferences_v1';

const DEFAULT_PREFS = {
  currency: 'INR',
  preferredLocation: 'india',
  ttsRate: 1.0,
  ttsVoice: '',
};

export function getPreferences() {
  let savedLocal = {};
  try {
    if (typeof localStorage !== 'undefined') {
      savedLocal = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
    }
  } catch {
    savedLocal = {};
  }
  const userPrefs = store.get('user')?.user_metadata?.career_prefs || {};
  return { ...DEFAULT_PREFS, ...savedLocal, ...userPrefs };
}

export async function savePreferences(partial) {
  const merged = { ...getPreferences(), ...partial };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
    }
  } catch {
    // Ignore storage quota errors
  }

  try {
    const user = store.get('user');
    if (user) {
      const { data, error } = await supabase.auth.updateUser({
        data: { career_prefs: merged },
      });
      if (!error && data?.user) {
        store.set('user', data.user);
      }
    }
  } catch {
    // Keep local preference even if auth update fails
  }
  return merged;
}
