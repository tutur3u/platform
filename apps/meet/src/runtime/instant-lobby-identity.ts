type Profile = {
  avatar_url?: string | null;
  display_name?: string | null;
  full_name?: string | null;
  email?: string | null;
} | null;

/**
 * Who the pre-join stage shows for an instant meeting before the room has
 * answered, read from the profile the workspace shell already loaded. The
 * avatar is used only as an https URL of reasonable length, as the room does.
 *
 * Undefined without a saved display name: the room asks for one before
 * Join, so New meeting opens the room directly instead of showing a Join the
 * room would then replace.
 */
export function instantLobbyIdentity(profile: Profile) {
  const displayName = profile?.display_name?.trim();
  if (!displayName) return undefined;
  const avatar = profile?.avatar_url;
  return {
    displayName: displayName.slice(0, 120),
    avatarUrl:
      avatar?.startsWith('https://') && avatar.length <= 2048
        ? avatar
        : undefined,
  };
}
