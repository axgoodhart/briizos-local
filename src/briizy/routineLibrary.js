import file from './routines.json';
import { validateLibrary } from './routineModel.js';
import log from '../lib/logger.js';

let library = validateLibrary(file);
const subscribers = new Set();
export const getRoutineLibrary = () => library;
export const subscribeRoutineLibrary = callback => { subscribers.add(callback); return () => subscribers.delete(callback); };

if (import.meta.hot) import.meta.hot.accept('./routines.json', module => {
  try {
    library = validateLibrary(module.default);
    subscribers.forEach(callback => callback());
    log('briizy.routines.loaded', 'Saved routines are now available to the desktop assistant.', { routines: library.routines.map(routine => routine.name) });
  } catch (error) {
    log.error('briizy.routines.invalid', 'The saved routine file could not be loaded. The previous routines are still available.', { error: error.message });
  }
});
