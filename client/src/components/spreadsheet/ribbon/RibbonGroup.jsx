import { memo } from 'react';
import RibbonCommand from './RibbonCommand.jsx';
import RibbonDropdown from './RibbonDropdown.jsx';

/**
 * One labelled command group ("Clipboard", "Font", "Sort & Filter"…).
 *
 * A group owns only its own layout and label; every command resolves its own
 * enabled state from the shared context, so adding a command never means
 * touching the group.
 */
const RibbonGroup = memo(function RibbonGroup({ group, context, onCommand }) {
  return (
    <div className="ribbon-group" role="group" aria-label={group.label}>
      <div className="ribbon-group-body">
        {group.commands.map((entry) => (
          entry.kind === 'dropdown'
            ? (
              <RibbonDropdown
                key={entry.id}
                command={entry}
                context={context}
                onCommand={onCommand}
              />
            )
            : (
              <RibbonCommand
                key={entry.id}
                command={entry}
                context={context}
                onCommand={onCommand}
              />
            )
        ))}
      </div>
      <span className="ribbon-group-label" aria-hidden="true">{group.label}</span>
    </div>
  );
});

export default RibbonGroup;
