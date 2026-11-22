# Messenger

Messenger is a local browser application for account registration, direct and group conversations, persistent message history, HTTP and Socket.IO messaging, and per-profile light/dark appearance settings. The repository also retains a Study Board page and API as a reference application.

This guide is the clean-checkout setup and handoff procedure. It assumes a Debian 12 or Ubuntu machine and does not require access to the developers' machines or accounts. The application runs on loopback and uses a local MongoDB container; no hosted service is required.

## Prerequisites

Install these tools before cloning or building the application:

| Software | Required version / purpose |
|---|---|
| Debian 12 or Ubuntu LTS | Recommended clean-machine environment. WSL2 with Docker Desktop can be used from Windows. |
| Node.js | **24 LTS**. The server uses Node's `--env-file` support and the client toolchain is pinned by the lockfile. |
| npm | Bundled with Node.js 24. `npm ci` uses the committed lockfiles to install the exact dependency tree. |
| Docker Engine and Docker Compose | Compose v2 (`docker compose`). Docker runs MongoDB 7.0 locally. |
| Git | Clone the repository and inspect or update the checkout. |
| OpenSSL | Generate a random local JWT signing secret with `openssl rand -hex 32`. |
| Current browser | Use a modern Chromium, Firefox, or Safari browser for the Vite client. |

Confirm the installed versions:

```bash
node --version
npm --version
docker --version
docker compose version
git --version
openssl version
```

Use Node 24 LTS for the documented setup. The earlier project verification on Windows used Node 26, but that does not replace a clean Debian/Node 24 check.

## Clone and install dependencies

From a terminal, clone the repository and enter its root directory. Replace the URL with the repository URL provided by your course if it differs:

```bash
git clone https://github.com/UD-CPS490-26F/cps490-26f-goliasa1.git
cd cps490-26f-goliasa1
```

Install backend and client dependencies from their respective lockfiles:

```bash
npm ci
cd src/client
npm ci
cd ../..
```

Run `npm ci` from the repository root and `src/client` after a fresh clone, after changing either package lockfile, or when rebuilding the project from a clean machine. Do not use `npm install` for the reproducible handoff setup.

## Safe local configuration

The checked-in template is [`src/.env.example`](src/.env.example). It contains an empty secret field and a localhost-only MongoDB URI; it does not contain a usable secret. Copy it to the ignored local configuration file:

```bash
cp src/.env.example src/.env.local
```

Generate a fresh signing secret:

```bash
openssl rand -hex 32
```

Copy the 64-character hexadecimal output into `JWT_SECRET` in `src/.env.local`. Leave `MONGODB_URI` pointing to the local Compose port unless you intentionally use another local database:

```dotenv
# Local development configuration. Generate a new secret; do not commit it.
JWT_SECRET=PASTE_YOUR_64_HEX_CHARACTER_OPENSSL_OUTPUT_HERE
MONGODB_URI=mongodb://127.0.0.1:27018/capstone_notes_primer
```

The block above is an example only; the placeholder is not a valid secret. Do not paste the placeholder into a running configuration. Keep the generated value private and do not commit or share `src/.env.local`. The repository `.gitignore` excludes it.

On Windows PowerShell, use `Copy-Item src/.env.example src/.env.local`; generate the secret with `openssl rand -hex 32` if OpenSSL is available, then edit the copied file in a text editor.

## Start local MongoDB

From the repository root, start the Compose database service:

```bash
docker compose up -d mongodb
docker compose ps
```

Wait for the `mongodb` service health status to show `healthy`. The Compose file runs `mongo:7.0`, publishes it only on `127.0.0.1:27018`, and stores its data in the named `notes-data` volume. To inspect startup or health-check failures:

```bash
docker compose logs --tail=100 mongodb
```

## Run the application

Open two terminals at the repository root. The backend and Vite development server run separately.

**Terminal 1 — Express API and Socket.IO backend:**

```bash
npm run local
```

The `local` script runs `src/server.js` with `src/.env.local` loaded and watches server files for changes. When MongoDB connects successfully, the backend prints:

