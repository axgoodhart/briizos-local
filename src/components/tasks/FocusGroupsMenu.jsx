import { useEffect, useRef, useState } from 'react';
import { FOCUS_GROUP_SWATCHES } from '../../hooks/useFocusGroups';
import { GLYPH } from '../islands/catalog';

// ==== FOCUS GROUPS MENU ====
const NAME_MAX = 60;             // matches the saved-name limit
const RECOLOR_DEBOUNCE_MS = 300; // the system colour picker reports every drag step

/** The list under the Focus Groups tab: switch groups on or off, rename, recolour, delete, add. */
function FocusGroupsMenu({ groups, tasksByGroup, onSetVisible, onRename, onRecolor, onDelete, onCreate }) {
  const [renamingId, setRenamingId] = useState(null);
  const [draftName, setDraftName] = useState('');
  const [optionsId, setOptionsId] = useState(null); // row whose right-click options are open
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const renameCancelled = useRef(false);
  const pendingRecolor = useRef(null); // { timer, run }
  const optionsGroup = groups.find((group) => group.id === optionsId);

  const flushRecolor = () => {
    clearTimeout(pendingRecolor.current?.timer);
    pendingRecolor.current?.run();
    pendingRecolor.current = null;
  };
  useEffect(() => flushRecolor, []); // a colour picked just before the list closes is still saved

  const startRename = (group) => {
    renameCancelled.current = false;
    setOptionsId(null);
    setDraftName(group.name);
    setRenamingId(group.id);
  };

  const finishRename = (group) => {
    setRenamingId(null);
    const name = draftName.trim();
    if (!renameCancelled.current && name && name !== group.name) onRename(group, name);
  };

  const recolorSoon = (group, color) => {
    clearTimeout(pendingRecolor.current?.timer);
    pendingRecolor.current = {
      timer: setTimeout(flushRecolor, RECOLOR_DEBOUNCE_MS),
      run: () => onRecolor(group, color),
    };
  };

  const remove = (group) => {
    setOptionsId(null);
    const count = tasksByGroup.get(group.id)?.length || 0;
    const fallback = groups.find((candidate) => candidate.is_fallback);
    const note = count && fallback ? ` Its ${count} task${count === 1 ? '' : 's'} will move to “${fallback.name}”.` : '';
    if (window.confirm(`Delete “${group.name}”?${note}`)) onDelete(group);
  };

  const submitNew = async (e) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    if (await onCreate(name)) {
      setNewName('');
      setCreating(false);
    }
  };

  return (
    <div className="focus-groups-menu" role="group" aria-label="Focus groups" onClick={() => setOptionsId(null)}>
      {groups.map((group) => (
        <div
          key={group.id}
          className={`focus-groups-menu-row${group.visible ? ' is-on' : ''}${optionsId === group.id ? ' has-options' : ''}`}
          style={{ '--focus-group-color': group.color }}
          onContextMenu={(e) => {
            e.preventDefault();
            setOptionsId((open) => (open === group.id ? null : group.id));
          }}
        >
          {renamingId === group.id ? (
            <input
              type="text"
              className="focus-groups-menu-input"
              value={draftName}
              maxLength={NAME_MAX}
              autoFocus
              aria-label={`New name for ${group.name}`}
              onChange={(e) => setDraftName(e.target.value)}
              onBlur={() => finishRename(group)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  renameCancelled.current = true;
                  setRenamingId(null);
                }
              }}
            />
          ) : (
            <span className="focus-groups-menu-name" onDoubleClick={() => startRename(group)}>{group.name}</span>
          )}

          <button
            type="button"
            className="focus-groups-menu-dot"
            role="switch"
            aria-checked={group.visible}
            aria-label={`Show ${group.name}`}
            title={group.visible ? `Hide ${group.name}` : `Show ${group.name}`}
            onClick={() => onSetVisible(group, !group.visible)}
          />
        </div>
      ))}

      {creating ? (
        <form className="focus-groups-menu-row focus-groups-menu-new" onSubmit={submitNew}>
          <input
            type="text"
            className="focus-groups-menu-input"
            value={newName}
            maxLength={NAME_MAX}
            autoFocus
            aria-label="Name of the new group"
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return;
              e.stopPropagation();
              setCreating(false);
              setNewName('');
            }}
          />
          <button type="submit" className="focus-group-btn" disabled={!newName.trim()} title="Add group">{GLYPH.plus}</button>
        </form>
      ) : (
        <button type="button" className="focus-groups-menu-row focus-groups-menu-new" onClick={() => setCreating(true)}>
          <span className="focus-group-glyph" aria-hidden="true">{GLYPH.plus}</span>
          New group
        </button>
      )}

      {optionsGroup && (
        <div
          key={optionsGroup.id}
          className="focus-groups-options"
          role="group"
          aria-label={`Colour and delete for ${optionsGroup.name}`}
          style={{ '--focus-group-color': optionsGroup.color }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="focus-groups-swatches">
            {FOCUS_GROUP_SWATCHES.map((hex) => (
              <button
                key={hex}
                type="button"
                className="focus-groups-swatch"
                style={{ '--focus-group-color': hex }}
                aria-pressed={optionsGroup.color === hex}
                title={hex}
                onClick={() => onRecolor(optionsGroup, hex)}
              />
            ))}
            <input
              type="color"
              className="focus-groups-swatch focus-groups-swatch--custom"
              defaultValue={optionsGroup.color}
              title="Another colour"
              onChange={(e) => recolorSoon(optionsGroup, e.target.value)}
            />
          </div>
          {!optionsGroup.is_fallback && (
            <button type="button" className="focus-groups-options-delete" onClick={() => remove(optionsGroup)}>Delete group</button>
          )}
        </div>
      )}
    </div>
  );
}

export default FocusGroupsMenu;
