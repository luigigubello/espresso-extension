#!/bin/sh
# Refuses a version that is not greater than every one already released.
# Usage: check-release.sh <version> < tags, one per line ("v1.2.3", others are ignored)
set -eu
version=$1
number='(0|[1-9][0-9]*)'

# Numbers only: Chrome does not accept anything else.
if [ "$version" != "$(printf %s "$version" | tr -cd '0-9.')" ] || ! printf '%s\n' "$version" | grep -qxE "$number\.$number\.$number"; then
  echo "\"$version\" is not a version like 1.2.3" >&2
  exit 1
fi

latest=$(sed -nE "s/^v($number\.$number\.$number)\$/\1/p" | sort -V | tail -n 1)
if [ -z "$latest" ]; then
  echo "$version is the first release"
elif [ "$version" = "$latest" ] || [ "$(printf '%s\n%s\n' "$version" "$latest" | sort -V | tail -n 1)" != "$version" ]; then
  echo "Version $version is not greater than the latest release, $latest. Change it with: ./dev version <number>" >&2
  exit 1
else
  echo "$latest -> $version"
fi
