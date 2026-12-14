#!/bin/sh
# Publishes the last commit (not unfinished changes in this folder) to Firebase Hosting:
# https://openshark-cbe12.web.app. Needs the Firebase CLI (npm i -g firebase-tools), `firebase login` once,
# and the GitHub CLI for the FIREBASE_CONFIG repository variable.
set -e
cd "$(dirname "$0")/.."
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
git archive HEAD | tar -x -C "$T"
FIREBASE_CONFIG="$(gh variable get FIREBASE_CONFIG --repo pd302423/openshark)"
export FIREBASE_CONFIG
cd "$T/firebase" && firebase deploy --only hosting "$@"
