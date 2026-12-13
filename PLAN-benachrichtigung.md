# Plan: Automatische Benachrichtigung (Telegram)

Stand: in Umsetzung. Schritt 1 fertig (`filters.js`), Schritt 2 Server-Teil fertig, Schritt 3 fertig (App: Anmeldung, automatische Suchen). Upstash ist in der Vorschau verbunden (live geprüft), Tarif Free (vom Nutzer bestätigt). Offen: Test-Bot einrichten, Ende-zu-Ende-Test mit echtem Login. Dient dazu, dass die Absprachen eine neue Sitzung überleben.

## Ziel
2× täglich neue BA-Stellen abrufen, mit den eigenen Filtern filtern und per Telegram melden.
Suchen und Filter sollen in der App ohne Hilfe änderbar sein. Die manuelle Suche bleibt unverändert.

## Technik (geprüft in den Original-Docs, Dezember 2026)
- Vercel Cron, kostenloser Tarif: höchstens 1× pro Tag je Job (2× täglich = zwei getrennte Jobs), Startzeit
  ungenau (Fenster bis 59 Minuten), Zeitangaben in UTC, läuft nur auf der Produktions-URL (also erst nach `main`).
  Absicherung über `CRON_SECRET`. Funktionslaufzeit bis 300 s.
- Speicher: Redis über den Vercel-Marketplace (Upstash), ohne Zusatzbibliothek per `fetch`. Kostenloser Tarif
  bei der Einrichtung wählen. Rückfall: Vercel Blob (kostenlos bis 1 GB / 2000 Schreib- / 10.000 Lese-Operationen).
  Limits des Redis-Gratistarifs sind NICHT geprüft.
- Die BA sortiert nicht nach Datum: pro Lauf alle Seiten abrufen (max. 10.000 Treffer, 100 pro Seite) und mit der
  Merkliste vergleichen (`referenznummer`).

## Entscheidungen des Nutzers
1. Eine Stelle, die zu mehreren Suchen passt, wird nur einmal gemeldet, mit allen Suchnamen.
2. Erster Lauf einer neuen Suche: nur Ausgangsstand speichern + kurze Bestätigung.
3. Nachricht: eine pro Lauf und Suche, höchstens 10 Stellen, Rest als „+N weitere".
4. Uhrzeiten in Nachrichten und App in Berliner Zeit (Europe/Berlin).
5. Merkliste: Einträge nach 60 Tagen löschen.
6. Nachrichten enthalten auch einen Link zur App.

## Weitere Entscheidungen (Stand 08.12.)
- Funde-Archiv in der App: ja. Funde je Tag, 60 Tage lang.
- Status je Fund: Neu / Vielleicht / Erledigt / Papierkorb (Papierkorb löscht nach 30 Tagen). Weitere Status offen.
- Highlight: Neu (heute/gestern erstveröffentlicht) gewünscht. Unbefristet ist KEIN Highlight (wird vorausgesetzt).
  Nah dran nur relativ (z. B. im inneren Drittel des Radius). Weitere Kriterien offen.
- Absicht: Später sollen einige Freunde das Tool nutzen. Datenmodell daher von Anfang an je Nutzer anlegen.

