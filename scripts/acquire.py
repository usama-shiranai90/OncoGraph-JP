"""Fetch public reference snapshots. No patient or local file content is uploaded."""

import csv, hashlib, io, json, re, time, zipfile, sys, unicodedata
from pathlib import Path
from urllib.parse import urljoin, urlsplit, quote
from datetime import datetime, timezone
import requests, bs4, openpyxl, pdfplumber
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

cache = Path("data/official")
cache.mkdir(parents=True, exist_ok=True)
session = requests.Session()
session.mount(
    "https://",
    HTTPAdapter(
        max_retries=Retry(
            total=3, backoff_factor=1, status_forcelist=[429, 500, 502, 503, 504]
        )
    ),
)
registry = {}
errors = []


def digest(b):
    return hashlib.sha256(b).hexdigest()


def get(url):
    if urlsplit(url).hostname not in {
        "www.gan.med.kyushu-u.ac.jp",
        "www.mhlw.go.jp",
        "www2.medis.or.jp",
        "rxnav.nlm.nih.gov",
    }:
        raise ValueError(url)
    meta = cache / (digest(url.encode()) + ".json")
    if not meta.exists() or "--refresh" in sys.argv:
        time.sleep(0.32)
        r = session.get(url, timeout=45)
        r.raise_for_status()
        key = digest(r.content)
        if not (cache / key).exists():
            (cache / key).write_bytes(r.content)
        meta.write_text(
            json.dumps(dict(hash=key, retrieved=datetime.now(timezone.utc).isoformat()))
        )
    registry[url] = json.loads(meta.read_text())
    b = (cache / registry[url]["hash"]).read_bytes()
    if digest(b) != registry[url]["hash"]:
        raise ValueError("Checksum mismatch")
    return b


def links(url):
    return [
        (a.get_text(strip=True), urljoin(url, a["href"]))
        for a in bs4.BeautifulSoup(get(url), "html.parser").select("a[href]")
    ]


def rows(url, index):
    s = openpyxl.load_workbook(
        io.BytesIO(get(url)), read_only=True, data_only=True
    ).worksheets[index]
    for i, row in enumerate(s.values, 1):
        yield i, [str(x or "").strip() for x in row]


def warn(url, e):
    print(url, e, flush=True)
    errors.append([url, str(e)])


out = {k: [] for k in ["icd", "prices", "hot", "pdf", "atc"]}
m = "https://www.mhlw.go.jp/"
icd = m + "toukei/sippei/xls/kihon2013.xlsx"
for i, r in rows(icd, 1):
    if i == 1 and r[5] != "コード":
        raise ValueError(r)
    if re.fullmatch(r"C\d\d(?:\.\d+)?|D[0-4]\d(?:\.\d+)?", r[5]) and int(r[5][1:3]) <= (
        48 if r[5][0] == "D" else 99
    ):
        out["icd"].append([icd, i, r[5], r[9]])
price = next(
    u
    for t, u in links(m + "stf/seisakunitsuite/bunya/0000078916.html")
    if "薬価基準収載品目リスト" in t and "/topics/" in u
)
for _, u in links(price):
    if not re.search(r"-01_0[123]\.xlsx$", u):
        continue
    for i, r in rows(u, 0):
        if i == 1 and (r[1] != "薬価基準収載医薬品コード" or r[12] != "薬価" or r[10] != "先発医薬品"):
            raise ValueError(r)
        if re.fullmatch("[0-9A-Z]{12}", r[1]):
            # Appended: price, generic, brand, brand with generic, notes, 局, 麻.
            out["prices"].append(
                [u, i, *[r[j] for j in [1, 2, 3, 7, 8, 13, 0, 12, 9, 10, 11, 14, 4, 5]]]
            )
hot = next(
    u
    for _, u in links("https://www2.medis.or.jp/hcode/")
    if re.search(r"/h\d{8}\.zip$", u)
)
z = zipfile.ZipFile(io.BytesIO(get(hot)))
name = next(n for n in z.namelist() if re.search(r"/MEDIS\d{8}\.TXT$", n))
reader = csv.reader(io.StringIO(z.read(name).decode("cp932")))
header = next(reader)
if header[7] != "個別医薬品コード" or header[21] != "販売会社":
    raise ValueError(header)
for i, r in enumerate(reader, 2):
    if r:
        out["hot"].append(
            # Appended: package form, unit count and unit, total and unit, distributor.
            # The free release leaves the JAN column (5) empty, so it is not kept.
            [hot, i, *[r[j] for j in [0, 1, 6, 7, 8, 9, 11, 13, 20, 22, 23, 14, 15, 16, 17, 18, 21]]]
        )
print("Loaded masters", flush=True)
base = "https://www.gan.med.kyushu-u.ac.jp/medical/regimen/"
visited = set()
for cancer, page in links(base):
    if (
        not page.startswith(base)
        or not re.fullmatch("[A-Za-z_-]+", page[len(base) :])
        or page in visited
        or page.endswith("introduction")
    ):
        continue
    visited.add(page)
    try:
        for title, url in dict.fromkeys(links(page)):
            if not url.lower().endswith(".pdf") or "一覧" not in title:
                continue
            with pdfplumber.open(io.BytesIO(get(url))) as doc:
                before = len(out["pdf"])
                for p in doc.pages:
                    text = p.extract_text() or ""
                    parts = re.split(r"(?m)^\s*レジメン名\s*", text)
                    if len(parts) == 1 and text.strip():
                        warn(url, "No recognized header on page " + str(p.page_number))
                    for block in parts[1:]:
                        head = block.split("\n")[0]
                        label = re.split(r"投与間隔|催吐リスク", head)[0].strip()
                        if not label or "投与間隔" not in head:
                            warn(url, "Check header on page " + str(p.page_number))
                            continue
                        out["pdf"].append(
                            [
                                url,
                                p.page_number,
                                cancer,
                                label,
                                title,
                                block.strip(),
                                parts[0][:200],
                            ]
                        )
                    p.close()
                print(cancer, len(out["pdf"]) - before, flush=True)
    except Exception as e:
        warn(page, e)
# Only public international ingredient names are queried, from a fixed vocabulary.
rx = "https://rxnav.nlm.nih.gov/REST/"
for name in (
    Path("scripts/ingredients.txt").read_text(encoding="utf-8-sig").splitlines()
):
    if not name:
        continue
    try:
        ids = json.loads(get(rx + "rxcui.json?name=" + quote(name) + "&search=0"))[
            "idGroup"
        ].get("rxnormId", [])
        for id in ids:
            prop = rx + "rxcui/" + id + "/properties.json"
            info = json.loads(get(prop))["properties"]
            if info["tty"] != "IN" or info["name"].lower() != name.lower():
                continue
            url = rx + "rxcui/" + id + "/property.json?propName=ATC"
            for v in (
                json.loads(get(url)).get("propConceptGroup", {}).get("propConcept", [])
            ):
                if v["propName"] == "ATC" and re.fullmatch(
                    "[A-Z][0-9]{2}[A-Z]{2}[0-9]{2}", v["propValue"]
                ):
                    out["atc"].append([url, 1, name, id, v["propValue"], prop])
    except Exception as e:
        warn(name, e)
if not all(out.values()):
    raise ValueError("Empty source. Check formats before publishing.")
print({k: len(v) for k, v in out.items()}, len(errors), "warnings")
(cache / "snapshot.json").write_text(
    json.dumps(dict(**out, registry=registry, errors=errors)), encoding="utf8"
)
