import { useCallback, useEffect, useState } from 'react';
import { browserMountedAppBase } from '@tuturuuu/utils/shared-cookie';

const CONFIDENTIAL_COOKIE_NAME = 'finance-confidential-mode';
const CONFIDENTIAL_MODE_CHANGE_EVENT = 'finance-confidential-mode-change';

const INCLUDE_CONFIDENTIAL_COOKIE_NAME = 'finance-include-confidential';
const INCLUDE_CONFIDENTIAL_CHANGE_EVENT = 'finance-include-confidential-change';

export const FINANCE_HIDDEN_AMOUNT = '•••••';
export const FINANCE_HIDDEN_COMPACT_AMOUNT = '•••';

const getCookie = (name: string): string | null => {
  if (typeof document === 'undefined') return null;
  const nameEQ = `${name}=`;
  const cookies = document.cookie.split(';');
  for (let i = 0; i < cookies.length; i += 1) {
    let cookie = cookies[i];
    if (!cookie) continue;
    while (cookie.charAt(0) === ' ') cookie = cookie.substring(1);
    if (cookie.indexOf(nameEQ) === 0) {
      return cookie.substring(nameEQ.length);
    }
  }
  return null;
};

const setCookie = (name: string, value: string, days = 365) => {
  const expires = new Date();
  expires.setTime(expires.getTime() + days * 24 * 60 * 60 * 1000);
  const secure = window.location.protocol === 'https:' ? ';Secure' : '';
  document.cookie = `${name}=${value};expires=${expires.toUTCString()};path=${browserMountedAppBase() || '/'};SameSite=Lax${secure}`;
};

export function useFinanceConfidentialVisibility() {
  const [isConfidential, setIsConfidential] = useState(true);

  useEffect(() => {
    const saved = getCookie(CONFIDENTIAL_COOKIE_NAME);
    if (saved !== null) {
      setIsConfidential(saved === 'true');
    }

    const handleVisibilityChange = () => {
      const newValue = getCookie(CONFIDENTIAL_COOKIE_NAME);
      if (newValue !== null) {
        setIsConfidential(newValue === 'true');
      }
    };

    window.addEventListener(
      CONFIDENTIAL_MODE_CHANGE_EVENT,
      handleVisibilityChange
    );

    return () => {
      window.removeEventListener(
        CONFIDENTIAL_MODE_CHANGE_EVENT,
        handleVisibilityChange
      );
    };
  }, []);

  const setConfidential = useCallback((nextValue: boolean) => {
    setIsConfidential(nextValue);
    setCookie(CONFIDENTIAL_COOKIE_NAME, String(nextValue));
    window.dispatchEvent(new Event(CONFIDENTIAL_MODE_CHANGE_EVENT));
  }, []);

  const toggleConfidential = useCallback(() => {
    setConfidential(!isConfidential);
  }, [isConfidential, setConfidential]);

  return { isConfidential, setConfidential, toggleConfidential };
}

export function useFinanceIncludeConfidential() {
  const [includeConfidential, setIncludeConfidentialState] = useState(true);

  useEffect(() => {
    const saved = getCookie(INCLUDE_CONFIDENTIAL_COOKIE_NAME);
    if (saved !== null) {
      setIncludeConfidentialState(saved !== 'false');
    }

    const handleChange = () => {
      const nextValue = getCookie(INCLUDE_CONFIDENTIAL_COOKIE_NAME);
      if (nextValue !== null) {
        setIncludeConfidentialState(nextValue !== 'false');
      }
    };

    window.addEventListener(INCLUDE_CONFIDENTIAL_CHANGE_EVENT, handleChange);

    return () => {
      window.removeEventListener(
        INCLUDE_CONFIDENTIAL_CHANGE_EVENT,
        handleChange
      );
    };
  }, []);

  const setIncludeConfidential = useCallback((nextValue: boolean) => {
    setIncludeConfidentialState(nextValue);
    setCookie(INCLUDE_CONFIDENTIAL_COOKIE_NAME, String(nextValue));
    window.dispatchEvent(new Event(INCLUDE_CONFIDENTIAL_CHANGE_EVENT));
  }, []);

  const toggleIncludeConfidential = useCallback(() => {
    setIncludeConfidential(!includeConfidential);
  }, [includeConfidential, setIncludeConfidential]);

  return {
    includeConfidential,
    setIncludeConfidential,
    toggleIncludeConfidential,
  };
}
