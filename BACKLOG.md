# Backlog

Gesammelte Ideen, die bewusst noch nicht umgesetzt sind. Neue Einträge oben.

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
