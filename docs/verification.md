# Messenger Verification Guide

These steps are for local verification only. Expected results are not claims that a browser demonstration has already been observed; record actual outcomes when running the steps.

## Clean local setup

Use Debian/Ubuntu with Node.js 24 LTS, npm, Docker Compose v2, Git, and OpenSSL. From the repository root of a clean checkout:

```bash
npm ci
(cd src/client && npm ci)
cp .env.example src/.env.local
openssl rand -hex 32
```

Replace the `JWT_SECRET` placeholder in `src/.env.local` with the OpenSSL output. Keep it local. Start MongoDB:

```bash
docker compose up -d mongodb
docker compose ps
```

Expected: the `mongodb` service is running and healthy; Docker publishes it at `127.0.0.1:27018`.

## Start the app

In terminal one, from the repository root:

```bash
npm run local
```

Expected: MongoDB connects and the server prints `Listening on http://127.0.0.1:3000`.

In terminal two:

```bash
cd src/client
npm run dev
```

Expected: Vite serves Messenger at `http://127.0.0.1:5173/`

## Manual multi-account acceptance scenario

With the app running, use separate browser profiles for three accounts named `alice`, `bob`, and `carol`. Register each with a unique password of at least 12 characters.

1. **Direct messaging and history (FR-05/06/07):** Alice starts a direct conversation with `bob` and sends a message. Expected: it appears in Alice's conversation and in Bob's open conversation without a manual refresh.
2. **Offline recovery (FR-07):** Bob signs out. Alice sends another message. Bob signs back in and opens Alice's conversation. Expected: the new message appears from saved history. This checks browser logout/re-login recovery; a server-process restart test is not currently included.
3. **Group creation and broadcast (FR-08/09/10):** Alice creates a group and enters `bob, carol` as member usernames. Expected: the group appears for Alice and online invitees; members can send and retrieve group messages. Initial invitees receive a group-created notification. The separate add-member API does not yet notify a newly added member in real time.
4. **Profile-specific theme:** Alice chooses dark mode in Settings and signs in again after a refresh. Expected: her dark preference returns. Bob's profile remains light until Bob changes it.
5. **Unauthorized member access (FR-03/11):** create a fourth account and attempt to read a conversation where that user is not a member. Expected: the API denies history access. The automated full-app test also checks unauthorized Socket.IO join/send attempts.

For a terminal login token, use `bash src/messenger/scripts/login.sh`. To inspect the protected API manually, keep the token private and use a request like:

```bash
curl -i \
  -H "Authorization: Bearer $OUTSIDER_TOKEN" \
  "http://127.0.0.1:3000/api/messenger/conversations/$CONVERSATION_ID/messages"
```

Expected for a nonmember: HTTP 404 `conversation_not_found`.



## Local release boundary

The assignment release target is a reproducible localhost checkout; there is no cloud hosting or production deployment step. Stop Express/Vite with `Ctrl+C`. `docker compose down` stops MongoDB but retains its named data volume. `docker compose down -v` deletes all local MongoDB data and should only be used when intentionally resetting the database.
