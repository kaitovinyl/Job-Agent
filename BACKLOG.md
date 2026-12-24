# Backlog

Gesammelte Ideen, die bewusst noch nicht umgesetzt sind. Neue Einträge oben.

## ✅ Programmcode nur mit Anmeldung – 24.12.26
- `public/index.html` (kleine neutrale Startseite) lädt die App über `api/app.js`; alles andere ist nicht mehr abrufbar.
- **Offen (nur Nutzer):** GitHub-Projekt auf privat stellen (war bis 24.12.26 öffentlich), alte Vercel-Stände schützen, neutrale Adresse.

## ✅ Nur mit Anmeldung + Meldung bei fremden Zugriffen – 23.12.26
- Alle Schnittstellen verlangen eine Sitzung (`api/_lib/guard.js`), die App zeigt ohne Anmeldung nur die Anmeldekarte. `api/jobs.js` entfernt (alt, ungenutzt, offen).
- Telegram an den Admin: Aufruf ohne Anmeldung, falscher Anmeldelink, falsches Geheimwort (je Art höchstens alle 6 Std., nur echte Seite),
  Unbekannte im Bot (je Person 1×/Tag), neue registrierte Person. An die Person selbst: jede neue Anmeldung. Keine IP-Adressen, nur Land.
- Verwaltung im Bot: /abmelden (eigene Geräte), Admin: /personen, /entfernen_<Kennung> (mit Bestätigung, löscht die Daten), /alle_abmelden.

## Öffis in anderen Städten (statt BVG)
- **Wunsch 23.12.26:** Falls später außerhalb von Berlin gesucht wird, eine andere Fahrplanauskunft nutzen.
- **Stand:** Oberfläche und gespeicherte Daten sind neutral (🚌, Feld `pt`). An die BVG gebunden sind nur `PT_HOST`, `findPlaces`
  (auch die Adresssuche!) und `ptTime` in `api/_lib/anfahrt.js`. Das Auto (OSRM) gilt schon überall.
- **Nächster Schritt:** freie deutschlandweite Auskunft messen (Kandidat: Transitous, nicht geprüft), sonst je Region umschalten.

## ✅ Anfahrt ab Abfahrtsort – 23.12.26
- Auto + km: OSRM (router.project-osrm.org, frei, nur sparsam/nicht kommerziell, ohne Stau). BVG + Adresssuche: v6.bvg.transport.rest
  (frei, 100 Anfragen/Min., privat betrieben, einzelne Abfragen hängen → 3 Versuche). VBB-Variante antwortete nicht.
- Highlight „kurze Anfahrt“: BVG ≤ 35 Min. oder Auto ≤ 15 Min. (`NEAR_PT_MIN`/`NEAR_CAR_MIN` in `filters.js`), ersetzt „nah“.
- BA-Lage (100 Stellen Berlin): alle mit Koordinaten, 69 mit Straße, 7 nur „Berlin“ (Ortsmitte → kein Highlight).
- Limits: Schnittstelle nur mit Anmeldung; bei 429 eine gemeinsame Pause (15–30 s), danach Rest auslassen. Quellen (OSRM, OSM/ODbL) in der Fußzeile.
- Offen: ältere Funde haben keine Lage gespeichert → keine Anfahrt.

## ⏰ Datenschutz bei Nutzung durch Freunde
- **Erinnerung fällig:** erst, wenn der Nutzer jemanden einladen bzw. testen lassen will. Vorher NICHT erwähnen
  (Wunsch des Nutzers 11.12.26: „wird lange dauern“).
- **Thema:** Es werden Telegram-Kennungen und Suchverhalten (Suchen, Filter, Funde) von Freunden gespeichert.
  Freunde vorher darüber informieren, so wenig Daten wie möglich speichern, Funktion „Konto löschen" anbieten
  (löscht Suchen, Funde, Merkliste, Telegram-Kennung). Keine Rechtsberatung, bei Zweifeln selbst klären.

## ⏰ Vercel-Nutzungsbedingungen: Nutzung durch Freunde
- **Erinnerung fällig:** gleicher Zeitpunkt wie oben (erst vor der ersten Einladung, vorher nicht erwähnen).
- **Thema:** Ob der kostenlose Vercel-Tarif (Hobby) die Nutzung durch Dritte erlaubt, steht in den gelesenen
  Doku-Seiten (Hobby-Plan, Fair-Use) nicht eindeutig. Nutzungsbedingungen / Fair-Use-Regeln von Vercel selbst lesen.
  Geprüfte Mengengrenzen (Hobby): 4 CPU-Stunden, 1 Mio. Funktionsaufrufe pro Monat.

## Weitere Jobquellen (Recherche 14.12.26)
- **Stand:** Recherche in `RECHERCHE-jobquellen.md`. In der BA fehlen z. B. BMW, MAN, MTU, Knorr-Bremse, Stadtwerke München
  (bei 3 Suchwörtern, München 50 km). Kandidaten: Adzuna (Schlüssel), Bosch über SmartRecruiters (frei), Personio-Firmen (frei).
- **Nächster Schritt:** Wunsch-Arbeitgeber festlegen und deren Bewerbersystem prüfen; Erkennung doppelter Stellen vorsehen.

## Knopf „Jetzt prüfen & senden“ (manueller echter Lauf)
- **Stand:** Am 14.12.26 aus der App entfernt. Es gibt nur noch die „Testsuche“ (prüft, speichert nichts, sendet nichts).
  Echte Meldungen kommen nur mit den automatischen Läufen (Mo–Fr ca. 6 und 16 Uhr, Sa 16 Uhr, So keine).
