# Server deployment

The lifecycle scripts support Linux with a running systemd, on amd64 or arm64. Run them as root through `sudo`. Debian and Ubuntu dependencies can be installed automatically; on other distributions, install the tools listed by the script first and use `--no-install-deps`.

## Choose how visitors connect

From an extracted server bundle or source checkout, run `sudo bash setup.sh` for interactive setup. It asks whether to use your own reverse proxy or expose an IP:port, then offers automatic Caddy configuration. The Caddy answer defaults to **No**. Supplying `--domain` alone does not enable Caddy.

| Choice | Command | Application binding |
| --- | --- | --- |
| Own reverse proxy | `sudo bash setup.sh --mode proxy --origin https://blog.example.com` | `127.0.0.1:8080` |
| Direct IP:port | `sudo bash setup.sh --mode direct --origin http://203.0.113.10:8080` | `0.0.0.0:8080` |
| Automatic Caddy and HTTPS | `sudo bash setup.sh --mode caddy --domain blog.example.com` | `127.0.0.1:8080` |

Replace the example address with your server address. For a different port, add `--listen 0.0.0.0:9090` in direct mode and use the same port in `--origin`. IPv6 public origins use brackets, for example `http://[2001:db8::1]:8080`; add `--listen '[::]:8080'` to listen on IPv6. Own-proxy mode accepts a loopback binding only. Noninteractive setup defaults to own-proxy mode and requires an origin.

The scripts do not edit DNS, operating-system firewall rules, or cloud security groups. For direct access, open the chosen TCP port yourself. For an existing proxy, forward requests to `http://127.0.0.1:8080` and set the origin to the exact public URL. Preserve paths and query strings; bypass caching for `/api/`, `/admin/`, and `/preview/`.

Automatic Caddy mode installs Caddy when necessary, adds a marked import to `/etc/caddy/Caddyfile`, validates the configuration, and enables/reloads its service. Its site configuration lives in `/etc/caddy/unfold.caddy`. Point the selected domain's DNS at this server and allow TCP 80/443 for certificate issuance and public access.

## Prepare a small-server bundle

On a development computer with Go, Python 3.11+, Node 22.12+ and the site's npm dependencies installed:

```sh
cd site
npm ci
cd ..
python scripts/package_server.py --arch amd64
```

Use `--arch arm64` for ARM servers. This produces `artifacts/unfold-server-linux-amd64.tar.gz` and a matching `.sha256` file. The bundle contains a Linux binary, the source needed for updates/workers, and an empty bilingual public site. Private content, credentials, uploaded photographs, and sample articles are excluded.

Upload both files to the server. In the upload directory:

```sh
sha256sum -c unfold-server-linux-amd64.tar.gz.sha256
mkdir -p unfold-install
tar -xzf unfold-server-linux-amd64.tar.gz -C unfold-install
cd unfold-install
sudo bash setup.sh
```

With a prebuilt bundle, the serving host needs neither Go nor Node. The default is an external build worker, suitable for a 512 MB serving host. Source-only installation compiles Go with one compiler process and installs an isolated official Go toolchain if required. The source-only homepage becomes available after the first successful frontend build.

## Finish publication

Setup prints the public URL, admin URL, access-key retrieval command, and service commands. Open `/admin/`, sign in, then write or edit an entry. Save a draft, preview, and publish. Chinese and English versions are built in the same publication.

Run one build worker on your development computer or another build-capable host. Use an up-to-date checkout and install the site's dependencies. Set `ADMIN_TOKEN` to the server's key and `SITE_URL` to its public origin, then run:

```sh
python scripts/build_worker.py --server https://blog.example.com
```

For direct access, use the HTTP IP:port origin instead. In PowerShell, environment variables use `$env:ADMIN_TOKEN='...'` and `$env:SITE_URL='...'`. On Linux/macOS, use `export ADMIN_TOKEN='...'` and `export SITE_URL='...'`. Keep the worker running while previewing or publishing. The admin reports when the release is live; queued jobs wait while the worker is offline.

For a host with enough build memory, add `--with-worker` during setup. This installs a compatible Node LTS toolchain and enables `unfold-worker.service`. Its memory cap is 1 GB; the serving process has a separate 192 MB cap. Use an external worker on small hosts. Do not run both workers for the same site.

## Start, stop, and inspect

| Action | Command |
| --- | --- |
| Start | `sudo systemctl start unfold` |
| Stop | `sudo systemctl stop unfold` |
| Restart | `sudo systemctl restart unfold` |
| Status | `sudo systemctl status unfold --no-pager` |
| Live logs | `sudo journalctl -u unfold -f` |
| Recent logs | `sudo journalctl -u unfold -n 100 --no-pager` |
| Disable boot startup | `sudo systemctl disable unfold` |
| Enable boot startup | `sudo systemctl enable unfold` |
| Read the admin key | `sudo grep '^ADMIN_TOKEN=' /etc/unfold/unfold.env` |

