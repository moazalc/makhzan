# Small pure helpers shared by `trial`. No side effects, so tests can source it.

RESERVED=" dev staging production www api admin trial "

valid_name() { # 2-20 lowercase letters, digits or hyphens, starting with a letter
  [[ $1 =~ ^[a-z][a-z0-9-]{0,18}[a-z0-9]$ ]] && [[ $RESERVED != *" $1 "* ]]
}

today() { echo "${TRIAL_TODAY:-$(date -u +%F)}"; }                       # TRIAL_TODAY is for tests
add_days() { date -u -d "$1 +$2 days" +%F; }                             # add_days <date> <n>
days_until() { echo $(( ($(date -u -d "$1" +%s) - $(date -u -d "$(today)" +%s)) / 86400 )); }

# Which reminder is due? Prints 7, 3 or 1, or nothing. A missed day is caught up
# by the next run, and each reminder goes out once.
due_reminder() { # due_reminder <days left> <last reminder sent, or empty>
  local left=$1 last=${2:-999} t due=
  for t in 7 3 1; do [ "$left" -le "$t" ] && due=$t; done
  [ -n "$due" ] && [ "$due" -lt "$last" ] && echo "$due"
  return 0
}
