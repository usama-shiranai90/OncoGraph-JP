# OncoGraph KU

OncoGraph KU is a local research tool for exploring relationships between Japanese oncology regimen publications, diagnoses, drug ingredients, and product identifiers. Graph links show their supporting evidence. Use it for research only and keep patient records out of the app.

## Run and verify

From the project directory, use Node.js 24 and Docker Compose.

```sh
npm install -g pnpm@11.25.0
pnpm install --frozen-lockfile
docker compose up -d --wait db
pnpm migrate
pnpm check
pnpm lint
pnpm test
pnpm build
pnpm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). In a second terminal, confirm the API responds.

```sh
curl --fail --silent --show-error http://127.0.0.1:3000/api/overview
```

Use `pnpm dev` for development.

## Load reference data

To populate the graph, install Python 3.11+ and run the following from the project directory.

```sh
python -m pip install -r scripts/requirements.txt
pnpm sources:fetch
pnpm sources:publish --standalone
```

The repository contains the application and schema. Keep downloaded data, authorized workbooks, and exports local. See [data sources and workbook tests](DATA_SOURCES.md) and [third-party notices](THIRD_PARTY_NOTICES.md).
