#!/usr/bin/env bash
# Installs or updates the FWD SEO Audit tool on a cPanel/WHM server. Run as root.
# Safe to run again: it updates the code and keeps existing settings and data.
#
#   CPUSER   cPanel account that owns the WordPress site and WHMCS (default: finalwebdesign)
#   PORT     local port for the audit service (default: 8091, bound to 127.0.0.1 only)
set -euo pipefail

CPUSER="${CPUSER:-finalwebdesign}"
PORT="${PORT:-8091}"
REPO="https://github.com/finalwebdesign/fwd-seo-audit"
HOME_DIR="/home/${CPUSER}"
APP_DIR="${HOME_DIR}/fwd-seo-audit"
NODE_BIN="/opt/cpanel/ea-nodejs22/bin"
SERVICE="fwd-seo-audit"
WP_DOMAIN="${WP_DOMAIN:-finalwebdesign.com}"
WHMCS_DOMAIN="${WHMCS_DOMAIN:-clients.finalwebdesign.com}"

say() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
as_user() { sudo -u "$CPUSER" -H env PATH="$NODE_BIN:/usr/local/bin:/usr/bin:/bin" "$@"; }

[ "$(id -u)" = 0 ] || { echo "Run as root"; exit 1; }
id "$CPUSER" >/dev/null || { echo "No such user $CPUSER"; exit 1; }
[ -x "$NODE_BIN/node" ] || { echo "Node 22 not found at $NODE_BIN (install ea-nodejs22 in EasyApache)"; exit 1; }

docroot() { awk '/^documentroot:/ {print $2}' "/var/cpanel/userdata/${CPUSER}/$1" 2>/dev/null; }

say "1/5 Code"
if [ -d "$APP_DIR/.git" ]; then
  as_user git -C "$APP_DIR" pull --ff-only
else
  as_user git clone "$REPO" "$APP_DIR"
fi
as_user bash -c "cd '$APP_DIR/service' && npm ci --omit=dev --no-audit --no-fund"
as_user mkdir -p "$APP_DIR/service/data"
chmod 700 "$APP_DIR/service/data"

say "2/5 Settings (.env)"
ENV_FILE="$APP_DIR/service/.env"
if [ ! -f "$ENV_FILE" ]; then
  if ss -ltn "( sport = :$PORT )" | grep -q LISTEN; then echo "Port $PORT is already in use. Re-run with PORT=<free port>"; exit 1; fi
  rnd() { openssl rand -hex 32; }
  cat > "$ENV_FILE" <<ENV
HOST=127.0.0.1
PORT=$PORT
API_KEY=$(rnd)
SESSION_SECRET=$(rnd)
ENCRYPTION_KEY=$(rnd)
DB_PATH=./data/audits.db
PAGESPEED_API_KEY=
TURNSTILE_SECRET=
PUBLIC_URL=
DASHBOARD_ORIGIN=https://$WP_DOMAIN
DASHBOARD_URL=https://$WP_DOMAIN/seo-audit/dashboard/
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
SMTP_URL=smtp://127.0.0.1:25
MAIL_FROM=Final Web Design <seo@$WP_DOMAIN>
MONTHLY_REPORTS=1
FREE_MAX_PAGES=25
FREE_DAILY_LIMIT=3
ENV
  chown "$CPUSER:$CPUSER" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  echo "Created $ENV_FILE with new random keys."
else
  echo "Keeping existing $ENV_FILE"
fi
PORT="$(awk -F= '/^PORT=/{print $2}' "$ENV_FILE")"
API_KEY="$(awk -F= '/^API_KEY=/{print $2}' "$ENV_FILE")"

say "3/5 Background service (systemd)"
cat > "/etc/systemd/system/${SERVICE}.service" <<UNIT
[Unit]
Description=FWD SEO Audit service
After=network-online.target
Wants=network-online.target

