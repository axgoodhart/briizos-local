import { describe, expect, it } from 'vitest';
import { frameAt, frameCSS, routineCSS, validateLibrary } from './routineModel.js';
import { starterLibrary } from './stage/routinePresets.js';

describe('Briizy routine files', () => {
  it('keeps timing, sprite changes, and filters through a JSON round trip', () => {
    const library = starterLibrary();
    expect(validateLibrary(JSON.parse(JSON.stringify(library)))).toEqual(library);
    const flutter = library.routines[0];
    expect(frameAt(flutter, 10.5).scale).toBe(2);
    expect(frameCSS(flutter.frames[2]).transform).toContain('scale(-3, 3)');
    expect(routineCSS(flutter)).toContain('11%');
  });

  it('rejects invalid imported files before replacing a recoverable draft', () => {
    const invalid = mutate => { const library = starterLibrary(); mutate(library); return () => validateLibrary(library); };
    expect(invalid(library => { library.routines[0].frames[1].at = 0; })).toThrow('different positions');
    expect(invalid(library => { library.routines[0].frames[0].x = Infinity; })).toThrow('Move right');
    expect(invalid(library => { library.routines[0].frames[0].easing = 'url(https://example.com)'; })).toThrow('transition');
    expect(invalid(library => { library.routines[1].id = library.routines[0].id; })).toThrow('different, valid ID');
    expect(invalid(library => { library.routines[0].frames.at(-1).at = 99; })).toThrow('last moment at 100%');
  });
});
