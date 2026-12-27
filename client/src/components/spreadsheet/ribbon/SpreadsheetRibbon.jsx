import { useCallback, useMemo, useState } from 'react';
import { RibbonContext } from './RibbonContext.jsx';
import { RIBBON_TABS, DEFAULT_RIBBON_TAB, isRibbonTab } from './ribbonTabs.js';
import RibbonTabs from './RibbonTabs.jsx';
import RibbonTabContent from './RibbonTabContent.jsx';

/**
 * VozGrid ribbon shell.
 *
 * Owns the selected-tab state and publishes it through context. Rendering is
 * split into the tab strip and the tab panel; the command set itself lives in
 * `ribbonConfig.js`, so the ribbon is configured rather than hard-coded.
 *
 * `onCommand(commandId, optionValue)` is the only way out: the ribbon never
 * touches worksheet data, it only reports which command was activated.
 */
export default function SpreadsheetRibbon({
  onCommand,
  context = {},
  className = '',
  idPrefix = 'vozgrid-ribbon',
  initialTab = DEFAULT_RIBBON_TAB,
}) {
  const [selectedTabId, setSelectedTabId] = useState(isRibbonTab(initialTab) ? initialTab : DEFAULT_RIBBON_TAB);

  const selectTab = useCallback((tabId) => {
    if (!isRibbonTab(tabId)) return;
    setSelectedTabId(tabId);
  }, []);

  const shared = useMemo(() => ({ selectedTabId, selectTab }), [selectedTabId, selectTab]);

  return (
    <RibbonContext.Provider value={shared}>
      <div className={`ribbon${className ? ` ${className}` : ''}`} data-selected-tab={selectedTabId}>
        <RibbonTabs tabs={RIBBON_TABS} idPrefix={idPrefix} />
        <RibbonTabContent onCommand={onCommand} context={context} idPrefix={idPrefix} />
      </div>
    </RibbonContext.Provider>
  );
}
