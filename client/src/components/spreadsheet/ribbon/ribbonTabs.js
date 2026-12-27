/**
 * Ribbon tab definitions.
 *
 * The tab strip is data, not markup: adding or reordering a tab means editing
 * this list and adding the matching group set in `ribbonConfig.js`. Nothing else
 * in the ribbon needs to change.
 */

export const RIBBON_TABS = Object.freeze([
  { id: 'home', label: 'Home' },
  { id: 'insert', label: 'Insert' },
  { id: 'page-layout', label: 'Page Layout' },
  { id: 'formulas', label: 'Formulas' },
  { id: 'data', label: 'Data' },
  { id: 'review', label: 'Review' },
  { id: 'view', label: 'View' },
]);

export const DEFAULT_RIBBON_TAB = 'home';

/** Returns the tab definition for `id`, or null when it is not a ribbon tab. */
export function getRibbonTab(id) {
  return RIBBON_TABS.find((tab) => tab.id === id) || null;
}

/** True when `id` names a real ribbon tab. */
export function isRibbonTab(id) {
  return RIBBON_TABS.some((tab) => tab.id === id);
}

export default RIBBON_TABS;
