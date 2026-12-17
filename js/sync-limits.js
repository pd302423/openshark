export const MAX_SYNC_USERNAMES = 20;
export const MAX_SYNC_USERNAME_LENGTH = 128;

export function validSyncUsernames(names) {
  return Array.isArray(names) && names.length <= MAX_SYNC_USERNAMES &&
    names.every(name => typeof name === 'string' && name.length <= MAX_SYNC_USERNAME_LENGTH);
}
