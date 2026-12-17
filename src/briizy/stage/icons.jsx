// Stroke icons for the stage chrome; sized by font-size.
const svg = (shape, extra = {}) => props => <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...extra} {...props}>{shape}</svg>;

export const I = {
  play: svg(<path d="M7 4l13 8-13 8z" fill="currentColor" stroke="none" />),
  pause: svg(<><rect x="5" y="4" width="5" height="16" rx="1" fill="currentColor" stroke="none" /><rect x="14" y="4" width="5" height="16" rx="1" fill="currentColor" stroke="none" /></>),
  loop: svg(<><path d="M7 20V5M3.5 8.5L7 5l3.5 3.5" /><path d="M17 4v15M13.5 15.5L17 19l3.5-3.5" /></>),
  record: svg(<><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" /></>),
  monitor: svg(<><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></>),
  save: svg(<><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 7v6M9.5 10.5L12 13l2.5-2.5" /></>),
  lens: svg(<><rect x="3" y="6" width="18" height="13" rx="3" /><circle cx="12" cy="12.5" r="3.5" /><path d="M8 6l1.5-2h5L16 6" /></>),
  undo: svg(<><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></>),
  redo: svg(<><path d="M15 14l5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></>),
  search: svg(<><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></>),
  gear: svg(<><circle cx="12" cy="12" r="3.2" /><circle cx="12" cy="12" r="7.2" /><path d="M12 2.5v2.3M12 19.2v2.3M2.5 12h2.3M19.2 12h2.3M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" /></>),
  guides: svg(<rect x="4" y="4" width="16" height="16" rx="2" strokeDasharray="3 3" />),
  scissors: svg(<><circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12" /></>),
  center: svg(<><circle cx="12" cy="12" r="5.5" /><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" /></>),
  plus: svg(<path d="M12 5v14M5 12h14" strokeWidth="2.5" />),
  minus: svg(<path d="M5 12h14" strokeWidth="2.5" />),
  up: svg(<path d="M6 15l6-6 6 6" />),
  down: svg(<path d="M6 9l6 6 6-6" />),
  left: svg(<path d="M15 6l-6 6 6 6" />),
  right: svg(<path d="M9 6l6 6-6 6" />),
  flip: svg(<><path d="M12 3v18" strokeDasharray="2 3" /><path d="M8 7L3 12l5 5V7z" fill="currentColor" stroke="none" /><path d="M16 7l5 5-5 5V7z" /></>),
  close: svg(<path d="M6 6l12 12M18 6L6 18" />),
};
