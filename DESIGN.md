# DESIGN.md — Lente

## Soggetto e persone
Un giocatore di Magic con una pila di carte davanti, al tavolo o a un torneo.
Vuole sapere in pochi secondi che cosa fa una carta e quanto vale, senza digitare.
Deve sentire che l'app ha letto la carta giusta: il nome letto si vede sempre.

## Colori
- Tavolo #121316 — fondo (lo stesso dello splash dell'APK)
- Carta #E4E6EA — testo principale
- Grafite #8A8F98 — testo secondario (set, anno, lingua)
- Mirino #5B8CFF — la fascia dove va il nome, azione primaria, selezione
- Trend #7FC8A9 — prezzi normali in euro
- Foil #D8C27A — prezzi foil: il colore dice "foil" senza scriverlo due volte
- Avviso #E07A6B — errori di rete e permesso negato

## Tipografia
Font di sistema (Roboto su Android): l'app è uno strumento, non una vetrina.
Nomi delle carte in grassetto 600; prezzi in cifre tabellari, allineati a destra.
Il testo oracle usa i simboli di mana veri di Scryfall al posto di {R}, {2}, {T}.

## Un dettaglio caratterizzante
Il mirino ha la forma della barra del nome di una carta: una fascia larga e bassa
con gli angoli smussati. Si capisce da solo che il nome va messo lì.

## Glossario
- "codice" (sigla, numero e lingua in basso a sinistra; mai "collector number")
- "carta" (l'oggetto), "stampa" (una carta in un'edizione precisa), "edizione"
  (il set), "testo oracle" (il testo ufficiale inglese), "foil".
- Prezzo: "trend Cardmarket", sempre in euro, due decimali, "—" se manca.

## Tono per momento
Errore: "Scryfall non risponde. Controlla la connessione e riprova."
Permesso negato: dice dove riattivare la fotocamera.
Vuoto: "Metti nella fascia il nome della carta", o "il codice in basso a sinistra".
Nessun "!" e nessuna emoji.

## Stati
Scansione: in attesa, nome letto ma non riconosciuto (si mostra il testo letto),
carta trovata. Elenco nomi: caricamento, pronto, non disponibile offline.
Carta: caricamento stampe, errore di rete, stampa scelta.

## Default
Alfabeto dell'OCR e Nome/Codice: gli ultimi scelti (all'inizio Latino e Nome). La lingua del testo
mostrato: oracle inglese; un tocco per vedere quello stampato nella lingua letta.
