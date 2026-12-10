#!/bin/sh
# Crawl check, run by hand after a rollout (spec 14, 17).
#   sh deploy/test/crawl.sh <host> <noindex|index>
#   sh deploy/test/crawl.sh staging.calo.one noindex
#   sh deploy/test/crawl.sh calo.one index
#
# Cookieless requests with a Googlebot and a GPTBot user agent against https://<host>. Prints PASS or
# FAIL per check and exits 1 if any check failed. Only reads; it sends no cookies and posts nothing.
#   noindex: every page sends "x-robots-tag: noindex, nofollow"; robots.txt is the two-line version;
#            /sitemap.xml is 404; one product is found from the /shop HTML.
#   index:   INDEX pages send no x-robots-tag, /account/orders answers 2xx or 3xx and still sends
#            noindex, nofollow;
#            robots.txt has the Sitemap line; /sitemap.xml is 200; one product is found from it.
set -u

if [ $# -ne 2 ]; then
  echo "usage: sh deploy/test/crawl.sh <host> <noindex|index>" >&2
  exit 2
fi
host=$1
mode=$2
case "$mode" in noindex | index) ;; *)
  echo "mode must be noindex or index" >&2
  exit 2
  ;;
esac
base=${CRAWL_SCHEME:-https}://$host

work=$(mktemp -d "${TMPDIR:-/tmp}/calo-crawl.XXXXXX")
trap 'rm -rf "$work"' EXIT
fails=0

pass() { echo "PASS $1"; }
fail() {
  echo "FAIL $1"
  fails=$((fails + 1))
}

ua_googlebot='Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
ua_gptbot='Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot'

# fetch <ua> <path>: writes $work/h (headers, lower-cased) and $work/b (body); prints the status code.
# No -L (redirects are checked as redirects) and no cookie jar.
fetch() {
  curl -sS -A "$1" -D "$work/h.raw" -o "$work/b" -w '%{http_code}' --max-time 30 "$base$2" 2>/dev/null || echo 000
  tr 'A-Z' 'a-z' <"$work/h.raw" 2>/dev/null | tr -d '\r' >"$work/h"
}
robots_header() { grep '^x-robots-tag:' "$work/h" | head -1 | sed 's/^x-robots-tag: *//'; }
# unescape: stdin to stdout with the HTML escapes of & ' " < > turned back into the characters;
# &amp; last, so "&amp;lt;" becomes "&lt;", not "<".
unescape() {
  sed -e 's/&lt;/</g; s/&#60;/</g; s/&#x3[cC];/</g' \
    -e 's/&gt;/>/g; s/&#62;/>/g; s/&#x3[eE];/>/g' \
    -e 's/&quot;/"/g; s/&#34;/"/g; s/&#x22;/"/g' \
    -e "s/&#x27;/'/g; s/&#39;/'/g; s/&apos;/'/g" \
    -e 's/&#38;/\&/g; s/&#x26;/\&/g; s/&amp;/\&/g'
}

# check_page <label> <ua> <path> <expected status>: status, and x-robots-tag per mode
check_status() {
  code=$(fetch "$2" "$3")
  if [ "$code" = "$4" ]; then pass "$1 $3 -> $4"; else fail "$1 $3 -> $code (want $4)"; fi
}
check_header() { # <label> <path-for-message> <want: none|noindex|noindex, nofollow>
  got=$(robots_header)
  case "$3" in
    none) if [ -z "$got" ]; then pass "$1 $2 has no x-robots-tag"; else fail "$1 $2 x-robots-tag '$got' (want none)"; fi ;;
    *) if [ "$got" = "$3" ]; then pass "$1 $2 x-robots-tag '$3'"; else fail "$1 $2 x-robots-tag '$got' (want '$3')"; fi ;;
  esac
}

if [ "$mode" = index ]; then page_header=none; else page_header='noindex, nofollow'; fi

# One product: from /sitemap.xml when indexable, else from the /shop HTML.
product=
if [ "$mode" = index ]; then
  code=$(fetch "$ua_googlebot" /sitemap.xml)
  product=$(grep -o "<loc>https://[^<]*/product/[^<]*</loc>" "$work/b" | head -1 | sed 's#<loc>https://[^/]*##; s#</loc>##')
