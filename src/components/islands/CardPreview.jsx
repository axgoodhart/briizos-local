import { useState } from 'react';
import logger from '../../lib/logger';
import { cardPicture } from './store';
import { GLYPH, PROJECT_QUESTIONS } from './catalog';
import { money, toFileUrl, whenShort } from './util';
import DocsCard from './cards/DocsCard';
import MediaCard from './cards/MediaCard';
import PlanningCard from './cards/PlanningCard';

function Empty({ children }) {
  return <p className="fo-preview__empty">{children}</p>;
}

function Checklist({ items }) {
  return <ul className="fo-goals__list">{items.map((item) => (
    <li key={item.id} className="fo-goals__item" data-done={item.done ? 'true' : undefined}>
      <span className="fo-check" aria-pressed={!!item.done}><span className="fo-glyph">{item.done ? GLYPH.check : ''}</span></span>
      <span className="fo-preview__text">{item.text}</span>
    </li>
  ))}</ul>;
}

function SavedPicture({ picture, island, card, children }) {
  const [failed, setFailed] = useState(false);
  if (failed) return children;
  return <img className="fo-preview__picture" src={`${toFileUrl(picture.path)}?t=${encodeURIComponent(picture.at || '')}`} alt={`${card.title} preview`} draggable={false} loading="lazy" onError={() => {
    setFailed(true);
    logger.warn('island.preview.capture', `The saved picture for “${card.title}” could not be opened.`, { islandId: island.id, cardId: card.id, path: picture.path, nextStep: 'Open this card on Canvas to refresh its picture.' });
  }} />;
}

// Desk previews read existing state. Only Canvas/Fullscreen mount executable card content.
export default function CardPreview({ island, card, fileStatus, tasks = {}, terminal }) {
  const data = card.data;
  if (card.kind === 'media') return <MediaCard island={island} card={card} fileStatus={fileStatus} preview />;
  if (card.kind === 'docs') return <DocsCard island={island} card={card} fileStatus={fileStatus} preview />;
  if (card.kind === 'planning') return <PlanningCard island={island} card={card} preview />;
  if (card.kind === 'thoughts') {
    const prompts = data.prompts?.length ? data.prompts : PROJECT_QUESTIONS;
    const answers = data.prompts?.length ? data.answers || {} : island.answers;
    return <div className="fo-thoughts">
      <div className="fo-qa">{prompts.map((prompt) => <div key={prompt} className="fo-qa__item"><span className="fo-qa__q">{prompt}</span><span className="fo-preview__text">{answers[prompt] || '—'}</span></div>)}</div>
      <div className="fo-notes">{(data.notes || []).map((note) => <div key={note.id} className="fo-notes__item"><span className="fo-preview__text">{note.text}</span><span className="fo-whisper">{whenShort(note.at)}</span></div>)}</div>
    </div>;
  }
  if (card.kind === 'goals' || card.kind === 'ship') {
    if (data.shipped && card.kind === 'ship') return <div className="fo-ship fo-ship--done"><span className="fo-ship__mark fo-glyph">{GLYPH.check}</span><p>Shipped {whenShort(data.shippedAt)}</p><span>{data.url}</span></div>;
    const items = (card.kind === 'ship' ? data.steps || [] : data.items || []).map((item) => ({ ...item, done: tasks[item.taskId] ? tasks[item.taskId].status === 'completed' : item.done }));
    if (card.kind === 'goals') Object.values(tasks).filter((task) => task.island_project_id === island.id && !/^island-(agent|goal):/.test(task.source_key || '') && task.status !== 'cancelled').forEach((task) => items.push({ id: task.id, text: task.title, done: task.status === 'completed' }));
    return <div className="fo-goals">{items.length ? <Checklist items={items} /> : <Empty>No steps yet</Empty>}</div>;
  }
  if (card.kind === 'monetize') {
    const rows = data.rows || [];
    const currency = data.currency || '$';
    const net = rows.reduce((sum, row) => sum + (row.kind === 'cost' ? -1 : 1) * (Number(row.amount) || 0), 0);
    return <div className="fo-money"><table className="fo-money__table"><tbody>{rows.map((row) => <tr key={row.id} data-kind={row.kind}><td>{row.kind === 'cost' ? '−' : '+'}</td><td className="fo-money__label">{row.label}</td><td className="fo-money__amount">{money(row.amount, currency)}</td></tr>)}</tbody></table><dl className="fo-money__totals"><div data-net={net < 0 ? 'negative' : 'positive'}><dt>Net</dt><dd>{money(net, currency)}</dd></div></dl><p className="fo-preview__text">{data.note}</p></div>;
  }
  if (card.kind === 'agent') {
    const task = tasks[data.taskId];
    return <div className="fo-agent"><div className="fo-agent__goal"><p>{data.goal || 'No goal assigned'}</p><span className="fo-agent__phase">{task?.status?.replaceAll('_', ' ')}</span></div>
      <ol className="fo-agent__steps">{(task?.subtasks || []).map((step) => <li key={step.id} data-status={step.status}><span className="fo-glyph">{step.status === 'completed' ? GLYPH.check : GLYPH.circle}</span>{step.title}</li>)}</ol>
    </div>;
  }
  const picture = cardPicture(island, card);
  const fallback = card.kind === 'terminal'
    ? <div className="fo-preview__session"><span className="fo-term__cwd">{terminal?.cwd || data.cwd || island.rootPath}</span><pre>{data.command || terminal?.program || 'Shell'}</pre><span className="fo-whisper">{terminal?.running ? 'Running · open on Canvas' : 'Open on Canvas'}</span></div>
    : <div className="fo-preview__session"><span className="fo-preview__text">{data.url || island.rootPath || card.title}</span><span className="fo-whisper">Open on Canvas to load a preview</span></div>;
  return picture ? <SavedPicture key={`${picture.path}:${picture.at}`} picture={picture} island={island} card={card}>{fallback}</SavedPicture> : fallback;
}
