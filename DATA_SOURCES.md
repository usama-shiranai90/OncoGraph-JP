# Reference coverage

Run the source CLI locally. It reads public files from the following publishers. No patient information is needed. Permission to redistribute downloaded material, derived tables or exports is unconfirmed. Review provider terms before deployment. The MIT grant applies only to original code and schema.

| Source | Imported scope and interpretation |
| --- | --- |
| [MHLW ICD](https://www.mhlw.go.jp/toukei/sippei/) | Japanese 2013 basic classification workbook. C00–D48 three-digit and decimal codes. Repeated chapter headings collapse to the code definition. Local anatomical suggestions are inferred and queued. Workbook ICD references retain their own evidence. |
| [Kyushu University Hospital](https://www.gan.med.kyushu-u.ac.jp/medical/regimen/) | Linked list PDFs with recognized regimen and interval headers. Each extracted block keeps document, page and text. Layout, continuation pages, doses and schedule interpretation need original-page review. Exact document URL, page and normalized name suggest a workbook match. The two record sets overlap. Never sum them as unique regimens. |
| [MHLW price listings](https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/0000078916.html) | First current listing page, oral, injection and external workbooks. Includes 421–429 prefixes and selected related substances. NHI is a listing identifier. Strength and manufacturer are retained where supplied. |
| [MEDIS](https://www2.medis.or.jp/hcode/) | HOT13 master joined on exact NHI. Excludes update flag 4. HOT9 groups the first nine digits. HOT7, individual drug code (YJ), both claims fields and package identifiers are retained. Snapshot inclusion does not prove availability. Some groups have multiple identifiers. Inspect the package row before treating codes as co-occurring. |
| [NLM RxNorm](https://www.lhncbc.nlm.nih.gov/RxNav/APIs/api-RxNorm.getRxProperty.html) | Exact active ingredient names from scripts/ingredients.txt, RxCUI and returned ATC properties. Partial coverage. No complete WHO index, DDD or approval mapping. English name, salt and local Japanese translation matches remain inferred. |

The initial online run used the December 4, 2026 MHLW listing and October 31, 2026 MEDIS release. Two obsolete-looking Kyushu links returned 404 (bone_tumor and msi_high). The working bone and soft tissue page was also processed. Review warnings appear in Validation. Counts describe parsed records only. Unrecognized documents, nonstandard headings, brand-only lines and split rows can be missed.

Raw caches contain entire originals. Inspect inputs for private content before import. The optional regimen workbook requires the Validation edition with both review sheets.

## Reading the graph

Solid lines represent a recorded source relationship. The source can itself be a local workbook. Dashed lines include inference and unresolved mappings. A source listing never proves prescribing, approval, appropriateness or a patient's treatment. Ingredient name matching can cross salts, dosage forms and formulation variants. The graph preserves distinct records. Never substitute products based on these paths.

Use the ingredient picker for product and code research. It restricts traversal to component or candidate ingredient links, classification or price listings, and linked product identifiers. General shortest paths may go through shared diagnoses or categories and can run against arrow direction. Each step retains the original assertion direction and source.

## Refresh and audit

The acquisition command follows linked documents on configured official hosts, retries transient errors, spaces requests, and stores content by SHA-256 in data/official. URL metadata records retrieval times. Use --refresh to check the network again. Keep snapshot.json with its cache for reproducibility. The acquisition script uses Python, openpyxl, Beautiful Soup and pdfplumber. It sends the fixed public vocabulary to RxNav. No local workbook is uploaded.

Publishing creates an immutable data snapshot in a transaction. Reviews remain associated with their original batch. Restore that batch to view its decisions. Sources shows historical imports including development snapshots. The active snapshot alone supplies search and graph results. For a local workbook update import the pair first, then republish the official snapshot. Repeated publication returns the existing ID. Activate it explicitly if inactive.

## Route and formulation checks

For a structured workbook component, the ingredient picker restricts oral routes to MHLW oral listings and IV or SC routes to injectable listings. This broad distinction cannot establish IV versus SC compatibility. Direct ingredient searches, PDF extractions and general graph paths do not apply this filter. The picker also checks that the MEDIS identifier row carries the selected NHI listing.

Local name rules handle selected salts, recombinant markers and two combination or abbreviation labels. Special formulation candidates retain links to PMDA material for [Abraxane](https://www.pmda.go.jp/PmdaSearch/rdDetail/iyaku/4240409D1023_1?user=1), [Onivyde](https://www.pmda.go.jp/drugs/2020/P20200407001/530457000_30200AMX00427_D100_1.pdf) and [Doxil](https://www.pmda.go.jp/PmdaSearch/rdDetail/iyaku/4235402A1025_3?user=1). These rules are limited. Doxil is excluded from the conventional workbook name match. Check individual labels independently.

Run node --import tsx scripts/audit-routes.ts against the combined snapshot to count guided paths and detect oral versus injectable mismatches. A path count includes multiple identifiers for the same product.

## Workbook regression tests

With the authorized workbook pair and official sources loaded into a local database, run `pnpm exec playwright install chromium` and `pnpm e2e` while the app is running. Set `ONCOGRAPH_E2E_REGIMEN` to the baseline regimen code and `ONCOGRAPH_E2E_COMPARISON` to its comparison regimen code for the trace and comparison tests. The tests expect the reference workbook release and its source matches.
