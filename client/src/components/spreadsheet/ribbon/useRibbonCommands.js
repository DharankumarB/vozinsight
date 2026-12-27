import { useCallback, useRef } from 'react';

/**
 * Turns a plain handler map into a stable command dispatcher.
 *
 * The page builds a fresh `handlers` object on every render (it closes over
 * current state), but the ribbon's memoised children must not see a changing
 * `onCommand` identity. Reading the map through a ref keeps the returned
 * function referentially stable for the lifetime of the component, so switching
 * tabs or editing a cell never re-renders every command in the ribbon.
 */
export function useRibbonCommands(handlers) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  return useCallback((commandId, optionValue) => {
    const handler = handlersRef.current ? handlersRef.current[commandId] : null;
    if (typeof handler === 'function') handler(optionValue);
  }, []);
}

export default useRibbonCommands;
