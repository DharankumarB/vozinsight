import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { iconFor } from './ribbonIcons.js';
import { resolveDisabled, resolveDisabledReason, resolveSelected } from './ribbonConfig.js';

/**
 * A dropdown ribbon command (font family, number format, function library…).
 *
 * The trigger stays a real button with a stable accessible name. When the
 * command is unavailable the trigger is disabled and the menu can never open, so
 * a planned-but-unbuilt feature cannot be selected by accident.
 */
export default function RibbonDropdown({ command, context, onCommand }) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);
  const disabled = resolveDisabled(command, context);
  const Icon = iconFor(command.icon);
  const options = command.optionsFromContext
    ? command.optionsFromContext(context || {})
    : (command.options || []);
  // The value currently in effect, when the command reports one. A border style
  // or weight dropdown shows which one the active cell already carries.
  const current = resolveSelected(command, context);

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

  const tooltip = disabled
    ? `${command.label} — ${resolveDisabledReason(command, context)}`
    : command.label;

  function choose(value) {
    setOpen(false);
    onCommand(command.id, value);
  }

  return (
    <div className="ribbon-dropdown" ref={containerRef}>
      <button
        type="button"
        className={`ribbon-command ribbon-dropdown-trigger${open ? ' open' : ''}`}
        disabled={disabled}
        aria-label={command.label}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={tooltip}
        onClick={() => setOpen((current) => !current)}
      >
        {Icon && <Icon size={15} aria-hidden="true" />}
        <span className="ribbon-command-label">{command.label}</span>
        <ChevronDown size={11} aria-hidden="true" className="ribbon-dropdown-caret" />
      </button>
      {open && !disabled && (
        <div className="ribbon-dropdown-menu" role="listbox" aria-label={command.label}>
          {options.length === 0 && (
            <p className="ribbon-dropdown-empty">Nothing to show yet.</p>
          )}
          {options.map((option) => {
            if (option.children) {
              return (
                <div className="ribbon-dropdown-group" key={option.value} role="presentation">
                  <p className="ribbon-dropdown-group-label" role="presentation">{option.label}</p>
                  {option.children.map((child) => (
                    <button
                      type="button"
                      key={child.value}
                      role="option"
                      aria-selected={false}
                      className="ribbon-dropdown-option"
                      onClick={() => choose(child.value)}
                    >
                      {child.swatch && (
                      <span className="ribbon-dropdown-swatch" style={{ background: child.swatch }} aria-hidden="true" />
                    )}
                    <span>{child.label}</span>
                      {child.description && <small>{child.description}</small>}
                    </button>
                  ))}
                </div>
              );
            }
            return (
              <button
                type="button"
                key={option.value}
                role="option"
                aria-selected={String(option.value) === String(current)}
                aria-disabled={option.disabled || undefined}
                disabled={option.disabled}
                title={option.disabled ? option.disabledReason || 'Not available yet' : option.description}
                className={`ribbon-dropdown-option${option.swatch ? ' ribbon-dropdown-option--swatch' : ''}`}
                onClick={() => { if (!option.disabled) choose(option.value); }}
              >
                {option.swatch && (
                  <span className="ribbon-dropdown-swatch" style={{ background: option.swatch }} aria-hidden="true" />
                )}
                <span>{option.label}</span>
                {option.description && <small>{option.description}</small>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
