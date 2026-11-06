#!/bin/sh
# Checks every file listed in weights.sha256 (all under weights/) against its
# pinned SHA-256. On any mismatch or missing file it prints a plain message and exits 1. Usage: sh verify-weights.sh [root]
cd "${1:-$(dirname "$0")}"
status=0
while read -r digest rel; do
  f="weights/$rel"
  if [ ! -f "$f" ]; then echo "MISSING  $rel (expected at $f)"; status=1; continue; fi
  actual=$(shasum -a 256 "$f" | cut -d' ' -f1)
  if [ "$actual" = "$digest" ]; then echo "OK       $rel"; else echo "MISMATCH $rel: this file is not the one the project verified (got ${actual%"${actual#????????????}"}..., expected ${digest%"${digest#????????????}"}...). Delete it and run setup.sh again; do not use it."; status=1; fi
done < weights.sha256
[ "$status" = 0 ] || echo "Weights check FAILED: the service will refuse to start until every file matches."
exit $status
