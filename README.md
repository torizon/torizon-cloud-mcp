# torizon-cloud-mcp

Hosted MCP server for the [Torizon Cloud API v2](https://app.torizon.io/api/docs-2.0/): devices, fleets, packages,
updates, lockboxes, metrics and remote access.

The server has no Torizon account of its own. Each user sends the credentials of their own API client with every
request, and only reaches their own account.

> [!WARNING]
> This is an experimental project, and not an official Torizon product.

## Connect

1. In Torizon Cloud, open **Settings > Repository > Create API Client** and select the **API V2** client type. Copy the
   client secret: it is shown only once.
   ([Toradex documentation](https://developer.toradex.com/torizon/torizon-platform/torizon-api/))
2. Add the server to your MCP client, for example Claude Code:

   ```sh
   claude mcp add --transport http torizon-cloud https://torizon.app.br:8093/mcp \
       --header "X-Torizon-Client-Id: <client ID>" \
       --header "X-Torizon-Client-Secret: <client secret>"
   ```

**All tools are always available**, including those that delete devices, install updates in the field and open SSH
sessions. Those that delete things or launch updates are marked as destructive, so that your MCP client can ask before it
runs them; those that open remote access are not. To cut the access, delete the API client in Torizon Cloud.

Not available: creating a device manually and uploading a package, as both need files on your machine.

## Host

Point `torizon.app.br` to the server, and open TCP ports 443 (Let's Encrypt) and 8093 (MCP). Then, on the server:

```sh
echo "LEGO_EMAIL=<your email>" > .env   # contact of the Let's Encrypt account
docker compose up -d --build
```

The `lego` service gets the TLS certificate and renews it. Until the first one is there, the MCP server restarts in a
loop. If that takes more than a minute, see `docker compose logs lego`; `docker compose restart lego` tries again.

| Variable | Default | |
| --- | --- | --- |
| `PORT` | `8093` | |
| `CERT_PATH`, `KEY_PATH` | files of `torizon.app.br` in `/certs` | TLS certificate, read again every 12 hours |
| `RATE_LIMIT_PER_MIN` | `120` | Requests per minute per client IP; `0` = no limit |
| `INSECURE_HTTP` | `false` | `true` serves plain HTTP: only for local use, or behind a reverse proxy that does TLS |
| `TORIZON_API_URL`, `TORIZON_TOKEN_URL` | production | Other API or login server |

`GET /health` answers `ok`.

The secrets of the users pass through this server. It uses them to get an access token, keeps that token in memory for
up to an hour, and never logs or stores either. A reverse proxy in front of it must not log the `X-Torizon-*` headers.

## Development

```sh
npm install
npm run dev          # http://localhost:8093/mcp
npm test             # type check, and tests against a mock API
npm run update-spec  # download the current OpenAPI spec
```

Parameters and descriptions come from the vendored spec in `openapi/`. `src/operations.ts` gives each operation its tool
name and access level, and a shorter description where the spec's is over 400 bytes (kochlos cuts the rest). After `update-spec`, `npm test` fails until every new operation is listed there.

## License

[MIT](LICENSE). The OpenAPI spec in `openapi/` comes from Toradex and is not covered by it.
