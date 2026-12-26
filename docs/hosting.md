# Put Just Us online for two phones

Both people open the same private HTTPS link in a normal browser. Mr uses the red heart and Mrs uses the blue heart. Refreshing still requires the four-digit code. No phone app, GitHub account, or separate database service is needed.

## 1. Get a server and a hostname

1. Create an [Oracle Cloud Free Tier account](https://www.oracle.com/cloud/free/). Oracle [requires card verification](https://www.oracle.com/cloud/free/faq/). Choose the home region carefully. Follow the [Linux instance walkthrough](https://docs.oracle.com/en-us/iaas/Content/Compute/tutorials/first-linux-instance/overview.htm) in **Compute → Instances → Create instance**.
2. Choose **Ubuntu 24.04**, **VM.Standard.A1.Flex**, **1 OCPU**, **6 GB RAM** and the default boot disk, around 50 GB. Use the free Ubuntu image. Choose a public subnet with a public IPv4 address. Generate an SSH key pair and save the private key on your PC. Keep the key outside this project. Check the price estimate and [Always Free allowances](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) for your whole account before creating it. Avoid paid upgrades and resources covered only by trial credits.
3. In the subnet's security list, allow inbound TCP ports **80** and **443** from `0.0.0.0/0`. Restrict SSH port **22** to your own public IP with `/32`. Keep port **3000** closed. Keep outbound web and DNS access enabled. If using a host firewall, allow the web ports there as well.
4. Sign in at [DuckDNS](https://www.duckdns.org/) and create a free subdomain. Set its IPv4 address to **the VM's public IP**. Leave IPv6 blank unless configured. You can also point an existing hostname at the VM with an A record. Check in PowerShell with `Resolve-DnsName your-name.duckdns.org -Type A`. Wait until it shows the VM's address.

Oracle can run out of free capacity or [reclaim idle instances](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm). If no capacity is available, retry later or use the same package on another persistent Ubuntu VM. Free hosting has no guaranteed uptime. Keep backups off the VM.

## 2. Upload from Windows

Open PowerShell in the project folder. The archive is already in `release` if you received a packaged build. Regenerate it after code changes with `npm.cmd run package:deploy`. Only the app source, required artwork, build files, deployment scripts and this guide are included.

Change the first two values below to your downloaded private key path and public IP.

```powershell
$key = "$HOME\Downloads\your-oracle-key.key"
$vm = "YOUR_VM_PUBLIC_IP"
scp -i $key .\release\just-us.tar.gz "ubuntu@${vm}:just-us.tar.gz"
ssh -i $key "ubuntu@$vm"
```

**Want to move the existing posts?** By default the VM starts empty. Before first setup, use another PowerShell window in the project directory, set `$key` and `$vm` there too, and run the following. This makes a consistent copy of the local database, including media. The copy is private. Use Node.js 24 or later on the PC.

```powershell
node deploy/data.mjs backup .just-us/initial.sqlite
scp -i $key .\.just-us\initial.sqlite "ubuntu@${vm}:initial.sqlite"
```

## 3. Launch on Ubuntu

In the SSH terminal, run these commands as `ubuntu`. The script installs [Docker Engine and Compose](https://docs.docker.com/engine/install/ubuntu/) on a fresh Ubuntu 24.04 server. On other hosts install them first. Use a dedicated server with ports 80 and 443 available.

```bash
mkdir -p ~/just-us
cd ~/just-us
tar -xzf ~/just-us.tar.gz
bash deploy/setup.sh
```

If importing the optional snapshot, replace **only the last command** with `bash deploy/setup.sh "$HOME/initial.sqlite"`. Restoration is allowed only before a database exists. The script refuses to overwrite live data.

Enter the hostname without `https://` and two different four-digit passcodes when prompted. The codes are hidden as you type. The script writes the server-only settings to `.env` with restricted permissions. [Caddy](https://caddyserver.com/docs/automatic-https) obtains and renews the certificate. Once HTTPS works, setup prints a link like `https://your-name.duckdns.org/#…`.

**Save the entire link on both phones**, including everything after `#`. Share it privately and send passcodes separately. The plain hostname shows the login screen, but it cannot check a PIN without the private link. The [fragment](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment) stays out of the initial web request. The app sends it in the HTTPS sign-in body. Treat bookmarks, synced browser history and terminal output as private. Anyone with the link can try the PINs. The server can read the posts, so this is not end-to-end encryption.

Try both logins, send a photo or message and check the reply on the other phone. Close or refresh a tab to lock it again. The VM runs independently of your PC.

## Back up, update or recover

From `~/just-us` on the VM, run `bash deploy/backup.sh` regularly and before updates. It makes a checked SQLite snapshot in `backups/`. From your PC, copy the file off the server and store it privately. For example, replace FILE with the filename the command printed.

```powershell
scp -i $key "ubuntu@${vm}:just-us/backups/FILE.sqlite" "$HOME\Downloads\"
```

- **Update** — Regenerate and upload the archive. Extract it in the same directory and rerun `bash deploy/setup.sh` without a backup argument. It reuses the settings and the `just-us_moments` volume. Update Caddy with `sudo docker compose pull caddy` before rerunning setup. Keep the Ubuntu host patched.
- **Restore** — On a fresh VM, upload the saved snapshot as `initial.sqlite`, point DNS at the new VM, and use the first-setup import command. The new private link replaces the previous one.
- **Lost or exposed link** — In a private SSH session run `openssl rand -hex 32`. Edit `.env` with `nano .env` and replace `JUST_US_LINK_KEY` with the new output. Change the PINs too if needed. Rerun setup. Existing sessions end when the app restarts.
- **Troubleshoot** — Check `sudo docker compose ps`, `sudo docker compose logs --tail=40 app caddy` and `df -h`. If HTTPS is pending, verify DNS and inbound web ports, then rerun setup without importing again. Never bypass certificate warnings. Never share `.env`, the SSH key, private links, database snapshots or the output of `docker compose config`.
- **Persistence** — Use one app container. Sessions and failed-attempt counters are in memory. Messages, statuses, media and replies are in the Docker volume. Never remove the volume or use `docker compose down -v` on the live server. Review free disk space and remove old backups only after checking an off-server copy.
