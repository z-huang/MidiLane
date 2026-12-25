#!/bin/sh
# Prints the section of a version in a changelog, for the GitHub release: release-notes.sh <CHANGELOG.md> <version>
# Fails when there is none, so nothing is released without notes.
awk -v v="$2" '/^## /{on = ($2 == v); next} on' "$1" | sed '/./,$!d' | grep . >/dev/null ||
  { echo "error: no section \"## $2\" in $1" >&2; exit 1; }
awk -v v="$2" '/^## /{on = ($2 == v); next} on' "$1" | sed '/./,$!d'
