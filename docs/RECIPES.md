# CLI Recipes

Worked setups for unattended certificates. The option reference is in [CLI.md](CLI.md). The Pebble suite (`__tests__/pebble/cli.test.ts`) runs the same `cert`, `renew`, `revoke` and `account show` invocations with `--yes --json`, a `--dns-hook` and `--no-precheck`.

Paths below use `/etc/ssl/acme/`. Keep that directory readable by root only: it holds the account key and the certificate keys.

## First certificate

Issue once by hand, with the same hooks the timer will use. The account key is created on the first run.

```bash
acme-love cert --production --yes \
  -d example.com -d www.example.com -e admin@example.com \
  -o /etc/ssl/acme \
  --challenge dns-01 \
  --dns-hook /etc/ssl/acme/dns-add.sh --cleanup-hook /etc/ssl/acme/dns-del.sh \
  --deploy-hook 'systemctl reload nginx'
```

This writes `/etc/ssl/acme/example.com.crt`, `/etc/ssl/acme/example.com.key` (mode `0600`) and `/etc/ssl/acme/account-key.json`.

## Renewal with a systemd timer

`renew` exits 0 and changes nothing until the CA's renewal window (ARI) or `--days-before` says the certificate is due. `--deploy-hook` runs only when a new certificate was written, so the server is reloaded only then.

```ini
# /etc/systemd/system/acme-love-renew.service
[Unit]
Description=Renew TLS certificates with acme-love
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/bin/acme-love-renew-all
```

```ini
# /etc/systemd/system/acme-love-renew.timer
[Unit]
Description=Daily acme-love renewal check

[Timer]
OnCalendar=daily
RandomizedDelaySec=1h
Persistent=true

[Install]
WantedBy=timers.target
```

```bash
systemctl daemon-reload
systemctl enable --now acme-love-renew.timer
systemctl list-timers acme-love-renew.timer
```

With cron instead of systemd:

```cron
# /etc/cron.d/acme-love
17 3 * * * root /usr/local/bin/acme-love-renew-all >> /var/log/acme-love.log 2>&1
```

## Several certificates

`renew` takes one `--cert`. Loop over the files; the names come from each certificate, and the new files replace `site.crt` and `site.key`.

```bash
#!/bin/sh
# /usr/local/bin/acme-love-renew-all
status=0
for crt in /etc/ssl/acme/*.crt; do
  acme-love renew --cert "$crt" --production --yes \
    --account-key /etc/ssl/acme/account-key.json \
    --challenge dns-01 \
    --dns-hook /etc/ssl/acme/dns-add.sh --cleanup-hook /etc/ssl/acme/dns-del.sh \
    --deploy-hook 'systemctl reload nginx' \
    --json || status=1
done
exit $status
```

One failed certificate does not stop the others; the script exits 1 so the failure shows in `systemctl status` or cron mail. Exit codes are listed in [CLI.md](CLI.md#scripting-json-output-and-exit-codes).

## DNS hooks for an API-driven provider (Cloudflare)

The hooks get `ACME_RECORD_NAME`, `ACME_RECORD_VALUE` and `ACME_DOMAIN` in the environment. These two use the Cloudflare API with a token limited to DNS edits for the zone.

```bash
#!/bin/sh
# /etc/ssl/acme/dns-add.sh
set -e
. /etc/ssl/acme/cloudflare.env   # CF_API_TOKEN=..., CF_ZONE_ID=...
curl -fsS -X POST "https://api.cloudflare.com/client/v4/zones/$CF_ZONE_ID/dns_records" \
  -H "Authorization: Bearer $CF_API_TOKEN" -H 'Content-Type: application/json' \
  --data "{\"type\":\"TXT\",\"name\":\"$ACME_RECORD_NAME\",\"content\":\"$ACME_RECORD_VALUE\",\"ttl\":60}" \
  > /dev/null
```

```bash
#!/bin/sh
# /etc/ssl/acme/dns-del.sh
set -e
. /etc/ssl/acme/cloudflare.env
api="https://api.cloudflare.com/client/v4/zones/$CF_ZONE_ID/dns_records"
for id in $(curl -fsS -G "$api" -H "Authorization: Bearer $CF_API_TOKEN" \
  --data-urlencode "type=TXT" --data-urlencode "name=$ACME_RECORD_NAME" \
  --data-urlencode "content=$ACME_RECORD_VALUE" | jq -r '.result[].id'); do
  curl -fsS -X DELETE "$api/$id" -H "Authorization: Bearer $CF_API_TOKEN" > /dev/null
done
```

After `dns-add.sh`, the CLI waits until the authoritative servers return the record (up to 120 s). Raise it for slow providers with `--dns-timeout 600`.

## DNS hook for acme-dns

With [acme-dns](https://github.com/joohoi/acme-dns), `_acme-challenge.example.com` is a CNAME to the acme-dns subdomain, and the hook updates that one record. The CLI's check follows the CNAME, as the CA does. acme-dns keeps the last two values, so a certificate for `example.com` and `*.example.com` works without a cleanup hook.

```bash
#!/bin/sh
# /etc/ssl/acme/acme-dns-add.sh
set -e
. /etc/ssl/acme/acme-dns.env   # ACMEDNS_URL, ACMEDNS_USER, ACMEDNS_KEY, ACMEDNS_SUBDOMAIN
curl -fsS -X POST "$ACMEDNS_URL/update" \
  -H "X-Api-User: $ACMEDNS_USER" -H "X-Api-Key: $ACMEDNS_KEY" \
  --data "{\"subdomain\":\"$ACMEDNS_SUBDOMAIN\",\"txt\":\"$ACME_RECORD_VALUE\"}" > /dev/null
```

## Split-horizon DNS or a private CA

When the client cannot see what the CA sees (an internal resolver, step-ca, Pebble), skip the local check with `--no-precheck`. The challenge is answered right after the hook returns, so the hook itself must wait until the record is live.

## ZeroSSL and Google Trust Services (EAB)

Both CAs need External Account Binding on the first registration. Take the key ID and HMAC key from the CA's dashboard (ZeroSSL: Developer → EAB Credentials; Google: `gcloud publicca external-account-keys create`). Pass them through the environment rather than the command line, so they do not show in `ps` or shell history.

```bash
export ACME_EAB_KID='...' ACME_EAB_HMAC_KEY='...'

acme-love cert --provider zerossl --yes -d example.com -e admin@example.com \
  -o /etc/ssl/acme/zerossl --challenge dns-01 --dns-hook /etc/ssl/acme/dns-add.sh

acme-love cert --provider google --yes -d example.com -e admin@example.com \
  -o /etc/ssl/acme/google --challenge dns-01 --dns-hook /etc/ssl/acme/dns-add.sh
```

EAB is needed only to create the account. Later `renew` runs use the stored account URL and need no EAB values. Use `--provider google --env staging` to try Google's staging directory first. See [EAB.md](EAB.md) for the library API.