Setup enables boot startup. systemd restarts the process on failure; an explicit stop leaves it stopped. An optional local worker follows the main service's stop/restart lifecycle and starts with it. To inspect that worker independently, replace `unfold` with `unfold-worker` in the status/log commands. An externally running worker has its own lifecycle.

## Change access mode later

Enable managed Caddy after initially deploying with an IP:port or your own proxy:

```sh
sudo bash /opt/unfold/current/update.sh --configure-only --mode caddy --domain blog.example.com
```

Switch to your own proxy:

```sh
sudo bash /opt/unfold/current/update.sh --configure-only --mode proxy --origin https://blog.example.com
```

Or expose a direct port:

```sh
sudo bash /opt/unfold/current/update.sh --configure-only --mode direct --origin http://203.0.113.10:8080
```

These commands retain content and the admin key, back up configuration, update the service binding/cookie settings, and restart the service. Changing the public origin queues a frontend rebuild; update `SITE_URL` on an external worker too. Leaving managed Caddy removes only Unfold's marked import and fragment. Caddy itself and unrelated sites remain installed.

Enable or disable the on-server worker with `update.sh --configure-only --with-worker` or `--without-worker`. Explicitly stop an existing external worker before enabling the on-server worker.

## Update and roll back

Fetch and build the configured Git branch, initially `main`:

```sh
sudo bash /opt/unfold/current/update.sh
```

For a small server, prepare a new prebuilt bundle on your development computer, upload it, then use:

```sh
sudo bash /opt/unfold/current/update.sh --bundle /tmp/unfold-server-linux-amd64.tar.gz
```

The new code is staged before downtime. Services stop for a consistent private backup, then an atomic application symlink switches releases. A failed service health check restores the previous application and configuration. Successful updates queue a fresh build using published revisions; private draft edits stay private. Existing public pages remain live until that frontend build finishes. Keep an external worker's checkout updated when changing the site source.

```sh
sudo bash /opt/unfold/current/update.sh --rollback
```

Rollback restores the previous code/configuration and queues another frontend build. Content revision history stays intact; rollback does not undo articles written since the update. `--source /path/to/checkout`, `--ref branch-name`, `--binary /path/to/linux-binary`, and `--no-install-deps` are available for controlled deployments. Run `--help` for all options. A setup preview is available without root or Linux:

```sh
python deploy/manage.py setup --mode direct --origin http://203.0.113.10:8080 --dry-run
```

## Paths and backups

| Default path | Contents |
| --- | --- |
| `/opt/unfold/current` | Active application release symlink |
| `/opt/unfold/previous` | Previous application release symlink |
| `/opt/unfold/releases/` | Application code and binaries |
| `/opt/unfold/toolchains/` | Optional isolated build toolchains |
| `/var/lib/unfold/` | Content Git, local media, BYOK settings, frontend releases and jobs |
| `/etc/unfold/unfold.env` | Credentials and runtime environment, root-readable |
| `/etc/unfold/install.json` | Installation state |
| `/var/backups/unfold/` | Private backup archives |

Updates and uninstallations create backups containing content history, all local media, BYOK keys, and configuration. Generated jobs/releases are excluded. Keep these archives private and copy them off-host. They differ from the admin's content-only exports, which exclude BYOK settings.

To restore a server backup, stop the service, extract the archive into a separate directory, restore its `data/` and `config/` into the recorded paths, and set data ownership to the service user. Keep the old directories until the restored installation works. Reinstall compatible application code if needed, then rebuild the frontend from published content. The backup's `current.json` can reference a generated release that was excluded; the rebuild replaces that pointer.

Application releases, frontend artifacts, Git history and private backups have no automatic retention policy yet. Monitor disk space, especially on a 5 GB host. Retain `current` and `previous` application targets, the live frontend release, and required history/backups when pruning. `--no-backup` explicitly skips an automatic backup.

Custom directories are supported during setup with `--prefix`, `--data-dir`, `--config-dir`, and `--backup-dir`. They must be separate absolute paths without whitespace. On later commands, supply the custom `--config-dir`; other paths come from the saved installation state.

## Uninstall

Remove application code, systemd units and Unfold's optional Caddy fragment while retaining content, credentials and backups:

```sh
sudo bash /opt/unfold/current/uninstall.sh
```

Also delete content and credentials:

```sh
sudo bash /opt/unfold/current/uninstall.sh --purge --yes
```

Backups and shared system packages remain in both cases. Reinstallation after a non-purge uninstall should reuse the original data/config paths and public origin. The scripts check their installation marker and directory boundaries before removing managed paths.
