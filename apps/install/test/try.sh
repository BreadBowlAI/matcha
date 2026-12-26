#!/bin/sh
# Does what a person does on a computer that never had Matcha: runs the install script, and then
# what Matcha says is still in the way. Give it the folder that `pnpm bundle` wrote.
#
# It uses sudo, and it throws away the Chromium that Matcha got. So only run it on a computer that
# is made for this test.
set -eu

made=$(cd "$1" && pwd)
said=$(mktemp)
node -e '
  const { createServer } = require("node:http");
  const { readFile } = require("node:fs");
  createServer(({ url }, answer) =>
    readFile(process.argv[1] + url, (error, file) => answer.writeHead(error ? 404 : 200).end(file)),
  ).listen(4300, "127.0.0.1");
' "$made" &
server=$!
trap 'kill $server' EXIT
export MATCHA_DOWNLOAD=http://127.0.0.1:4300
curl -fsS --retry 20 --retry-connrefused -o "$said" "$MATCHA_DOWNLOAD/install.sh"

# Runs something, and shows and keeps what it says.
hear() {
  code=0
  "$@" >"$said" 2>&1 || code=$?
  cat "$said"
  return $code
}

echo '--- The install script'
works=yes
hear sh -c 'curl -fsSL "$MATCHA_DOWNLOAD/install.sh" | sh' || works=no
command -v matcha || PATH="$HOME/.local/bin:$PATH"
if [ -n "$(find "$HOME/.local/share/matcha" ! -user "$(id -u)")" ]; then
  echo 'It gave files to someone else.'
  exit 1
fi

tries=0
while [ $works = no ]; do
  tries=$((tries + 1))
  [ $tries -le 3 ] || exit 1
  # The only lines that start with two spaces are for people to copy.
  line=$(sed -n 's/^  \([es"].*\)/\1/p' "$said" | grep -v '^export' | head -n 1)
  if [ -n "$line" ]; then
    echo "--- It says to type: $line"
    sh -c "$line"
  elif grep -q 'MATCHA_UNSAFE_NO_SANDBOX=1' "$said"; then
    echo '--- It says to set MATCHA_UNSAFE_NO_SANDBOX=1'
    export MATCHA_UNSAFE_NO_SANDBOX=1
  fi
  hear matcha check && works=yes
done

echo '--- A page'
hear matcha open example.com
grep -q 'Example Domain' "$said"
matcha stop

echo '--- Without a browser, the first command gets one'
rm -rf "$HOME/.cache/matcha" "$HOME/Library/Caches/matcha"
hear matcha open example.com
grep -q 'Getting Chromium' "$said"
grep -q 'Example Domain' "$said"
hear matcha status
if grep -q 'Getting Chromium' "$said"; then
  echo 'It still says that it gets Chromium.'
  exit 1
fi
matcha stop
