import { useEffect, useRef, useState } from 'react';
import { PALETTE, BORDER_PALETTE } from '../cellStyle.js';
import { resolveDisabled, resolveDisabledReason } from './ribbonConfig.js';

/**
 * A colour command: font colour, fill colour and border colour.

 * The palette is chosen by the command: `command.palette: 'border'` selects the
 * border ramp, everything else uses the fill ramp. Borders are drawn on top of
 * a fill, so their swatches are deliberately darker and include both ink and
 * white endpoints.
 *
 * The trigger keeps a stable accessible name so it is findable by assistive
 * technology and by tests, and shows the colour currently applied to the active
 * cell as a swatch. The panel offers a small legible palette, an "Automatic"
 * entry that removes the colour, and a native colour input for anything else.
 *
 * Choosing a colour calls `onCommand(command.id, value)` with a hex string, or
 * `null` for Automatic. The page — not this component — decides what that means
 * for the selected cells.
 */
export default function RibbonColorPicker({ command, context, onCommand }) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);
  const disabled = resolveDisabled(command, context);
  const current = typeof command.currentColor === 'function'
    ? command.currentColor(context || {})
    : '';
  const palette = command.palette === 'border' ? BORDER_PALETTE : PALETTE;
  const defaultCustom = command.palette === 'border' ? '#4a4455' : '#7a4cff';

  useEffect(() => {
    if (!open) return undefined;
    function handlePointer(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) setOpen(false);
    }
    function handleKey(event) {
      if (event.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  function choose(value) {
    setOpen(false);
    onCommand(command.id, value);
  }

  const tooltip = disabled
    ? `${command.label} — ${resolveDisabledReason(command, context)}`
    : command.label;

  return (
    <div className="ribbon-color" ref={containerRef}>
      <button
        type="button"
        className={`ribbon-command ribbon-color-trigger${open ? ' open' : ''}${current ? '' : ' unset'}`}
        disabled={disabled}
        aria-label={command.label}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={tooltip}
        onClick={() => setOpen((value) => !value)}
      >
        <span
          className="ribbon-color-swatch"
          style={current ? { background: current } : undefined}
          aria-hidden="true"
        />
        <span className="ribbon-command-label">{command.label}</span>
      </button>

      {open && (
        <div className="ribbon-color-panel" role="dialog" aria-label={`${command.label} picker`}>
          <div className="ribbon-color-grid" role="group" aria-label={`${command.label} presets`}>
            {palette.map((entry) => (
              <button
                key={entry.value}
                type="button"
                className="ribbon-color-swatch-button"
                style={{ background: entry.value }}
                aria-label={entry.label}
                title={entry.label}
                onClick={() => choose(entry.value)}
              />
            ))}
          </div>
          <button
            type="button"
            className="ribbon-color-automatic"
            onClick={() => choose(null)}
          >
            Automatic
          </button>
          <label className="ribbon-color-custom">
            <span>Custom</span>
            <input
              type="color"
              value={current || defaultCustom}
              aria-label={`Custom ${command.label.toLocaleLowerCase('en-US')}`}
              onChange={(event) => choose(event.target.value)}
            />
          </label>
        </div>
      )}
    </div>
  );
}
