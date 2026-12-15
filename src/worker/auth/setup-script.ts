export function setupScript(origin: string) {
  return String.raw`#!/bin/sh
set -eu
umask 077
base='${origin}'
dir="$HOME/.config/openhtml"
name=$(hostname | cut -c 1-80)
system=$(uname -sm | cut -c 1-100)
reply=$(curl -qfsS --max-time 15 --data-urlencode "name=$name" --data-urlencode "system=$system" "$base/api/auth/device/start")
code=$(printf '%s' "$reply" | sed -n 's/.*"code":"\([A-Z2-9]*-[A-Z2-9]*\)".*/\1/p')
secret=$(printf '%s' "$reply" | sed -n 's/.*"secret":"\([0-9a-f]*\)".*/\1/p')
[ -n "$code" ] && [ -n "$secret" ] || { echo 'OpenHTML pairing failed.' >&2; exit 1; }
link="$base/approve/$code"
printf 'OpenHTML • %s\n%s\n' "$code" "$link" >&2
if command -v open >/dev/null 2>&1; then
  open "$link" </dev/null >/dev/null 2>&1 &
elif command -v xdg-open >/dev/null 2>&1; then
  xdg-open "$link" </dev/null >/dev/null 2>&1 &
fi
end=$(($(date +%s) + 600))
while [ "$(date +%s)" -lt "$end" ]; do
  sleep 3
  token=$(printf 'secret=%s' "$secret" | curl -qfsS --max-time 15 --data-binary @- "$base/api/auth/device/poll") || exit 1
  [ "$token" != pending ] || continue
  printf '%s\n' "$token" | grep -Eq '^oh_dev_[0-9a-f]{64}$' || exit 1
  [ "$(printf %s "$token" | wc -c)" -eq 71 ] || exit 1
  mkdir -p "$dir"
  temp=$(mktemp "$dir/.curlrc.XXXXXXXX")
  trap 'rm -f "$temp"' EXIT
  {
    printf 'url = "%s/_deploy"\nheader = "Authorization: Bearer %s"\nsilent\nshow-error\n' "$base" "$token"
    if curl -q --help all 2>/dev/null | grep -q -- '--fail-with-body'; then
      printf 'fail-with-body\n'
    fi
  } > "$temp"
  chmod 600 "$temp"
  mv -f "$temp" "$dir/curlrc"
  echo 'OpenHTML paired. Upload with curl -K "$HOME/.config/openhtml/curlrc" -T demo.html'
  exit 0
done
echo 'OpenHTML pairing expired.' >&2
exit 1
`;
}
