import { useMemo } from 'react';
import { useRibbon } from './RibbonContext.jsx';
import { groupsForTab } from './ribbonConfig.js';
import { getRibbonTab } from './ribbonTabs.js';
import RibbonGroup from './RibbonGroup.jsx';

/**
 * The command area for the selected tab.
 *
 * Switching tabs only swaps the group set: the worksheet, its selection, its
 * scroll position and its loaded rows are owned by the page and are untouched.
 * The group list is memoised on the tab id so unrelated re-renders (a cell
 * commit, a filter change) do not rebuild the ribbon.
 */
export default function RibbonTabContent({ onCommand, context, idPrefix }) {
  const { selectedTabId } = useRibbon();
  const tab = getRibbonTab(selectedTabId);
  const groups = useMemo(() => groupsForTab(selectedTabId), [selectedTabId]);

  return (
    <div
      className="ribbon-content"
      role="tabpanel"
      id={`${idPrefix}-panel-${selectedTabId}`}
      aria-labelledby={`${idPrefix}-tab-${selectedTabId}`}
      tabIndex={0}
      data-active-tab={selectedTabId}
    >
      {groups.map((group) => (
        <RibbonGroup
          key={group.id}
          group={group}
          context={context}
          onCommand={onCommand}
        />
      ))}
      {!tab && <p className="ribbon-empty">No commands are configured for this tab.</p>}
    </div>
  );
}