else
  code=$(fetch "$ua_googlebot" /shop)
  product=$(grep -o 'href="/product/[^"#?]*"' "$work/b" | head -1 | sed 's#href="##; s#"$##')
fi
if [ -n "$product" ]; then pass "found a product: $product"; else fail "no product found ($mode, status $code)"; fi

for ua_name in googlebot gptbot; do
  if [ "$ua_name" = googlebot ]; then ua=$ua_googlebot; else ua=$ua_gptbot; fi

  for path in / /shop /our-story; do
    check_status "$ua_name" "$ua" "$path" 200
    check_header "$ua_name" "$path" "$page_header"
  done

  if [ -n "$product" ]; then
    code=$(fetch "$ua" "$product")
    if [ "$code" = 200 ]; then pass "$ua_name $product -> 200"; else fail "$ua_name $product -> $code (want 200)"; fi
    check_header "$ua_name" "$product" "$page_header"
    # The product name is the <title> up to " | calo."; it must be in the body (the h1 and the markup).
    # Next emits the HTML on one line, so count occurrences (grep -o), not lines. A name with & ' " < >
    # is escaped, and not always the same way in the title, the h1 and the JSON-LD (&#x27; or &#39;,
    # or not at all), so the title and the body are both unescaped before they are compared.
    title=$(tr '\n' ' ' <"$work/b" | sed -n 's#.*<title>\([^<]*\)</title>.*#\1#p' | head -1 | unescape)
    unescape <"$work/b" >"$work/b.text"
    name=${title%% | calo.}
    if [ -n "$name" ] && [ "$name" != "$title" ] && [ "$(grep -o -F -- "$name" "$work/b.text" | wc -l | tr -d " ")" -ge 2 ]; then
      pass "$ua_name $product body carries the name '$name'"
    else
      fail "$ua_name $product body does not carry the name (title '$title')"
    fi
  fi

  code=$(fetch "$ua" "/age-gate?callbackUrl=%2Fshop")
  loc=$(grep '^location:' "$work/h" | head -1 | sed 's/^location: *//')
  case "$loc" in /shop | "$base/shop") ok=1 ;; *) ok=0 ;; esac
  if [ "$code" = 308 ] && [ "$ok" = 1 ]; then pass "$ua_name /age-gate?callbackUrl=%2Fshop -> 308 /shop"; else fail "$ua_name /age-gate -> $code '$loc' (want 308 /shop)"; fi

  check_status "$ua_name" "$ua" /api/pitch-deck 404

  code=$(fetch "$ua" /robots.txt)
  lines=$(grep -c . "$work/b")
  if [ "$mode" = index ]; then
    if [ "$code" = 200 ] && grep -q "^Sitemap: https://calo.one/sitemap.xml" "$work/b" && grep -q "^Disallow: /account/" "$work/b"; then
      pass "$ua_name /robots.txt has the groups and the Sitemap line"
    else fail "$ua_name /robots.txt not the indexable version (status $code)"; fi
  else
    if [ "$code" = 200 ] && [ "$lines" = 2 ] && grep -qi "^user-agent: \*" "$work/b" && grep -qi "^allow: /\$" "$work/b" && ! grep -qi "sitemap" "$work/b"; then
      pass "$ua_name /robots.txt is the two-line version"
    else fail "$ua_name /robots.txt is not the two-line version (status $code, $lines lines)"; fi
  fi

  if [ "$mode" = index ]; then
    check_status "$ua_name" "$ua" /sitemap.xml 200
    # Signed out it is a page or a redirect to sign in; a 5xx would carry the header and hide a fault.
    code=$(fetch "$ua" /account/orders)
    case "$code" in
      2?? | 3??) pass "$ua_name /account/orders -> $code" ;;
      *) fail "$ua_name /account/orders -> $code (want 2xx or 3xx)" ;;
    esac
    check_header "$ua_name" /account/orders 'noindex, nofollow'
  else
    check_status "$ua_name" "$ua" /sitemap.xml 404
  fi
done

if [ "$fails" -gt 0 ]; then
  echo "$fails check(s) FAILED"
  exit 1
fi
echo "all checks passed"
