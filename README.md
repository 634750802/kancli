# kancli

Kanban-style task manager CLI backed by **db9**.

## Why container

On this server (Amazon Linux 2023), the db9 Linux binary requires a newer glibc than the host provides.
So we run db9 inside an Ubuntu 24.04 Docker container.

## Prereqs

- Docker installed on host
- A db9 account + API key (or pre-auth’d credentials)

## Quick start (container)

### One-liner runner

This repo includes `./kancli.sh` which wraps docker + build + run.

Example:

```bash
./kancli.sh --db <DB9_DB_ID> -- --help
./kancli.sh --db <DB9_DB_ID> -- init
./kancli.sh --db <DB9_DB_ID> -- board list
```

### 1) Build dev image

```bash
cd kancli
sudo docker build -t kancli-dev:latest .
```

### 2) Login to db9 (one-time)

If you have an API key:

```bash
export DB9_API_KEY=...  # do NOT commit
sudo docker run --rm -it -e DB9_API_KEY kancli-dev:latest db9 status
```

### 3) Create a database

```bash
export DB9_API_KEY=...
sudo docker run --rm -it -e DB9_API_KEY kancli-dev:latest db9 db create --name kancli
```

Record the returned database id, e.g. `t-xxxx`.

### 4) Run kancli

```bash
export DB9_API_KEY=...
export DB9_DB_ID=t-xxxx

sudo docker run --rm -it \
  -e DB9_API_KEY -e DB9_DB_ID \
  -v "$PWD:/app" -w /app \
  kancli-dev:latest bash -lc "npm install && npm run build && node dist/index.js init"

sudo docker run --rm -it \
  -e DB9_API_KEY -e DB9_DB_ID \
  -v "$PWD:/app" -w /app \
  kancli-dev:latest bash -lc "node dist/index.js board create 'Work'"
```

## Commands

- `kancli init`
- `kancli board list|create|delete`
- `kancli column add|list`
- `kancli task add|list|move|done`

## Notes

- The CLI shells out to `db9 db sql`.
- It never prints `DB9_API_KEY`.
