# Brisbane RSVP on AWS

Run the deployment in CloudShell for the AWS account that owns the public `mattandbibi.com` Route 53 zone. Select a region with SES production access. In the SES sandbox, both RSVP recipients must already be verified in that region.

```bash
git clone --depth 1 https://github.com/MattBibi/oz-mattandbibi.git oz-brisbane-rsvp
bash oz-brisbane-rsvp/aws-rsvp/deploy.sh
```

The script uses the AWS CLI region or an explicit region argument. It creates a single CloudFormation stack, adds DKIM records under `oz.mattandbibi.com`, and reports the API URL and SES sender verification status. If the account has more than one public zone with the same name, set `RSVP_HOSTED_ZONE_ID` to the authoritative zone ID before running the script.

The stack and every taggable resource it creates use `Project=oz.mattandbibi.com`. API routes, API integrations, the Lambda invoke permission, and Route 53 records have no individual tag support. The stack groups them with the tagged resources.

Once the script confirms the sender and API, use the `RsvpApiUrl` output in `index.html` as the value of the form’s `data-rsvp-api` attribute. Verify receipt of an authorized RSVP test in both hosts’ inboxes. The form’s email fallback works independently of the API.
