import { useCallback, useRef } from 'react';
import { useRibbon } from './RibbonContext.jsx';

/**
 * The ribbon tab strip.
 *
 * Implements the WAI-ARIA tab pattern: one tab is in the tab order at a time
 * (roving tabindex), Left/Right move between tabs, Home/End jump to the ends,
 * and moving focus also selects the tab.
 */
export default function RibbonTabs({ tabs, idPrefix }) {
  const { selectedTabId, selectTab } = useRibbon();
  const tabRefs = useRef([]);

  const moveFocus = useCallback((index) => {
    const target = tabRefs.current[index];
    if (target) target.focus();
  }, []);

  function handleKeyDown(event, index) {
    const last = tabs.length - 1;
    let next = null;
    if (event.key === 'ArrowRight') next = index === last ? 0 : index + 1;
    else if (event.key === 'ArrowLeft') next = index === 0 ? last : index - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    if (next === null) return;
    event.preventDefault();
    selectTab(tabs[next].id);
    moveFocus(next);
  }

  return (
    <div className="ribbon-tabs" role="tablist" aria-label="VozGrid ribbon" aria-orientation="horizontal">
      {tabs.map((tab, index) => {
        const selected = tab.id === selectedTabId;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${tab.id}`}
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel-${tab.id}`}
            tabIndex={selected ? 0 : -1}
            className={`ribbon-tab${selected ? ' selected' : ''}`}
            ref={(element) => { tabRefs.current[index] = element; }}
            onClick={() => selectTab(tab.id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
