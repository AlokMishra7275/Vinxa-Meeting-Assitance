import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { TRANSLATIONS } from '../i18n/translations.js';
import { useAuth } from './AuthContext.jsx';

const STORAGE_KEY = 'vinxa_ui_lang';
const I18nContext = createContext(null);

function resolvePath(obj, dotPath) {
  return String(dotPath || '')
    .split('.')
    .reduce((acc, part) => (acc && acc[part] !== undefined ? acc[part] : undefined), obj);
}

export function I18nProvider({ children }) {
  const { user } = useAuth();
  const [interfaceLanguage, setInterfaceLanguageState] = useState(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === 'hi' ? 'hi' : 'en';
  });

  useEffect(() => {
    const prefLang = user?.preferences?.interfaceLanguage;
    if (prefLang === 'en' || prefLang === 'hi') {
      setInterfaceLanguageState(prefLang);
      localStorage.setItem(STORAGE_KEY, prefLang);
    }
  }, [user?.preferences?.interfaceLanguage]);

  const setInterfaceLanguage = useCallback((lang) => {
    const normalized = lang === 'hi' ? 'hi' : 'en';
    setInterfaceLanguageState(normalized);
    localStorage.setItem(STORAGE_KEY, normalized);
  }, []);

  const t = useCallback(
    (key, vars = {}) => {
      const currentDict = TRANSLATIONS[interfaceLanguage] || TRANSLATIONS.en;
      let template = resolvePath(currentDict, key);
      if (template === undefined) {
        template = resolvePath(TRANSLATIONS.en, key);
      }
      if (typeof template !== 'string') {
        return key;
      }
      return template.replace(/\{(\w+)\}/g, (_, k) =>
        vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : `{${k}}`
      );
    },
    [interfaceLanguage]
  );

  return (
    <I18nContext.Provider value={{ interfaceLanguage, setInterfaceLanguage, t }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used inside I18nProvider');
  }
  return ctx;
}
