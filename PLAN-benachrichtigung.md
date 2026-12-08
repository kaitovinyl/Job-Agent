# Plan: Automatische Benachrichtigung (Telegram)

Stand: Entwurf, **noch nichts umgesetzt**. Dient dazu, dass die Absprachen eine neue Sitzung überleben.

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

## Offen
- Highlights: Kriterien festlegen (Vorschlag: weiche Wunschkriterien je Suche, siehe Gespräch).
- Funde-Archiv in der App (Funde je Tag, Status neu/gemerkt/erledigt): Nutzer entscheidet.

## Schritte (jeweils getestet, auf den Entwicklungszweig gepusht)
1. Gemeinsame Filterdatei (Browser + Server) mit Vergleichstest alt/neu, keine neue Funktion.
2. Speicher + Server-Teil für Suchen (anlegen/ändern/löschen) mit Zugangscode.
3. App-Bereich „Automatische Suchen" (Übergabeknopf, Bearbeiten lädt in die normale Maske).
4. Abrufdienst (alle Seiten, filtern, Merkliste, Telegram), erst Probelauf ohne Versand.
5. Nach ausdrücklicher Freigabe: `main`, Zeitplan aktivieren, am nächsten Tag prüfen.

## Einstellungen, die der Nutzer selbst in Vercel einträgt (nie in Chat, Code oder GitHub)
`ADMIN_CODE` (Zugangscode der App), `CRON_SECRET` (schützt den Zeitplan-Aufruf),
`TELEGRAM_BOT_TOKEN` (Schlüssel des Bots), `TELEGRAM_CHAT_ID` (Empfänger; eine Kennung, kein Geheimnis im engen Sinn).
Redis-Zugangsdaten trägt Vercel bei der Einrichtung automatisch ein.
