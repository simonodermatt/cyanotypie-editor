# Cyanotypie-Editor

Eigenständige Web-App (PWA) zum Umwandeln von Fotografien und TIFF-Scans in druckfertige **Cyanotypie-Negativfolien** für die Kontaktbelichtung — **100 % lokal im Browser**, ohne Server-Upload, ohne Cookies und ohne Tracking.

**Live-Webseite:** https://simonodermatt.github.io/cyanotypie-editor/  
**Mobile-Installation (App / PWA):** https://simonodermatt.github.io/cyanotypie-editor/?install=1

Dieses Repository ist die **Single Source of Truth** für den interaktiven Cyanotypie-Folien-Editor. Sowohl die öffentliche Webseite auf GitHub Pages als auch [`kunstArchiv`](https://github.com/simonodermatt/kunstArchiv) greifen auf genau dieselbe Quelle zu (via `?embed=1` und browserinternem `postMessage`-Austausch).

## Funktionen

- **100 % lokal & privat:** Unterstützt JPG, PNG, WebP, BMP sowie **TIFF (8-Bit & 16-Bit/48-Bit)** dank selbstgehostetem `UTIF.js`. Keine Daten verlassen das Gerät, EXIF-/GPS-Daten werden beim Export entfernt.
- **`kunstArchiv`-Standard als Default:** Graustufen → Invertieren (Negativ) → Kontrast `1.40` (um den Mittelwert, analog `PIL.ImageEnhance.Contrast`) → horizontal spiegeln.
- **Presets & Regler:** `kunstArchiv Standard`, `Hoher Kontrast`, `Weiche Halbtöne`, `Original Neutral`, Helligkeit, Kontrast, Gamma, Schwarz-/Weisspunkt, Auto-Tonwert (2–98 %), UV-S-Kurve, Schärfen, Drehen & Spiegeln.
- **Live-Ansichten:** Druckfolie (Negativ), **Cyanotypie-Blau-Vorschau** (Preussischblau, Tiefblau, Kaltblau, Teetönung), Original und interaktiver **Vorher-/Nachher-Vergleichsregler**.
- **Folienformate (`DIN A5 / A4 / A3`) & Kacheln:** Feste DIN-Foliengrössen (Hoch / Quer / Auto) oder **Aufteilung übergrosser Motive auf mehrere Folien (`2×1`, `1×2`, `2×2`, `3×2`, `2×3`, `3×3` oder frei bis `6×6`)** mit wählbarer **Überlappung (`+mm`) oder Fuge/Abstand (`−mm`, Ausschnitt wird ausgespart)**, Klebelinien, Passkreuzen, Kachel-IDs (`A1`, `A2`, `B1`, `B2` …) und druckbarem **Klebeplan (`00_KLEBEPLAN_*.png`)**.
- **Druckbogen-Werkzeuge:** DPI-Wahl (`150 / 300 / 600 DPI`), weisser Folienrand (mm), Schnitt- & Passkreuze, **11-Stufen-Belichtungskeil** und Rand-Notiz / Werk-ID.
- **Export:** Verlustfreies **PNG** (mit eingebettetem `pHYs`-DPI-Chunk), **8-Bit Graustufen-TIFF** (mit DPI-Tags), **JPEG** (95 %) oder im Kachelmodus **alle Folien + Klebeplan gesammelt als ZIP**.
- **Installierbare Mobile-App (PWA):** Direkter **„App installieren“**-Button im Header & Footer sowie teilbarer Link (`?install=1`) mit Anleitung für iOS Safari und Android Chrome/Edge.
- **Rechtliches:** Enthält [Impressum & Disclaimer](./impressum.html) sowie eine [Datenschutzerklärung nach Schweizer revDSG](./datenschutz.html).

## Integration in `kunstArchiv` (Single Source of Truth)

```html
<iframe src="https://simonodermatt.github.io/cyanotypie-editor/?embed=1&work=CYA_20491"></iframe>
```

Protokoll (`window.postMessage`):
1. Editor sendet `{ type: "cyanotype:ready" }` an `window.parent` / `window.opener`.
2. `kunstArchiv` sendet `{ type: "cyanotype:load", buffer, filename, mimeType, artworkCode, relDir }` (kein CORS auf dem lokalen LAN-Server nötig).
3. Beim Klick auf **„In kunstArchiv speichern (05_Folien/)“** sendet der Editor `{ type: "cyanotype:save", filename, mimeType, buffer, artworkCode, relDir, params }` zurück.
4. `kunstArchiv` lädt das PNG per `POST ./api/artwork/upload?dir=<relDir>&role=foil_direct&filename=<filename>` in `05_Folien/` und quittiert mit `{ type: "cyanotype:saved", ok: true, savedPath }`.

## Lokal testen

Da es sich um reines HTML/CSS/JavaScript ohne Build-Schritt handelt, genügt ein lokaler HTTP-Server:

```bash
python3 -m http.server 8090
```

Dann `http://localhost:8090` öffnen.

## Lizenz & Kontakt

Simon Odermatt · Reussinsel 38 · 6003 Luzern · Schweiz  
E-Mail: simon@amzeichnen.ch · Telefon: 079 508 61 24
