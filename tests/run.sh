#!/usr/bin/env bash
# Runs checks the way a machine without a GPU can: with a software Vulkan driver, time limits made for it, and no
# more at once than it can take. Prints one line for each check, and the end of the output of those that failed.
#   bash tests/run.sh tests/fields.node.ts land.e2e.ts     these checks
#   bash tests/run.sh renderer | browser                   all checks of a kind; not scale.node.ts, a benchmark
#   bash tests/run.sh renderer 2/3                         the second third of the renderer checks, as CI splits them
set -uo pipefail
cd "$(dirname "$0")/.."
[ $# -gt 0 ] || { sed -n '2,6p' "$0"; exit 2; }
renderer=() browser=() part=1/1
for check in "$@"; do
    case "$check" in
        renderer) for f in tests/*.node.ts; do [ "$f" = tests/scale.node.ts ] || renderer+=("$f"); done ;;
        browser) browser+=(*.e2e.ts) ;;
        *.node.ts) [ -f "$check" ] || { echo "no such check: $check"; exit 2; }; renderer+=("$check") ;;
        *.e2e.ts) [ -f "$check" ] || { echo "no such check: $check"; exit 2; }; browser+=("$check") ;;
        [1-9]/[1-9]) part=$check ;;
        *) echo "not a *.node.ts or *.e2e.ts check: $check"; exit 2 ;;
    esac
done
if [ "$part" != 1/1 ]; then
    all=(${renderer[@]+"${renderer[@]}"}) renderer=()
    for i in "${!all[@]}"; do [ $((i % ${part#*/} + 1)) = "${part%/*}" ] && renderer+=("${all[$i]}"); done
    [ ${#renderer[@]} -gt 0 ] || { echo "no renderer checks in part $part"; exit 2; }
fi

[ -d node_modules ] || bun install || exit 1
if [ "$(uname)" = Linux ] && ! ls /usr/share/vulkan/icd.d/lvp_icd*.json >/dev/null 2>&1; then
    echo "installing a software Vulkan driver"
    sudo=$([ "$(id -u)" = 0 ] || echo sudo)
    { $sudo apt-get update && $sudo apt-get install -y mesa-vulkan-drivers; } >/dev/null 2>&1 || { echo "could not install mesa-vulkan-drivers"; exit 1; }
fi

failed=0
if [ ${#renderer[@]} -gt 0 ]; then
    # The local time limits of these are for a real GPU; the CI ones are for this.
    one() {
        local start=$SECONDS log
        log=$(mktemp)
        if CI=1 bun test "./$1" >"$log" 2>&1; then echo "pass  $1  $((SECONDS - start)) s"
        else echo "FAIL  $1  $((SECONDS - start)) s"; tail -n 60 "$log"; rm "$log"; return 1; fi
        rm "$log"
    }
    export -f one
    printf '%s\n' "${renderer[@]}" | xargs -P 2 -I{} bash -c 'one {}' || failed=1
fi
if [ ${#browser[@]} -gt 0 ]; then
    # After the others, never beside them: both use every core. A retry would hide a check that fails now and then.
    # The CI limits would have a failure wait five minutes; the local ones are enough for light drawing.
    env -u CI bunx playwright test "${browser[@]}" --retries 0 --trace off --workers 2 --reporter list || failed=1
fi
exit $failed
