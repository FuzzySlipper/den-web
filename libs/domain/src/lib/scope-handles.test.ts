import { describe, expect, it } from 'vitest';
import { scopeHandle, scopeHandleMap } from './scope-handles';

describe('scope handles', () => {
  it('shows the alias for an aliased scope and the id otherwise', () => {
    const handles = scopeHandleMap(
      [
        {
          id: 'rusty-craftsurvive',
          name: 'Rusty Wandering',
          handle: 'rusty-wandering',
        },
        { id: 'rusty-engine', name: 'Rusty Engine', handle: 'rusty-engine' },
        { id: 'legacy-row', name: 'No handle field' },
      ],
      [{ id: 'rusty-goldbox', kind: 'project', handle: 'rusty-tales' }],
    );
    expect(scopeHandle(handles, 'rusty-craftsurvive')).toBe('rusty-wandering');
    expect(scopeHandle(handles, 'rusty-goldbox')).toBe('rusty-tales');
    expect(scopeHandle(handles, 'rusty-engine')).toBe('rusty-engine');
    expect(scopeHandle(handles, 'legacy-row')).toBe('legacy-row');
    expect(scopeHandle(handles, 'unknown')).toBe('unknown');
  });
});
