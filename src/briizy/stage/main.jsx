/**
 * Stage entry, loaded by /briizy-stage.html in Vite dev only (not a build input).
 * The fake shell goes in first so window.briizy.shell exists before the overlay mounts.
 */

import { installFakeShell } from './fakeShell.js';
import { createRoot } from 'react-dom/client';
import { BriizyStage } from './BriizyStage.jsx';
import '../../AppCombined.css';
import '../briizy.css';
import './stage.css';

window.__BRIIZY_WORKSHOP__ = true;
installFakeShell();
createRoot(document.getElementById('root')).render(<BriizyStage />);
