import { useState } from 'react';
import { islandTerminalId, runTerminal, stopTerminal, terminalCwd } from '../store';
import { GLYPH } from '../catalog';
import LiveTerminal from '../../terminal/LiveTerminal';
import logger from '../../../lib/logger';

function shortPath(path = '') {
  return path.replace(/^\/Users\/[^/]+/, '~');
}

export default function TerminalCard({ island, card, terminal }) {
  const [viewKey, setViewKey] = useState(0);
  const running = !!terminal?.running;
  const sessionId = islandTerminalId(card.id);
  const cwd = terminal?.cwd || terminalCwd(island.id, card.id) || '~';

  const clear = async () => {
    await window.api.terminalClear?.({ id: sessionId });
    setViewKey((k) => k + 1);
    if (!running) window.api.terminalWrite?.({ id: sessionId, data: '\u000c' });
    logger.info('island.terminal', `Cleared the terminal card “${card.title}”`, { island: island.name });
  };

  return (
    <div className="fo-term" data-running={running ? 'true' : undefined}>
      <div className="fo-term__bar">
        <span className="fo-term__cwd" title={cwd}>{shortPath(cwd)}{running && terminal?.program ? ` · ${terminal.program}` : ''}</span>
        {running ? (
          <button type="button" className="fo-icon-btn" onClick={() => stopTerminal(island.id, card.id)} title="Stop (Control-C)">
            <span className="fo-glyph">{GLYPH.stop}</span>
          </button>
        ) : card.data.command ? (
          <button type="button" className="fo-icon-btn" onClick={() => runTerminal(island.id, card.id, card.data.command)} title={`Run ${card.data.command}`}>
            <span className="fo-glyph">{GLYPH.play}</span>
          </button>
        ) : null}
        <button type="button" className="fo-icon-btn" onClick={clear} title="Clear">
          <span className="fo-glyph">{GLYPH.trash}</span>
        </button>
      </div>
      <LiveTerminal
        key={viewKey}
        sessionId={sessionId}
        kind="island"
        label={`${island.name} · ${card.title}`}
        cwd={terminalCwd(island.id, card.id)}
        logCategory="island.terminal"
        className="fo-term__screen"
      />
    </div>
  );
}
