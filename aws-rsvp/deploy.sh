#!/usr/bin/env bash
set -euo pipefail

project=oz.mattandbibi.com
stack=oz-mattandbibi-rsvp
zone=mattandbibi.com
recipient_one=souzabibiana@hotmail.com
recipient_two=matt@mattcarolan.net
source_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)

if ! command -v aws >/dev/null || ! command -v python3 >/dev/null; then
  printf 'Run this script in AWS CloudShell or with AWS CLI and Python 3 installed.\n' >&2
  exit 1
fi

rsvp_region=${1:-${AWS_REGION:-${AWS_DEFAULT_REGION:-}}}
if [[ -z "$rsvp_region" ]]; then
  rsvp_region=$(aws configure get region || true)
fi
if [[ -z "$rsvp_region" ]]; then
  printf 'Pass the region where this AWS account can send through SES.\n' >&2
  exit 1
fi

aws_cli=(aws --no-cli-pager --region "$rsvp_region")
account_id=$("${aws_cli[@]}" sts get-caller-identity --query Account --output text)
printf 'Deploying %s in account %s, region %s.\n' "$stack" "$account_id" "$rsvp_region"

sending=$("${aws_cli[@]}" sesv2 get-account --query SendingEnabled --output text)
if [[ "$sending" != True ]]; then
  printf 'SES sending is disabled in %s.\n' "$rsvp_region" >&2
  exit 1
fi

production=$("${aws_cli[@]}" sesv2 get-account --query ProductionAccessEnabled --output text)
if [[ "$production" != True ]]; then
  for recipient in "$recipient_one" "$recipient_two"; do
    verified=$("${aws_cli[@]}" sesv2 get-email-identity --email-identity "$recipient" \
      --query VerifiedForSendingStatus --output text 2>/dev/null || true)
    if [[ "$verified" != True ]]; then
      printf 'SES is in the sandbox in %s and %s is unverified. Use a production-enabled SES region or verify both recipient addresses in this region.\n' \
        "$rsvp_region" "$recipient" >&2
      exit 1
    fi
  done
fi

zone_id=${RSVP_HOSTED_ZONE_ID:-}
if [[ -z "$zone_id" ]]; then
  zone_ids=$("${aws_cli[@]}" route53 list-hosted-zones-by-name --dns-name "$zone" \
    --query 'HostedZones[?Name==`"mattandbibi.com."` && Config.PrivateZone==`false`].Id' --output text)
  read -r -a matches <<< "$zone_ids"
  if [[ ${#matches[@]} -ne 1 || ${matches[0]:-None} == None ]]; then
    printf 'Set RSVP_HOSTED_ZONE_ID to the authoritative public %s hosted zone ID.\n' "$zone" >&2
    exit 1
  fi
  zone_id=${matches[0]}
fi
zone_id=${zone_id#/hostedzone/}

rendered_template=$(mktemp)
trap 'rm -f -- "$rendered_template"' EXIT
python3 - "$source_dir/template.json" "$source_dir/handler.cjs" "$rendered_template" <<'PY'
import json
import sys
from pathlib import Path

template_path, source_path, output_path = map(Path, sys.argv[1:])
template = json.loads(template_path.read_text(encoding="utf-8"))
template["Resources"]["RsvpFunction"]["Properties"]["Code"]["ZipFile"] = source_path.read_text(encoding="utf-8")
output_path.write_text(json.dumps(template), encoding="utf-8")
PY

"${aws_cli[@]}" cloudformation deploy \
  --stack-name "$stack" \
  --template-file "$rendered_template" \
  --capabilities CAPABILITY_IAM \
  --parameter-overrides "HostedZoneId=$zone_id" "RecipientEmails=$recipient_one,$recipient_two" \
  --tags "Project=$project" \
  --no-fail-on-empty-changeset

endpoint=$("${aws_cli[@]}" cloudformation describe-stacks --stack-name "$stack" \
  --query 'Stacks[0].Outputs[?OutputKey==`"RsvpApiUrl"`].OutputValue | [0]' --output text)
printf 'RSVP API endpoint: %s\n' "$endpoint"

identity_query='{Verified:VerifiedForSendingStatus,Dkim:DkimAttributes.Status,Project:Tags[?Key==`"Project"`].Value | [0]}'
printf 'Waiting for SES to verify the dedicated sending identity.\n'
for ((attempt = 0; attempt < 18; attempt++)); do
  identity=$("${aws_cli[@]}" sesv2 get-email-identity --email-identity "$project" \
    --query "$identity_query" --output json)
  if python3 -c 'import json, sys; i=json.load(sys.stdin); sys.exit(0 if i["Verified"] and i["Dkim"] == "SUCCESS" and i["Project"] == "oz.mattandbibi.com" else 1)' <<< "$identity"; then
    printf 'SES sender verified, DKIM enabled, and project tag confirmed.\n'
    response=$(curl --silent --show-error --max-time 20 --output /dev/null --write-out '%{http_code}' \
      --header "Origin: https://$project" --header 'Content-Type: application/json' --data '{}' "$endpoint")
    if [[ "$response" != 400 ]]; then
      printf 'The RSVP endpoint returned HTTP %s for an empty request. Expected HTTP 400.\n' "$response" >&2
      exit 1
    fi
    printf 'RSVP API validated without sending email.\n'
    exit 0
  fi
  sleep 10
done

printf 'Stack deployed. SES sender verification or the identity tag is still pending. Re-run this command to check again before switching the website.\n' >&2
exit 2
