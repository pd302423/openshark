// The Firebase project that keeps signed-in libraries (sync.js). null = no accounts: this copy works fully offline,
// with games kept only in the browser, and the sign-in page says accounts aren't set up.
// The published site (pd302423.github.io/openshark) gets its project's config when it is published: the GitHub
// workflow .github/workflows/pages.yml writes it here from the repository variable FIREBASE_CONFIG. So a copy of this
// repository never signs in to that project. To give your own copy accounts, see README, "Setting up sync for your own copy".
export const FIREBASE = null;
