"""Costruisce lente-nomi.json dal bulk "all_cards" di Scryfall.

Uso:
    python tools/costruisci-indice.py [file.jsonl.gz]

Senza argomento scarica da Scryfall il bulk del giorno (circa 400 MB, in streaming:
non serve spazio su disco). Scrive lente-nomi.json nella cartella del repo solo se
l'elenco dei nomi e' cambiato, e stampa "cambiato" o "invariato".

Formato:
    {"v": "2026-11-28", "en": [nome inglese, ...],
     "f": [[nome stampato, indice in en, lingue], ...]}
"en" sono i nomi inglesi completi (per le carte doppie "A // B"); "f" sono i nomi
stampati diversi dal nome completo (facce delle carte doppie, nomi in altre lingue),
con le lingue in cui compaiono separate da virgola.
"""
import datetime
import gzip
import io
import json
import os
import sys
import urllib.request

LINGUE = {"en", "it", "fr", "de", "es", "pt", "ja", "ko", "zhs", "zht"}
LAYOUT_ESCLUSI = {"art_series", "token", "double_faced_token", "emblem", "vanguard",
                  "planar", "scheme"}
UA = {"User-Agent": "LenteIndice/1.0", "Accept": "application/json"}
QUI = os.path.dirname(os.path.abspath(__file__))
USCITA = os.path.join(QUI, "..", "lente-nomi.json")


def apri_bulk(percorso):
    if percorso:
        return gzip.open(percorso, "rt", encoding="utf-8")
    req = urllib.request.Request("https://api.scryfall.com/bulk-data/all-cards", headers=UA)
    with urllib.request.urlopen(req) as r:
        info = json.load(r)
    req = urllib.request.Request(info["jsonl_download_uri"], headers=UA)
    risposta = urllib.request.urlopen(req)
    return io.TextIOWrapper(gzip.GzipFile(fileobj=risposta), encoding="utf-8")


def main():
    sorgente = apri_bulk(sys.argv[1] if len(sys.argv) > 1 else None)
    inglesi = set()       # nomi completi
    stampati = {}         # (nome stampato, nome completo) -> set di lingue
    for riga in sorgente:
        riga = riga.strip().rstrip(",")
        if not riga.startswith("{"):
            continue
        c = json.loads(riga)
        lang = c.get("lang")
        if lang not in LINGUE or c.get("digital") or c.get("layout") in LAYOUT_ESCLUSI:
            continue
        if c.get("set_type") in ("memorabilia", "token", "minigame"):
            continue
        nome = c["name"]
        inglesi.add(nome)
        facce = c.get("card_faces") or []
        nomi = set()
        if lang == "en":
            if len(facce) > 1:
                nomi.update(f["name"] for f in facce if f.get("name"))
            if c.get("printed_name"):
                nomi.add(c["printed_name"])
        else:
            if facce and any(f.get("printed_name") for f in facce):
                nomi.update(f["printed_name"] for f in facce if f.get("printed_name"))
            elif c.get("printed_name"):
                nomi.add(c["printed_name"].split(" // ")[0])
        for n in nomi:
            n = n.strip()
            if n and n != nome:
                stampati.setdefault((n, nome), set()).add(lang)
    sorgente.close()

    en = sorted(inglesi)
    pos = {n: i for i, n in enumerate(en)}
    f = sorted([n, pos[nome], ",".join(sorted(l))] for (n, nome), l in stampati.items())
    nuovo = {"en": en, "f": f}

    if os.path.exists(USCITA):
        with open(USCITA, encoding="utf-8") as fh:
            vecchio = json.load(fh)
        if vecchio.get("en") == en and vecchio.get("f") == f:
            print("invariato", len(en), len(f))
            return
    nuovo = {"v": datetime.date.today().isoformat(), **nuovo}
    with open(USCITA, "w", encoding="utf-8") as fh:
        json.dump(nuovo, fh, ensure_ascii=False, separators=(",", ":"))
    print("cambiato", len(en), len(f), os.path.getsize(USCITA) // 1024, "KB")


if __name__ == "__main__":
    main()
