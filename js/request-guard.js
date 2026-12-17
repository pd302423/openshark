// Small client-side guards for requests that can trigger email or full-library work.
// These avoid accidental repeat clicks; Firebase security and quotas remain authoritative.
const MAIL_COOLDOWN = 60_000;
const MAIL_FAILURE_COOLDOWN = 5_000;
const mailRuns = new Map();
const mailFailures = new Map();

function storageRead(storage, key) {
  try { return +(storage && storage.getItem(key)) || 0; } catch { return 0; }
}
function storageWrite(storage, key, value) {
  try { if (storage) storage.setItem(key, String(value)); } catch { /* in-memory guard still works */ }
}
function storageRemove(storage, key) {
  try { if (storage) storage.removeItem(key); } catch { /* in-memory guard still works */ }
}
function defaultStorage() {
  try { return globalThis.localStorage; } catch { return null; }
}

export function guardedMail(kind, send, { now = Date.now, storage } = {}) {
  if (storage === undefined) storage = defaultStorage();
  const pending = mailRuns.get(kind);
  if (pending) return pending;
  const key = 'openshark.mail.' + kind + '.sent';
  const lastSuccess = storageRead(storage, key), lastFailure = Math.max(storageRead(storage, key + '.failed'), mailFailures.get(kind) || 0);
  const failedMostRecently = lastFailure > lastSuccess, last = Math.max(lastSuccess, lastFailure);
  const wait = (last ? last + (failedMostRecently ? MAIL_FAILURE_COOLDOWN : MAIL_COOLDOWN) : 0) - now();
  if (wait > 0) return Promise.reject(new Error('Please wait ' + Math.ceil(wait / 1000) + ' seconds before trying again.'));
  const request = Promise.resolve().then(send).then(value => {
    storageWrite(storage, key, now());
    storageRemove(storage, key + '.failed');
    mailFailures.delete(kind);
    return value;
  }, error => {
    mailFailures.set(kind, now());
    storageWrite(storage, key + '.failed', now());
    throw error;
  }).finally(() => mailRuns.delete(kind));
  mailRuns.set(kind, request);
  return request;
}

export const boundedBackoff = (attempt, { base = 5_000, cap = 300_000 } = {}) =>
  Math.min(cap, base * 2 ** Math.max(0, attempt - 1));

export function singleFlightCooldown({ cooldown = 0, retryDelay = () => 0, now = Date.now } = {}) {
  let pending = null, nextAllowed = 0, failures = 0;
  const run = fn => {
    if (pending) return pending;
    const wait = nextAllowed - now();
    if (wait > 0) return Promise.reject(new Error('Please wait ' + Math.ceil(wait / 1000) + ' seconds before trying again.'));
    pending = Promise.resolve().then(fn).then(value => {
      failures = 0; nextAllowed = now() + cooldown;
      return value;
    }, error => {
      failures++; nextAllowed = now() + retryDelay(failures);
      throw error;
    }).finally(() => { pending = null; });
    return pending;
  };
  return run;
}