```text
Listening on http://127.0.0.1:3000
```

**Terminal 2 — React client:**

```bash
cd src/client
npm run dev
```

Open <http://127.0.0.1:5173/>. Vite proxies `/api` and `/socket.io` to the backend at port `3000`. The Messenger UI is at `/` (also `/messenger.html`); the retained Study Board reference page is at `/study-board.html`.

Check backend health and database readiness from another terminal:

```bash
curl -i http://127.0.0.1:3000/api/health
curl -i http://127.0.0.1:3000/api/ready
```

`/api/health` should return HTTP 200 with `{"status":"ok"}`. `/api/ready` should return HTTP 200 with `{"status":"ready"}` after MongoDB is connected. Readiness returns HTTP 503 while the database is unavailable.

Register from the browser with a username and password of at least 12 characters, or sign in with an existing account. To test multiple accounts, use separate browser profiles. The bearer token stays in memory in the current tab; refreshing signs the user out. Tokens expire after 15 minutes.

To stop the backend and client, press `Ctrl+C` in their respective terminals. Stop MongoDB while retaining its data volume with:

```bash
docker compose down
```

To intentionally remove the local MongoDB volume and all data stored in it, run `docker compose down -v`. This cannot be undone.

## Run tests and build checks

Run these commands from the repository root unless a different directory is shown.

### Unit and model tests

```bash
npm test
```

This runs Node's built-in test runner over `tests/*.test.js`. It covers input normalization, password storage, profile validation, and model behavior. The API/Socket.IO full-app test is skipped unless both E2E environment variables are set; a skipped integration test is not a live API verification.

### API and Socket.IO integration test

The integration test registers temporary users, writes records, and removes the records it created. It refuses to run against a database whose name does not contain `test`. Use only the dedicated disposable `messenger_test` database. Do not point this test at a personal, shared development, or production database.

First stop a normal backend if it is running. Start MongoDB as described above. In **Terminal 1**, start the backend using the dedicated test database URI (the test database is separate from the default `capstone_notes_primer` database):

```bash
MONGODB_URI='mongodb://127.0.0.1:27018/messenger_test' npm run local
```

In **Terminal 2**, from the repository root, configure the test origin and same database URI, then run the integration test:

```bash
E2E_API_ORIGIN='http://127.0.0.1:3000' \
E2E_MONGODB_URI='mongodb://127.0.0.1:27018/messenger_test' \
npm run test:e2e
```

On Windows PowerShell, use two terminals as well. In the backend terminal:

```powershell
$env:MONGODB_URI = 'mongodb://127.0.0.1:27018/messenger_test'
npm run local
```

In the test terminal, from the repository root:

```powershell
$env:E2E_API_ORIGIN = 'http://127.0.0.1:3000'
$env:E2E_MONGODB_URI = 'mongodb://127.0.0.1:27018/messenger_test'
npm run test:e2e
```

The integration script checks authentication and password hashing; unauthenticated and invalid-token rejection; direct-message persistence, idempotent retries, live delivery, and outsider denial; group creation, invitation, role authorization, history/read access, live group delivery, invalid operations, and removal revoking access and later broadcasts. It also exercises retained Study Board routes and sockets. The script uses random account names and cleans up its created records after a run.

### React production bundle build

From the repository root:

```bash
cd src/client
npm run build
```

Vite writes the browser bundle to `src/client/dist/`. This command verifies that the React client compiles. The Express backend currently does **not** serve this bundle; running the application locally uses the Vite development server (`npm run dev`). There is no separate backend compilation step.

To run the available client lint check from the repository root:

```bash
npm --prefix src/client run lint
```

## Troubleshooting

### `JWT_SECRET must be 64 random hex characters`

The backend cannot start without a secret in `src/.env.local`. Generate one with `openssl rand -hex 32`, replace the example placeholder with the complete 64-character hexadecimal output, save the file, and restart `npm run local`. Check that the value contains no quotes or spaces. Do not use a real credential or commit the local file.

