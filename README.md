# Friction Log

A lightweight, local-first recruiting operations tracker. It uses plain HTML, CSS and modern JavaScript; there are no dependencies, backend services, analytics, or account requirements.

## Run locally

Open `index.html` in a modern browser, or serve this directory as static files:

```sh
python3 -m http.server 8000
```

Then visit `http://localhost:8000`. The app can be hosted on any static web host. Browser storage is tied to the browser and device; use **Export → Download backup** to keep a portable copy.

## Data and privacy

Records are stored in this browser's localStorage. They are not encrypted or sent to a server. Clearing browser data or changing devices can make records unavailable. Export a JSON backup regularly. CSV exports are intended for reporting and include the historical estimate stored with each entry.

Dashboard effort is a standardized estimate of active recruiting work, not elapsed waiting time, verified hours worked, or exact productivity.

## License

This project is distributed under the GNU General Public License v3.0. See [LICENSE](LICENSE).