[Service]
User=$CPUSER
Group=$CPUSER
WorkingDirectory=$APP_DIR/service
ExecStart=$NODE_BIN/node --no-warnings --env-file=.env src/server.js
Environment=NODE_ENV=production
Restart=always
RestartSec=5
MemoryMax=2G
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null 2>&1
systemctl restart "$SERVICE"
for i in $(seq 1 20); do
  curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1 && break
  sleep 1
done
curl -fsS "http://127.0.0.1:$PORT/health" && echo " <- service is running" || { journalctl -u "$SERVICE" -n 30 --no-pager; exit 1; }

say "4/5 WordPress plugin"
WP_ROOT="$(docroot "$WP_DOMAIN")"
if [ -n "$WP_ROOT" ] && [ -f "$WP_ROOT/wp-config.php" ]; then
  PLUGIN_DIR="$WP_ROOT/wp-content/plugins/fwd-seo-audit"
  rm -rf "$PLUGIN_DIR.new"
  cp -r "$APP_DIR/wordpress-plugin/fwd-seo-audit" "$PLUGIN_DIR.new"
  chown -R "$CPUSER:$CPUSER" "$PLUGIN_DIR.new"
  rm -rf "$PLUGIN_DIR" && mv "$PLUGIN_DIR.new" "$PLUGIN_DIR"
  WP=""
  for c in /usr/local/bin/wp /usr/bin/wp "$HOME_DIR/bin/wp"; do [ -x "$c" ] && WP="$c" && break; done
  if [ -z "$WP" ]; then
    curl -fsSL -o /usr/local/bin/wp https://raw.githubusercontent.com/wp-cli/builds/gh-pages/phar/wp-cli.phar
    chmod +x /usr/local/bin/wp
    WP=/usr/local/bin/wp
  fi
  PHP_BIN="$(command -v php || echo /usr/local/bin/php)"
  wpc() { sudo -u "$CPUSER" -H "$PHP_BIN" "$WP" --path="$WP_ROOT" --skip-themes --quiet "$@"; }
  wpc plugin activate fwd-seo-audit || wpc plugin activate fwd-seo-audit --skip-plugins
  # Point the plugin at the local service. Keeps any other settings already saved.
  sudo -u "$CPUSER" -H env FWD_URL="http://127.0.0.1:$PORT" FWD_KEY="$API_KEY" "$PHP_BIN" "$WP" --path="$WP_ROOT" --skip-themes eval '
    $o = get_option("fwd_seo_audit_settings", []);
    $o["service_url"] = getenv("FWD_URL");
    $o["api_key"] = getenv("FWD_KEY");
    update_option("fwd_seo_audit_settings", $o);
    $r = FWD_SEO_Audit_Api_Client::health();
    echo is_wp_error($r) ? "WordPress cannot reach the service: " . $r->get_error_message() . "\n" : "WordPress is connected to the service.\n";
  '
else
  echo "WordPress not found for $WP_DOMAIN (looked in '${WP_ROOT:-?}'). Skipped."
fi

say "5/5 WHMCS module"
WHMCS_ROOT="$(docroot "$WHMCS_DOMAIN")"
if [ -n "$WHMCS_ROOT" ] && [ -d "$WHMCS_ROOT/modules/servers" ]; then
  rm -rf "$WHMCS_ROOT/modules/servers/fwdseoaudit"
  cp -r "$APP_DIR/whmcs-module/modules/servers/fwdseoaudit" "$WHMCS_ROOT/modules/servers/"
  chown -R "$CPUSER:$CPUSER" "$WHMCS_ROOT/modules/servers/fwdseoaudit"
  echo "Installed to $WHMCS_ROOT/modules/servers/fwdseoaudit"
else
  echo "WHMCS not found for $WHMCS_DOMAIN (looked in '${WHMCS_ROOT:-?}'). Skipped."
fi

say "Done"
echo "Service: systemctl status $SERVICE   Logs: journalctl -u $SERVICE -f"
echo "WHMCS server settings: Hostname 127.0.0.1:$PORT, Secure unticked, Password = API_KEY in $ENV_FILE"
