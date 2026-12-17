# Firebase launch protections

For `openshark-cbe12`, the Firestore rules in `firebase/firestore.rules` were deployed after a local emulator test and an authenticated dry run. They restrict data shape and access; they do not provide a per-user or project-wide request limit. To test them locally, see the development section of the README. To deploy only those rules after review:

```sh
firebase deploy --only firestore:rules --project openshark-cbe12 --config firebase/firebase.json --non-interactive
```

The previous deployed rules were captured in `/tmp/openshark-rules-rollback/firestore.rules` with its `firebase.json` during this session. This temporary directory may be removed by the operating system. To restore that captured ruleset while it exists:

```sh
firebase deploy --only firestore:rules --project openshark-cbe12 --config /tmp/openshark-rules-rollback/firebase.json --non-interactive
```

On 17 December 2026, Firebase Authentication's retired phone sign-in provider was disabled. Existing Google and email/password sign-in settings were left in place. Older cached or third-party clients using phone authentication can no longer start a phone sign-in. If phone sign-in must be restored, an authorized administrator can enable the Phone provider in Firebase Authentication's sign-in methods; doing so reopens the SMS abuse surface.

A temporary signup override was set to 10 new accounts per IP per hour from **17 December 2026 at 14:30:22.758 UTC** (20:00:22.758 India time) through **24 December 2026 at 14:30:22.758 UTC** (20:00:22.758 India time). It expires after seven days, returning to the normal Firebase limits. Shared networks may reach this limit for legitimate users. This is not a limit on email sends or distributed IPs. Review [Firebase Authentication limits](https://firebase.google.com/docs/auth/limits) and usage separately. If an earlier change is needed, use the Firebase console or the documented [Identity Toolkit configuration API](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/projects/updateConfig); confirm the current setting and exact rollback behavior before changing it.

App Check is not integrated or enforced by this change. See the README before enabling it; doing so without updating clients would interrupt sign-in or sync. No protection here guarantees that quotas cannot be exhausted. No billing plan or hosting deployment was changed.
