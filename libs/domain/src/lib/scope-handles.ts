import type { DenProject, DenSpace } from '@den-web/protocol';

/**
 * Maps each scope id to the handle people see and type in its place. The
 * projects service returns the effective handle (the id when no alias is set);
 * a scope without one shows its id.
 */
export function scopeHandleMap(
  projects: readonly DenProject[] | undefined,
  spaces: readonly DenSpace[] | undefined,
): ReadonlyMap<string, string> {
  const handles = new Map<string, string>();
  for (const scope of [...(spaces ?? []), ...(projects ?? [])]) {
    const handle = scope.handle?.trim();
    if (handle) handles.set(scope.id, handle);
  }
  return handles;
}

/** The handle to show for a scope id; unknown ids show as given. */
export function scopeHandle(
  handles: ReadonlyMap<string, string>,
  scopeId: string,
): string {
  return handles.get(scopeId) ?? scopeId;
}