- **Wiederaufnahme, falls gewünscht:** Knopf, der sofort einen echten Lauf startet (speichert Funde, sendet Telegram).
  Die Schnittstelle dafür (`/api/notify` ohne Probelauf) besteht weiterhin; nur der Knopf fehlt.
  Früherer Code: Git-Historie vor Commit `623ba86`.

## Telegram-Nachrichten: Link zur App
- **Wunsch:** Jede Benachrichtigung enthält zusätzlich einen Link zur App (Seite mit den Funden des Laufs),
  neben den Links zu den einzelnen Originalanzeigen.
- **Stand:** Vorgemerkt, gehört zum Benachrichtigungsdienst (siehe `PLAN-benachrichtigung.md`).

## Reise- und Rufbereitschaft (Filter)
- **Stand:** Aus der App entfernt (Schalter, Chips, Etiketten, Filterlogik). Grund: Die Bundesagentur
  für Arbeit (BA) liefert dazu keine Daten, die Schalter konnten bei BA-Stellen nie etwas bewirken.
- **Wiederaufnahme:** Sobald eine neue Job-Plattform angebunden wird, prüfen, ob sie Reisebereitschaft
  und/oder Rufbereitschaft pro Stelle angibt. Falls ja: dem Nutzer melden und den Filter wieder einbauen.
- **Hinweis zur Wiederherstellung:** Der frühere Code steht in der Git-Historie (Commit `3820e5f`,
  davor `c339eee`). Die Testdaten (`JOBS`) enthalten die Felder `travel` und `onCall` weiterhin.

## ✅ Ausschlusswörter – erledigt 11.12.26 (manuelle + automatische Suche)
- Unerwünschte Wörter ausblenden, für manuelle und automatische Suche (Entscheidung zu „beides“ offen).
- Nur ganze Wörter in Titel/Beruf/Firma (BA liefert keinen Anzeigentext); `Wort*` für Wortanfänge.
- Verneinungsschutz: „kein/keine/ohne/nicht“ direkt davor → nicht ausschließen (z. B. „– keine Zeitarbeit“).
- Nichts verschwindet unbemerkt: „N durch Ausschlusswörter ausgeblendet (anzeigen)“. Max. 10 Wörter.
- 13.12.26: „nur diese anzeigen“ zeigt gezielt nur die Ausgeblendeten (Wort markiert); im Anzeigentext werden
  Ausschlusswörter farbig markiert, verneinte grau durchgestrichen, mit Anzahl (blenden dort nicht aus).

## ✅ „ohne Vermittlung“ nutzt das BA-Kennzeichen – erledigt 14.12.26
- Anlass: Fund „Jirschinetz, Mike Arbeitsvermittlung“ trotz Filter (Erkennung nur über Wörter im Firmennamen, „Arbeitsvermittlung“ fehlte).
- Jetzt: BA-Parameter `pav=false` (private Arbeitsvermittlung, live geprüft: Industriemechaniker Berlin 218 → 143) in App und automatischer Suche; Wortliste ergänzt.
- Schon gespeicherte Funde bleiben stehen (bei Bedarf in den Papierkorb).

## ✅ Test „neue Stellen melden“ – erledigt 13.12.26
- 13.12.26 16:19 (automatischer Lauf, Production): echte neue Stelle bei „Test 1“ gemeldet, Link auf
  https://job-agent-two-nu.vercel.app/#funde. Dabei gefunden: „/Std.“ war in Telegram ein antippbarer Bot-Befehl → jetzt „€ pro Std.“.
- 11.12.26: Nutzer hat getestet, es gab aber keine neuen Stellen. Meldung mit echten neuen Stellen also noch ungeprüft.
- Nach ein paar Stunden/am nächsten Tag in der App „Jetzt prüfen & senden“ tippen.
- Erwartet: Nachricht mit neuen Stellen und Links (oder keine Nachricht, wenn nichts neu ist; Bericht in der App zeigt „0 neu“).
- Ausgangsstand „Test 1“ wurde am 11.12.26 07:36 gespeichert (43 passende Stellen).

## ✅ Fundkarten kompakter + Zusatzinfos – erledigt 11.12.26 (Variante B, Scroll-Schutz + Rückgängig)
- BA liefert (live geprüft, 300 Stellen): Lohn bei ~45 % (Spanne/fest, Std./Jahr), Vertrag (Befristung in Monaten),
  Vollzeit/Teilzeit, Eintritt ab, Beruf laut BA (weicht oft vom Titel ab), Erstveröffentlichung.
- ✅ renderCard (manuelle Suche) entschärft BA-Texte jetzt (11.12.26).

## ✅ Anzeigentext + Merken aus der manuellen Suche – erledigt 11.12.26
- BA-Detailabfrage `/pc/v4/jobdetails/{base64(refnr)}` liefert den Anzeigentext (live geprüft, 28/28 Stellen, ca. 1,2 s je Abruf)
  und amtliche Kennzeichen `istArbeitnehmerUeberlassung` (Zeitarbeit) / `istPrivateArbeitsvermittlung`. v3/v2: 403.
- Funde: Text + Kennzeichen holt der Benachrichtigungsdienst gleich mit (höchstens 40 je Lauf, Rest auf Antippen).
- Manuelle Suche: „📄 Anzeigentext“ lädt auf Antippen (`/api/ba-detail`). Ausschlusswörter prüfen den Text bewusst NICHT
  (Verneinungen im Fließtext → Fehltreffer).
- Trefferkarten haben 🤔 ✓ 🗑 (angemeldet): Stelle landet in „Funde“ (Suche: „Manuelle Suche“), Daten holt der Server selbst
  bei der BA. Die automatische Suche meldet gemerkte Stellen nicht erneut und lässt ihren Status unverändert.
- ✅ Nebenbefund behoben: Referenznummern können Punkte enthalten; Verschieben solcher Funde schlug fehl.
