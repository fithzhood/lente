"""Costruisce i dati di Lente: l'elenco dei nomi e i prezzi Cardmarket a pezzi.

Uso:
    python tools/costruisci-dati.py [cartella-uscita] [bulk.jsonl.gz] [price_guide.json]

Senza file scarica tutto: il bulk "all_cards" di Scryfall (circa 400 MB, letto in
streaming) e la guida prezzi pubblica di Cardmarket (circa 27 MB).

Scrive nella cartella d'uscita (di default la radice del repo):

lente-nomi.json
    {"v": data, "en": [nome inglese, ...], "f": [[nome stampato, indice in en, lingue], ...]}
    "en" sono i nomi inglesi completi (per le carte doppie "A // B"); "f" i nomi stampati
    diversi (facce delle carte doppie, nomi in altre lingue).

prezzi/<n>.json, con n = fnv1a(nome inglese in UTF-8) % PEZZI
    {"idProduct": [da, trend, media7, media30, da foil, trend foil, media7 foil, media30 foil]}
    Tutte le stampe di una carta stanno nello stesso pezzo: l'app ne scarica uno solo.

prezzi/info.json
    {"data": data della guida Cardmarket, "pezzi": PEZZI}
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
PEZZI = 512
UA = {"User-Agent": "LenteDati/1.0", "Accept": "application/json"}
GUIDA = "https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_1.json"
CAMPI = ["low", "trend", "avg7", "avg30", "low-foil", "trend-foil", "avg7-foil", "avg30-foil"]


def fnv1a(testo):
    h = 0x811C9DC5
    for b in testo.encode("utf-8"):
        h ^= b
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def apri_bulk(percorso):
    if percorso:
        return gzip.open(percorso, "rt", encoding="utf-8")
    req = urllib.request.Request("https://api.scryfall.com/bulk-data/all-cards", headers=UA)
    with urllib.request.urlopen(req) as r:
        info = json.load(r)
    req = urllib.request.Request(info["jsonl_download_uri"], headers=UA)
    return io.TextIOWrapper(gzip.GzipFile(fileobj=urllib.request.urlopen(req)), encoding="utf-8")


def leggi_guida(percorso):
    if percorso:
        with open(percorso, encoding="utf-8-sig") as fh:
            return json.load(fh)
    req = urllib.request.Request(GUIDA, headers={"User-Agent": "LenteDati/1.0"})
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read().decode("utf-8-sig"))


def scrivi_se_cambiato(percorso, dati):
    testo = json.dumps(dati, ensure_ascii=False, separators=(",", ":"))
    if os.path.exists(percorso):
        with open(percorso, encoding="utf-8") as fh:
            if fh.read() == testo:
                return False
    with open(percorso, "w", encoding="utf-8") as fh:
        fh.write(testo)
    return True


def main():
    uscita = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
    bulk = sys.argv[2] if len(sys.argv) > 2 else None
    guida = sys.argv[3] if len(sys.argv) > 3 else None

    inglesi = set()   # nomi completi
    stampati = {}     # (nome stampato, nome completo) -> lingue
    prodotti = {}     # idProduct Cardmarket -> nome completo
    sorgente = apri_bulk(bulk)
    for riga in sorgente:
        riga = riga.strip().rstrip(",")
        if not riga.startswith("{"):
            continue
        c = json.loads(riga)
        nome = c["name"]
        if c.get("cardmarket_id") and not c.get("digital"):
            prodotti[c["cardmarket_id"]] = nome
        lang = c.get("lang")
        if lang not in LINGUE or c.get("digital") or c.get("layout") in LAYOUT_ESCLUSI:
            continue
        if c.get("set_type") in ("memorabilia", "token", "minigame"):
            continue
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

    # --- Elenco dei nomi ---
    en = sorted(inglesi)
    pos = {n: i for i, n in enumerate(en)}
    f = sorted([n, pos[nome], ",".join(sorted(l))] for (n, nome), l in stampati.items())
    percorso = os.path.join(uscita, "lente-nomi.json")
    vecchio = None
    if os.path.exists(percorso):
        with open(percorso, encoding="utf-8") as fh:
            vecchio = json.load(fh)
    if vecchio and vecchio.get("en") == en and vecchio.get("f") == f:
        print("nomi invariati", len(en), len(f))
    else:
        scrivi_se_cambiato(percorso, {"v": datetime.date.today().isoformat(), "en": en, "f": f})
        print("nomi scritti", len(en), len(f))

    # --- Prezzi ---
    g = leggi_guida(guida)
    pezzi = [dict() for _ in range(PEZZI)]
    usati = 0
    for p in g["priceGuides"]:
        nome = prodotti.get(p.get("idProduct"))
        if not nome:
            continue
        valori = [p.get(k) for k in CAMPI]
        if not any(valori):
            continue
        pezzi[fnv1a(nome) % PEZZI][str(p["idProduct"])] = valori
        usati += 1
    cartella = os.path.join(uscita, "prezzi")
    os.makedirs(cartella, exist_ok=True)
    cambiati = sum(scrivi_se_cambiato(os.path.join(cartella, f"{i}.json"), pz) for i, pz in enumerate(pezzi))
    scrivi_se_cambiato(os.path.join(cartella, "info.json"),
                       {"data": g.get("createdAt", "")[:10], "pezzi": PEZZI})
    print("prezzi", usati, "prodotti,", cambiati, "pezzi cambiati, guida del", g.get("createdAt"))

    # --- Simboli dei set ---
    # L'icona di un set di solito si chiama come il set (m11.svg); le eccezioni
    # (promo, The List, ...) usano l'icona di un altro set. Si salvano solo quelle.
    req = urllib.request.Request("https://api.scryfall.com/sets", headers=UA)
    with urllib.request.urlopen(req) as r:
        sets = json.load(r)["data"]
    eccezioni = {}
    for s in sets:
        icona = s.get("icon_svg_uri", "").rsplit("/", 1)[-1].split("?")[0].removesuffix(".svg")
        if icona and icona != s["code"]:
            eccezioni[s["code"]] = icona
    scrivi_se_cambiato(os.path.join(uscita, "simboli.json"), eccezioni)
    print("simboli", len(sets), "set,", len(eccezioni), "con icona di un altro set")

    # --- Sigle stampate in basso a sinistra ---
    # Dal luglio 2014 (Magic 2015) ogni carta porta sigla del set, numero e lingua.
    # Il valore e' il totale stampato dopo la barra ("097/269"), 0 se non si sa.
    sigle = {s["code"]: s.get("printed_size") or 0 for s in sets
             if not s.get("digital") and s.get("released_at", "") >= "2014-07-01"
             and 3 <= len(s["code"]) <= 5
             and s.get("set_type") not in ("token", "memorabilia", "minigame")}
    scrivi_se_cambiato(os.path.join(uscita, "sigle.json"), sigle)
    print("sigle", len(sigle))


if __name__ == "__main__":
    main()
