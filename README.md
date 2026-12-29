# Friction Log

Recruiting teams spend time chasing approvals, correcting requisitions, rescheduling interviews, and entering the same information twice. That work rarely shows up in hiring reports, even when it takes time away from recruiting.

Friction Log gives those tasks a quick, consistent record. Log an activity in seconds, apply a standard estimate, and see which kinds of operational work recur. Estimates are for finding patterns; they are not timesheets or claims of verified hours.

Use it in one browser without an account, or enable optional PHP accounts on your own host. There are no ATS integrations, analytics, or external services.

## What it does

- Records recruiting operations work with configurable standard minutes, counts, optional reasons, and notes.
- Shows estimated effort and activity patterns across selectable date ranges.
- Preserves each entry's original estimate when activity settings change.
- Exports CSV reports and JSON backups.
- Stores data in browser localStorage by default, or in your own SQLite database when signed in.

## Run in a browser

Open `index.html` in a modern browser, or serve this directory as static files:

```sh
python3 -m http.server 8000 --directory .
```

Then visit `http://localhost:8000`. With no PHP account service available, data stays in that browser's localStorage. GitHub Pages supports this browser-only mode; it cannot run PHP or SQLite.

## Optional PHP accounts

Upload the files to an HTTPS-enabled PHP web root on a host with **PHP 8.1+ and PDO SQLite** enabled. Opening the app through that host enables Sign in / Sign up.

By default, the PHP endpoint creates `friction-log-private-data/friction-log.sqlite` beside the document root, outside the public web directory. The private directory is created with owner-only permissions. Ensure the PHP process can write there; if your host requires another writable location, set `FRICTION_LOG_DATA_DIR` to a directory outside the public web root. An Apache `.htaccess` rule also protects the included `private-data` fallback directory. Do not expose the database or backups publicly.

Account data is stored in SQLite on your server and is not written to localStorage while signed in. Browser-only records can be copied into an account at sign-in; declining keeps them on the device. Usernames are not email addresses, and there is no password reset. Keep your credentials and download JSON backups. Use HTTPS for all account sign-ins.

Sign-up bot mitigation combines a session-bound SHA-256 proof-of-work, a hidden honeypot field, a minimum challenge age, and IP-based request limits. Login attempts are rate-limited too. This raises the cost of automated abuse without an external CAPTCHA service; it is not a guarantee against determined attackers. Rate-limit keys are HMACed with a random key in the SQLite database rather than storing raw IP addresses. The hosting provider can access account data.

## Data and privacy

Browser-only records stay in localStorage. Signed-in records are sent to your server and stored in SQLite. Neither mode uses analytics or external APIs. Clearing browser data affects browser-only records; server account data requires a backup for portability. Export JSON backups regularly. CSV exports include each entry's historical estimate.

Dashboard effort is a standardized estimate of active work, not elapsed waiting time, verified hours worked, or exact productivity.

## Author and license

Friction Log is created by **Billy Wilcosky** and is free to use under the GNU General Public License v3.0. The source files include a copyright notice naming Billy Wilcosky. If you redistribute this project or modified versions, retain the copyright and license notices and follow the GPL-3.0 terms; see [LICENSE](LICENSE).

For custom features, contact Billy at [wilcosky.com/contact](https://wilcosky.com/contact).
