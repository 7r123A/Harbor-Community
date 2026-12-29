/** What the picker does after a home-server copy could not be opened. */
export type HomeServerPlayFailure = {
  /** Connection to leave out of the remaining automatic choices for this picker. */
  excludeConnectionId: string | null;
  /** The automatic choice may go on (another copy or an online source). */
  retrySelection: boolean;
  cancelAuto: boolean;
  reportError: boolean;
};

export function homeServerPlayFailure(
  auto: boolean,
  connectionId?: string | null,
): HomeServerPlayFailure {
  if (auto) {
    const excludeConnectionId = connectionId || null;
    return {
      excludeConnectionId,
      retrySelection: !!excludeConnectionId,
      cancelAuto: false,
      reportError: false,
    };
  }
  return { excludeConnectionId: null, retrySelection: false, cancelAuto: true, reportError: true };
}

/**
 * A preferred server that was excluded for this picker cannot decide the
 * automatic choice any more; otherwise the empty preferred pool blocks fallback.
 */
export function homeServerAutoPreference(
  preferredMediaServerId: string | null,
  excludedConnectionIds: readonly string[],
): { preferredMediaServerId: string | null } {
  return {
    preferredMediaServerId:
      preferredMediaServerId && excludedConnectionIds.includes(preferredMediaServerId)
        ? null
        : preferredMediaServerId,
  };
}
