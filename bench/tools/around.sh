# For all tools alike: a home of their own, and a line in the log for each command and how long it took.
export HOME=$JOB_HOME TMPDIR=$JOB_HOME/tmp XDG_RUNTIME_DIR=$JOB_HOME/run
unset XDG_CACHE_HOME XDG_CONFIG_HOME XDG_STATE_HOME XDG_DATA_HOME
mkdir -p -m 700 "$XDG_RUNTIME_DIR"
tools=$MATCHA_BENCH/tools/node_modules
timed() {
  local start code words
  start=$(date +%s%N)
  "$@"
  code=$?
  words=$(printf '%s ' "${@:2}" | tr '\n\t' '  ' | cut -c1-600)
  [ -n "$JOB_LOG" ] && printf '%s\t%s\n' "$((($(date +%s%N) - start) / 1000000))" "$words" >>"$JOB_LOG"
  exit $code
}
