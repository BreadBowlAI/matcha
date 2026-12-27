#!/bin/sh
# Installs Matcha {{version}} for you alone, and never asks for your password.
#
#   curl -fsSL https://github.com/BreadBowlAI/matcha/releases/latest/download/install.sh | sh
#
# For a newer version, type `matcha update`, or run that line again. What goes where:
#
#   ~/.local/share/matcha   Matcha itself
#   ~/.local/bin/matcha     the command. If agents don't look there, it goes next to your Node
#   ~/.cache/matcha         Chromium, the browser. On a Mac: ~/Library/Caches/matcha
#   ~/.matcha               your logins and your vault. This script never touches them
set -eu

version='{{version}}'
sum='{{sum}}'
# Say another place to try one that is not on GitHub yet.
from=${MATCHA_DOWNLOAD:-https://github.com/BreadBowlAI/matcha/releases/download/v$version}

fail() {
  printf '%s\n' "$@" >&2
  exit 1
}

is_on_path() {
  case ":$PATH:" in
    *":$1:"*) return 0 ;;
    *) return 1 ;;
  esac
}

# Everything is in here, so a script that came in only half does nothing.
main() {
  case $(uname -s) in
    Linux | Darwin) ;;
    *) fail 'Matcha runs on Linux and Mac. On Windows, install it inside WSL.' ;;
  esac
  found=$(command -v node) || fail 'Matcha needs Node 22.18 or newer. Get it from https://nodejs.org, and try again.'
  "$found" -e 'const [a, b] = process.versions.node.split("."); process.exit(+a > 22 || (+a === 22 && +b >= 18) ? 0 : 1)' ||
    fail "Matcha needs Node 22.18 or newer, and this is $("$found" --version). Get it from https://nodejs.org, and try again."
  # The real one. Some tools put a small script in its place, which picks another Node in each folder.
  node=$("$found" -p process.execPath)

  home=${XDG_DATA_HOME:-$HOME/.local/share}/matcha
  mkdir -p "$home"
  new=$(mktemp -d "$home/new.XXXXXX")
  trap 'rm -rf "$new"' EXIT
  trap 'exit 1' HUP INT TERM

  echo "Getting Matcha $version"
  curl -fsSL --retry 3 "$from/matcha.tgz" -o "$new/matcha.tgz" ||
    fail "Could not get $from/matcha.tgz. Nothing was changed."
  got=$("$node" -p 'crypto.createHash("sha256").update(fs.readFileSync(process.argv[1])).digest("hex")' "$new/matcha.tgz")
  [ "$got" = "$sum" ] ||
    fail 'What came in is not what this script expects, so nothing was changed. Try again in a minute.'
  # -o: for root, tar would leave the files to whoever has the same number as the one who packed them.
  tar -xzo -f "$new/matcha.tgz" -C "$new"

  # A folder where every program can find it. Agents that run already look there too.
  bin=$HOME/.local/bin
  beside=$(dirname "$found")
  if ! is_on_path "$bin" && [ -w "$beside" ]; then bin=$beside; fi
  mark='What runs when someone types "matcha"'
  if [ -e "$bin/matcha" ] && ! grep -q "$mark" "$bin/matcha"; then
    fail "There is another program called matcha: $bin/matcha. Nothing was changed."
  fi
  quoted() { printf "'%s'" "$(printf %s "$1" | sed "s/'/'\\\\''/g")"; }
  cat >"$new/matcha" <<END
#!/bin/sh
# $mark. It uses the Node that Matcha was installed with, as long as that is there.
node=$(quoted "$node")
[ -x "\$node" ] || node=node
exec "\$node" $(quoted "$home/current/dist/matcha.js") "\$@"
END
  chmod 755 "$new/matcha"

  # The one before this stays, because it may still be running.
  before=$(readlink "$home/current" || true)
  rm -rf "${home:?}/$version"
  mv "$new/package" "$home/$version"
  rm -f "$home/current"
  ln -s "$version" "$home/current"
  for old in "$home"/[0-9]*; do
    case ${old##*/} in
      "$version" | "$before") ;;
      *) rm -rf "$old" ;;
    esac
  done
  mkdir -p "$bin"
  # Not written in place: this can be a link to a file of yours.
  mv -f "$new/matcha" "$bin/matcha"

  works=yes
  "$bin/matcha" check || works=no
  if ! is_on_path "$bin"; then
    cat <<'END'

Your terminal does not look in ~/.local/bin yet. Put this line in ~/.zshrc or ~/.bashrc, and open a new one:

  export PATH="$HOME/.local/bin:$PATH"
END
  elif other=$(command -v matcha) && [ "$other" != "$bin/matcha" ] && ! grep -qF "$home/current/" "$other"; then
    printf '\n%s\n' "When you type matcha, you still get another one: $other"
  fi
  [ $works = yes ] ||
    fail '' 'Matcha is installed, but its browser does not start yet. Do what it says above, and then type: matcha check'
  # An agent that had Matcha before knows this.
  [ -z "$before" ] || return 0
  cat <<'END'

Now tell your agent:

  For anything on the web, use the `matcha` command. Run `matcha docs` first.
END
}

main
