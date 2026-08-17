# Grab to Scroll

Eine kleine Chrome-/Chromium-Extension (Manifest V3), die freie Bereiche einer
Webseite wie mit dem Hand-Werkzeug eines PDF-Viewers verschiebbar macht.

## Verwendung

- Den Mauszeiger auf eine freie Fläche bewegen (`grab`).
- Linke Maustaste gedrückt halten und ziehen (`grabbing`).
- Nach dem Loslassen läuft die Bewegung mit sanft abklingendem Momentum weiter.
- Am Rand des Browserfensters scrollt ein gehaltener Drag automatisch weiter.
- In verschachtelten Scrollbereichen bleibt jede Achse am innersten passenden
  Bereich. Ist dessen Rand erreicht, bewegt sich nicht plötzlich der äußere
  Bereich weiter.

Links, Formularelemente, Schaltflächen, Bilder, Medien, eingebettete Inhalte und
übliche benutzerdefinierte Controls werden ausgelassen. Ein Ziehen, das direkt
auf Text beginnt, bleibt dadurch eine normale Textauswahl. Ein einfacher Klick
ohne Ziehbewegung wird nicht unterdrückt.

## Einstellungen

Auf `vivaldi://extensions` beziehungsweise `chrome://extensions` bei der
Erweiterung **Details → Erweiterungsoptionen** öffnen. Der Scroll-Multiplikator
bestimmt, wie weit eine Mausbewegung scrollt. `2` entspricht beispielsweise der
doppelten Strecke. Der Wert wird sofort für bereits geöffnete Seiten übernommen.

## Installation

1. `chrome://extensions` in Chrome oder Chromium öffnen.
2. Oben rechts den **Developer mode / Entwicklermodus** aktivieren.
3. **Load unpacked / Entpackte Erweiterung laden** wählen.
4. Diesen Repository-Ordner auswählen.
5. Bereits geöffnete Webseiten einmal neu laden.

Die Extension benötigt nur die `storage`-Berechtigung für diese Einstellung,
keine externen Bibliotheken und keinen Build-Schritt. Für ihre Funktion läuft
sie als Content Script auf den geladenen Webseiten. Browser-interne Seiten wie
`chrome://extensions` erlauben aus Sicherheitsgründen keine Content Scripts;
dort ist die Funktion daher nicht aktiv.
