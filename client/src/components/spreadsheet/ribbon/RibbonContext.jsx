import { createContext, useContext } from 'react';

/**
 * Shared ribbon state.
 *
 * The selected tab lives here rather than being threaded through props, so the
 * tab strip and the tab panel both read one source of truth and the panel can
 * memoise its group set against a single value.
 */
export const RibbonContext = createContext(null);

/** Reads the shared ribbon state. Throws outside a <SpreadsheetRibbon>. */
export function useRibbon() {
  const context = useContext(RibbonContext);
  if (!context) {
    throw new Error('useRibbon must be used inside <SpreadsheetRibbon>');
  }
  return context;
}

export default RibbonContext;
