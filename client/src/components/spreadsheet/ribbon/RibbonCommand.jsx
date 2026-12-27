import { memo } from 'react';
import { iconFor } from './ribbonIcons.js';
import { resolveDisabled, resolveDisabledReason, resolveSelected } from './ribbonConfig.js';
import RibbonColorPicker from './RibbonColorPicker.jsx';

/**
 * A single ribbon command.
 *
 * Disabled commands keep their accessible name (so assistive technology and
 * tests can still find them) and expose the reason through `title`, which is
 * what a mouse user sees on hover. A disabled command cannot be activated: the
 * native `disabled` attribute blocks the click entirely.
 */
const RibbonCommand = memo(function RibbonCommand({ command, context, onCommand }) {
  // Colour commands need a swatch and a panel of their own; everything else is
  // a plain button, radio or toggle.
  if (command.kind === 'color') {
    return <RibbonColorPicker command={command} context={context} onCommand={onCommand} />;
  }

  const disabled = resolveDisabled(command, context);
  const selected = resolveSelected(command, context);
  const Icon = iconFor(command.icon);
  const reason = disabled ? resolveDisabledReason(command, context) : '';
  const tooltip = disabled ? `${command.label} — ${reason}` : (command.shortcut ? `${command.label} (${command.shortcut})` : command.label);

  const commonProps = {
    type: 'button',
    className: `ribbon-command${selected ? ' selected' : ''}`,
    disabled,
    'aria-label': command.label,
    title: tooltip,
    onClick: () => { if (!disabled) onCommand(command.id); },
  };

  if (command.kind === 'radio') {
    return (
      <button
        {...commonProps}
        role="radio"
        aria-checked={selected}
        aria-disabled={disabled || undefined}
      >
        {Icon && <Icon size={15} aria-hidden="true" />}
        <span className="ribbon-command-label">{command.label}</span>
      </button>
    );
  }

  return (
    <button
      {...commonProps}
      aria-pressed={command.kind === 'toggle' ? selected : undefined}
    >
      {Icon && <Icon size={15} aria-hidden="true" />}
      <span className="ribbon-command-label">{command.label}</span>
    </button>
  );
});

export default RibbonCommand;
