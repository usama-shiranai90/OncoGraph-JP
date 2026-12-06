# OncoGraph KU

OncoGraph KU is a local research tool for exploring relationships between Japanese oncology regimen publications, diagnoses, drug ingredients, and product identifiers. Graph links show their supporting evidence. Use it for research only and keep patient records out of the app.

## Screenshots

These views show breast cancer (乳がん) in the English interface. The header switches between the doctor, pharmacist and researcher views, and the language button switches between Japanese and English.

**Doctor view.** The breast cancer category connects to its ICD-10 code, the disease names grouped under it, Kyushu University Hospital regimen listings and workbook regimens.

![Breast cancer category in the doctor view](docs/screenshots/breast-cancer-map.png)

**Regimen detail.** PER+HER+DOC (pertuzumab, trastuzumab and docetaxel) lists its constituent drugs, interval, drug count and reference ICD-10 code. The Evidence tab shows the source record and links to the original document.

![PER+HER+DOC regimen detail](docs/screenshots/regimen-detail.png)

**Pharmacist view.** Trastuzumab traces to its ATC code and to the Herceptin listings with their claims, HOT and YJ codes.

![Trastuzumab products and codes in the pharmacist view](docs/screenshots/pharmacist-codes.png)

## Reading regimens

- **Schedule rings.** A Kyushu University Hospital record's dosing lines are drawn as a ring: one turn is one cycle and each drug has a track, with dots for injection days, diamonds for subcutaneous doses, bars for oral days, arcs for continuous infusions and an outer band for emetic risk. Days stated only in the remarks, such as prednisolone on days 2–5 or an antiemetic, are dashed. A G-CSF named in the remarks shows as "+G-CSF" in the centre of the ring and as a dot on the map. A workbook regimen borrows the ring of the Kyushu record linked to it by an inferred same-page-and-name match, faded and with a dashed band. Point at a regimen on the map to see its ring enlarged; the Rings button turns them off.
- **Drug-combination lattice.** The Lattice button groups a cancer's Kyushu records by the drugs their dosing lists, ordered by number of drugs, with arrows from a combination to those that add drugs to it. It can be zoomed, fitted to the window and filtered by drug, and it is part of the address (`?view=lattice`).
- **Comparison.** Pin a regimen and open another: the drawer compares their drugs, cycles, emetic risk and schedules, including drugs named only in remarks.
- **English names.** Kyushu PDFs print Japanese drug names only. In English, names come from the workbook, from RxNorm or, failing both, from OncoGraph's own list. Names from that list are underlined with dots and should be checked before use.

## Moving around

Each recentre, traced path and product route is a browser history entry. Back, Forward, the trail under the search box and a reload all restore the view as it was left: what was loaded, selected and open, the drawer tab and scroll position, and the map's pan and zoom. On the sources, validation and overview pages, the Map link returns to the last map view. Drag the drawer's left edge to resize it (double-click to reset), or use the widen button; the width is remembered.

## Known limits

- Remarks are read with a fixed list of drug names and phrasings. Anything else is shown under "Remarks as printed" and not drawn.
- No current record has repaired or partly unreadable dosing (the "!" card warning) or more than nine records in one lattice card ("+n"). Both are covered by unit tests with sample data only.
- Breast cancer's lattice is about 2,500 px tall at full size; zoom out or fit it to see it whole.
- The view history lives in the tab's session storage, so a new tab starts fresh.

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