## Stand 09.12. – entschieden
- Anmeldung über Telegram (Bot-Link „/login" mit Einmal-Link statt Passwort/Code). Ersetzt `ADMIN_CODE`.
- Merkliste: Eintrag löschen 30 Tage nach dem letzten Auftauchen in den BA-Ergebnissen.
- Grenzen für den Anfang: 5 Nutzer, 3 Suchen je Nutzer.
- Funde: Kategorien als **Tabs** (Neu / Vielleicht / Erledigt / Papierkorb), zwischen den Tabs per Wischen links/rechts
  wechselbar, Tippen auf den Tab geht auch. Papierkorb löscht nach 30 Tagen.
- Highlights (zunächst als Test): Neu, Nah (inneres Drittel des Radius), Wunschwort. Schwelle: mindestens 2 von 3 erfüllt (bestätigt; nachjustieren, falls zu viele Highlights).
  Wunschwörter gibt es in der App noch nicht (neu: Liste je Suche, geprüft in Titel und Beruf; die BA liefert keine Beschreibung).
- Backlog mit Erinnerung: Datenschutz bei Freunden, Vercel-Bedingungen (siehe `BACKLOG.md`, ⏰).

## Geprüft am 09.12. (Original-Docs)
- Upstash Redis Free: 250 MB Daten, 10 GB Bandbreite/Monat, 500.000 Befehle/Monat, 1 Gratis-Datenbank. Mit Kreditkarte
  wird auf Pay-as-you-go umgestellt, daher keine Karte eingeben. Verhalten bei Erreichen der Gratis-Grenzen nicht gelesen.
- Telegram: Webhook nur über HTTPS (Ports 443/80/88/8443), Prüfung per Header `X-Telegram-Bot-Api-Secret-Token`;
  Webhook und `getUpdates` schließen sich aus; Deep-Link `https://t.me/<bot>?start=<Parameter>` (A–Z a–z 0–9 _ -, max. 64 Zeichen);
  Nachricht max. 4096 Zeichen; höchstens ca. 1 Nachricht/Sekunde je Chat, ca. 30/Sekunde insgesamt.

## Offen
- Highlights: weitere Kriterien später; Schwelle ggf. nachjustieren.
- Merkliste ist entschieden (siehe oben).

## Schritte (jeweils getestet, auf den Entwicklungszweig gepusht)
1. ✅ Gemeinsame Filterdatei (Browser + Server) mit Vergleichstest alt/neu, keine neue Funktion.
2. ✅ (Server) Konten, Einladungen, Telegram-Login: `api/telegram.js` (Webhook), `api/auth.js`, `api/telegram-setup.js`, `api/_lib/*`.
   Offen: Ende-zu-Ende-Test mit Test-Bot (Upstash ist verbunden). Test-Bot: @Jobagent_testbot; TELEGRAM_BOT_TOKEN + TELEGRAM_WEBHOOK_SECRET, ADMIN_TELEGRAM_ID in Vercel (nur Preview) gesetzt; Webhook live verbunden. Ende-zu-Ende vom Nutzer bestätigt: Admin, /login, Suche gespeichert.
3. ✅ App-Bereich „Automatische Suchen" (Übergabeknopf, Bearbeiten lädt in die normale Maske) + `api/searches.js`. Max. 3 Suchen, Wunschwörter max. 10.
4. Abrufdienst (alle Seiten, filtern, Merkliste, Telegram), erst Probelauf ohne Versand.
   4a ✅ (simuliert + Endpunkt live): `api/notify.js`, `api/_lib/notifier.js`, `api/_lib/ba.js`; App-Knöpfe „Probelauf“ / „Jetzt prüfen & senden“.
      - BA-Abruf mit `veroeffentlichtseit=28` (live geprüft 11.12.: nur 0/1/7/14/28 wirken, andere Werte ignoriert die BA stillschweigend).
      - Keine Nachricht, wenn nichts neu ist. Stelle in mehreren Suchen: bei der ersten Suche gemeldet, mit „auch in: …“.
      - BA-Fehler: Suche übersprungen, Merkliste unverändert. Erst speichern, dann senden (keine Doppelmeldungen).
      - Zeitplan (vercel.json crons) und `CRON_SECRET` kommen erst mit Schritt 5.
   4b ✅ (simuliert + Endpunkt live): Funde-Ansicht (Tabs, wischen, nach Tagen, Highlights zuerst), `api/funde.js`; Papierkorb 30 Tage, Funde 60 Tage. Telegram-Link öffnet `/#funde`.
5. Freigegeben 11.12.26. Zeitplan in `vercel.json`: 05:00 + 15:00 UTC (Berlin 6/16 Uhr Winter, 7/17 Uhr Sommer;
   Start bis 59 Min. später). Reihenfolge: (a) Nutzer trägt Bot-Einstellungen + `CRON_SECRET` für Production ein,
   (b) dann erst `main` (Vercel übernimmt `CRON_SECRET` beim Bauen), (c) Webhook auf die echte Seite umstellen
   (`/api/telegram-setup?key=…` dort öffnen), (d) am nächsten Tag prüfen. Links in Nachrichten: `VERCEL_PROJECT_PRODUCTION_URL`.
   13.12.26: (a) erledigt, (b) `main` = 31345fe, Production gebaut. App zeigt „Letzter automatischer Lauf“ (`lastrun:<uid>`).
   Production-Adresse: https://job-agent-two-nu.vercel.app. Erster automatischer Lauf 13.12.26 16:19 hat eine echte neue Stelle gemeldet.

## Einstellungen, die der Nutzer selbst in Vercel einträgt (nie in Chat, Code oder GitHub)
`TELEGRAM_WEBHOOK_SECRET` (prüft Aufrufe von Telegram, 16–256 Zeichen A–Z a–z 0–9 _ -), `ADMIN_TELEGRAM_ID` (eigene Telegram-Kennung; Bot nennt sie), `CRON_SECRET` (schützt den Zeitplan-Aufruf, ab Schritt 4),
`TELEGRAM_BOT_TOKEN` (Schlüssel des Bots), `TELEGRAM_CHAT_ID` (Empfänger; eine Kennung, kein Geheimnis im engen Sinn).
Redis-Zugangsdaten trägt Vercel bei der Einrichtung automatisch ein.
