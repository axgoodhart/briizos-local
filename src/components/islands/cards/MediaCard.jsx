import { useEffect, useMemo, useState } from 'react';
import logger from '../../../lib/logger';
import { importPaths, relocateFile, removeFileFromCard, setCover } from '../store';
import { GLYPH } from '../catalog';
import { pickFiles } from '../gestures';
import { isAudio, isVideo, toFileUrl } from '../util';

function Preview({ file, large = false, still = false }) {
  const src = `${toFileUrl(file.path)}?t=${encodeURIComponent(file.modifiedAt || '')}`;
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (failed || (still && (isVideo(file) || isAudio(file)))) return (
    <div className="fo-media__audio">
      <span className="fo-glyph">{failed ? GLYPH.warning : isVideo(file) ? GLYPH.play : '􀑪'}</span>
      <span>{file.name}</span>
    </div>
  );
  if (isVideo(file)) return <video className="fo-media__img" src={src} muted={!large} controls={large} playsInline preload="metadata" />;
  if (isAudio(file)) {
    return (
      <div className="fo-media__audio">
        <span className="fo-glyph">􀑪</span>
        <span>{file.name}</span>
        {large && <audio src={src} controls preload="metadata" />}
      </div>
    );
  }
  return <img className="fo-media__img" src={src} alt={file.name} loading="lazy" draggable={false} onError={() => {
    setFailed(true);
    logger.warn('island.files.preview', `Could not display a picture of “${file.name}”.`, { file: file.path, nextStep: 'Open the Media card on Canvas to inspect or locate this file.' });
  }} />;
}

export default function MediaCard({ island, card, fileStatus, preview = false }) {
  const [openId, setOpenId] = useState(null);
  const files = useMemo(() => {
    const ids = new Set(card.data.fileIds || []);
    return island.files.filter((f) => ids.has(f.id));
  }, [island.files, card.data.fileIds]);
  const open = files.find((f) => f.id === openId) || null;
  const index = open ? files.indexOf(open) : -1;

  const add = async () => {
    const paths = await pickFiles({ accept: 'image/*,video/*,audio/*' });
    if (paths.length) importPaths(paths, { islandId: island.id, cardId: card.id });
  };

  if (open && !preview) {
    return (
      <div className="fo-media fo-media--open">
        <div className="fo-media__bar">
          <button type="button" className="fo-icon-btn" onClick={() => setOpenId(null)} title="Back"><span className="fo-glyph">{GLYPH.chevronLeft}</span></button>
          <span className="fo-media__name">{open.name}</span>
          <span className="fo-whisper">{index + 1}/{files.length}</span>
          <button type="button" className="fo-icon-btn" onClick={() => setOpenId(files[(index - 1 + files.length) % files.length].id)} title="Previous"><span className="fo-glyph">{GLYPH.chevronLeft}</span></button>
          <button type="button" className="fo-icon-btn" onClick={() => setOpenId(files[(index + 1) % files.length].id)} title="Next"><span className="fo-glyph">{GLYPH.chevron}</span></button>
          <button type="button" className="fo-icon-btn" onClick={() => window.api.islandOpenPath(open.path)} title="Open in its app"><span className="fo-glyph">{GLYPH.open}</span></button>
        </div>
        <div className="fo-media__stage"><Preview file={open} large /></div>
      </div>
    );
  }

  // Only the rows visible in a desk card need pictures; Canvas keeps the complete gallery.
  const columns = Math.max(1, Math.floor((card.w - 8) / 94));
  const shown = preview ? files.slice(0, columns * Math.ceil(card.h / 80)) : files;
  return (
    <div className="fo-media">
      <div className="fo-media__grid">
        {shown.map((file) => {
          const missing = fileStatus?.[file.path] === 'missing';
          return (
            <figure
              key={file.id}
              className="fo-media__tile"
              data-missing={missing ? 'true' : undefined}
              title={file.name}
              onClick={preview ? undefined : () => !missing && setOpenId(file.id)}
              onDoubleClick={preview ? undefined : () => !missing && window.api.islandOpenPath(file.path)}
            >
              {missing ? (
                <div className="fo-missing">
                  <span className="fo-glyph">{GLYPH.warning}</span>
                  {preview ? <span>{file.name} · missing</span> : <button type="button" className="fo-link" onClick={(e) => { e.stopPropagation(); relocateFile(island.id, file.id); }}>Find it</button>}
                </div>
              ) : <Preview file={file} still={preview} />}
              {!preview && !missing && (
                <button
                  type="button"
                  className="fo-media__cover"
                  aria-pressed={island.cover?.path === file.path}
                  onClick={(e) => { e.stopPropagation(); setCover(island.id, island.cover?.path === file.path ? null : file); }}
                  title={island.cover?.path === file.path ? 'Island cover (click to remove)' : 'Use as the island cover'}
                ><span className="fo-glyph">􀏅</span></button>
              )}
              {!preview && <button type="button" className="fo-media__remove" onClick={(e) => { e.stopPropagation(); removeFileFromCard(island.id, card.id, file.id); }} title="Take off this card">
                <span className="fo-glyph">{GLYPH.close}</span>
              </button>}
            </figure>
          );
        })}
        {!preview && <button type="button" className="fo-media__add" onClick={add} title="Add media"><span className="fo-glyph">{GLYPH.plus}</span></button>}
      </div>
      {preview && !files.length && <p className="fo-preview__empty">No media attached</p>}
    </div>
  );
}
