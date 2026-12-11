import { useState, useCallback, useSyncExternalStore } from 'react';

const storageChangeEvent = 'unissential-local-storage-change';

function subscribeToStorage(onChange: () => void) {
  window.addEventListener('storage', onChange);
  window.addEventListener(storageChangeEvent, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(storageChangeEvent, onChange);
  };
}

/**
 * Custom hook for managing local storage
 */
export function useLocalStorage<T>(key: string, initialValue: T) {
  const [state, setState] = useState<{ key: string; snapshot: string | null; value: T }>({
    key,
    snapshot: null,
    value: initialValue,
  });
  const getSnapshot = useCallback(() => {
    try {
      return window.localStorage.getItem(key);
    } catch (error) {
      console.error('Error retrieving value from localStorage:', error);
      return null;
    }
  }, [key]);
  const snapshot = useSyncExternalStore(subscribeToStorage, getSnapshot, () => null);

  if (state.key !== key || state.snapshot !== snapshot) {
    let value = state.value;
    try {
      if (snapshot) value = JSON.parse(snapshot);
    } catch (error) {
      console.error('Error retrieving value from localStorage:', error);
    }
    setState({ key, snapshot, value });
  }
  const storedValue = state.value;

  // Return a wrapped version of useState's setter function that persists
  const setValue = useCallback(
    (value: T | ((val: T) => T)) => {
      try {
        const valueToStore = value instanceof Function ? value(storedValue) : value;
        setState((current) => ({ ...current, value: valueToStore }));
        if (typeof window !== 'undefined') {
          window.localStorage.setItem(key, JSON.stringify(valueToStore));
          window.dispatchEvent(new Event(storageChangeEvent));
        }
      } catch (error) {
        console.error('Error storing value in localStorage:', error);
      }
    },
    [key, storedValue]
  );

  return [storedValue, setValue] as const;
}