### MongoDB connection refused or backend exits at startup

Check the container and logs:

```bash
docker compose ps
docker compose logs --tail=100 mongodb
```

Start or restart MongoDB with `docker compose up -d mongodb`. Confirm it becomes healthy and that `MONGODB_URI` uses `127.0.0.1:27018`. The app's default database name is `capstone_notes_primer`; integration testing uses `messenger_test`.

### `/api/ready` returns HTTP 503

The Express process is running but Mongoose is not connected. Check the MongoDB container health and the `MONGODB_URI` value in `src/.env.local`, then restart the backend. A successful `/api/health` response alone does not prove the database is ready.

### Port 3000, 5173, or 27018 is already in use

These ports are fixed in the current configuration: Express uses `3000`, Vite uses `5173` with `strictPort`, and Compose publishes MongoDB on `27018`. Stop the process using the port before retrying. Vite exits instead of selecting another port, and the API/client proxy configuration assumes these defaults.

On Debian or Ubuntu, identify listeners with:

```bash
sudo ss -ltnp | grep -E ':(3000|5173|27018)\b'
```

On Windows PowerShell:

```powershell
Get-NetTCPConnection -State Listen -LocalPort 3000,5173,27018
```

### Vite reports `ECONNRESET` or cannot reach `/api`

Confirm the backend is running and prints `Listening on http://127.0.0.1:3000`. Check `curl -i http://127.0.0.1:3000/api/ready`, then retry the client. Vite proxies both API and Socket.IO traffic to port 3000.

### `vite: command not found` or client dependencies are missing

Install the client dependencies from the correct directory:

```bash
cd src/client
npm ci
npm run dev
```

### `npm test` reports one skipped full-app test

This is expected when `E2E_API_ORIGIN` and `E2E_MONGODB_URI` are unset. Run the API/Socket.IO integration procedure above with a disposable database to execute it. Do not remove the skip or point it at a non-test database as a workaround.

## Known limitations

- Accounts use local usernames and passwords. Campus email verification, UD SSO, and two-factor authentication are not implemented.
- Logging out clears the in-memory browser session, but a copied token remains valid until its 15-minute expiry. There is no server-side token revocation or refresh-token flow.
- Contact blocking and blocked-message rejection are not implemented.
- Per-conversation sequence numbers and simultaneous multi-client ordering convergence are not implemented; history ordering uses server timestamps and message IDs.
- Read timestamps are stored and a read event is emitted, but full Sent/Delivered/Read UI and group read counts are not implemented.
- Group owners/admins can invite through the API, but there is no add-member UI; inviting a member after group creation does not send that user a real-time conversation-added notification.
- Automated latency/load measurements, server-restart recovery verification, and a clean Debian 12 / Node 24 acceptance run have not been demonstrated. See [`docs/implementation-report.md`](docs/implementation-report.md) for the requirement traceability and current evidence, and [`docs/verification.md`](docs/verification.md) for the manual review scenario.

## Release and deployment procedure

The release target is a reproducible localhost checkout for course review. There is no cloud deployment, hosted database, production URL, or paid infrastructure step.

For a release candidate:

1. Start from the intended Git checkout and confirm the safe config template, source, tests, package manifests, and lockfiles are included. Keep `src/.env.local` and generated secrets out of version control.
2. Follow the clean setup above: install dependencies with both `npm ci` commands, generate a local secret, and start the MongoDB Compose service.
3. Run `npm test`. Run the API/Socket.IO integration test against the dedicated `messenger_test` database when Docker and the local backend are available.
4. Run `npm run build` from `src/client` and resolve any build errors before handoff.
5. Start backend and client using the commands in this README, verify `/api/health` and `/api/ready`, and review the known limitations and recorded results in `docs/implementation-report.md`.
6. Hand off the source checkout, lockfiles, `src/.env.example`, tests, and documentation. The reviewer creates their own ignored `src/.env.local`, generates their own secret, and follows this README to run the system locally.