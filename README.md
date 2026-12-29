# Friction Log

A lightweight recruiting operations tracker. The app can run locally in a browser, or use optional PHP accounts with SQLite storage on compatible shared hosting.

## Browser-only mode

Open `index.html` in a modern browser, or serve this directory as static files. Without a working PHP API, activity data remains in that browser's localStorage. GitHub Pages serves this mode only; it cannot run PHP or SQLite.

```sh
python3 -m http.server 8000 --directory .
```

Then visit `http://localhost:8000`.

## PHP shared hosting

Upload the files to an HTTPS-enabled PHP web root on a host with **PHP 8.1+ and PDO SQLite** enabled. Opening the app through that host enables Sign in / Sign up. By default, the PHP endpoint creates `friction-log-private-data/friction-log.sqlite` beside the document root, outside the public web directory. The private directory is created with owner-only permissions. Ensure the PHP process can write there; if your host requires a different writable location, set `FRICTION_LOG_DATA_DIR` to a directory outside the public web root. An Apache `.htaccess` deny rule also protects the included `private-data` fallback directory. Do not expose the SQLite file or backups publicly.

Account data is saved in SQLite and is not written to localStorage while signed in. Browser-only records can be copied into an account at sign-in; declining keeps them on the device. Usernames are not email addresses. There is no password reset, so users must keep their credentials and download JSON backups. Use HTTPS for all account sign-ins.

Sign-up bot mitigation combines a session-bound SHA-256 proof-of-work, a hidden honeypot field, a minimum challenge age, and IP-based request limits. Login attempts are rate-limited too. This raises the cost of automated abuse without adding a CAPTCHA provider or external service; it is not a guarantee against determined attackers. Rate-limit keys are HMACed with a random key in the SQLite database rather than storing raw IP addresses. The hosting provider can access account data.

## Data and privacy

Browser-only records stay in localStorage. Signed-in records are sent to this server and stored in SQLite. Neither mode uses analytics or external APIs. Clearing browser data affects browser-only records; server account data requires a backup for portability. Export JSON backups regularly. CSV exports include the historical estimate stored with each entry.

Dashboard effort is a standardized estimate of active work, not elapsed waiting time, verified hours worked, or exact productivity.

## License

This project is distributed under the GNU General Public License v3.0. See [LICENSE](LICENSE).
