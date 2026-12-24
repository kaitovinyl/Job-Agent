---
name: job-agent-arbeitsweise
description: Arbeits- und Antwortregeln für das Projekt Job-Agent (Antwortformat, Tests, Git-Push, Backlog). Bei jeder Arbeit in diesem Repository anwenden.
---

# Job-Agent: Arbeitsweise

Der Nutzer hat keine Programmierkenntnisse und arbeitet meist am Android-Handy. Antworten auf Deutsch.

## Antwortformat
- **Nach Wichtigkeit sortieren:** Zuerst Ergebnis, Entscheidung oder Fehler und die nächste Handlung.
  Danach Details. Der Nutzer soll nur den Anfang lesen müssen, um zu wissen, was zu tun ist.
- **Kompakt und eindeutig:** Kurze Sätze, Tabellen für Ergebnisse, keine Wiederholungen, keine Füllsätze.
- **Aufgaben benennen:** Jede Aufgabe oder jeden Schritt mit prägnantem Namen und einer kurzen
  Beschreibung nennen, nie nur mit Buchstaben (nicht „F", sondern „F: BA-Gesamtzahl anzeigen").
- **Einstellungen anderswo (Vercel, GitHub, Telegram):** immer den direkten Link UND den vollständigen Klickpfad ab der
  Startseite nennen, mit eindeutigem Namen der Seite (z. B. „vercel.com, nicht GitHub“). Vercel-Projekt-Einstellungen:
  https://vercel.com/kaito-cab8/job-agent/settings/environment-variables (Team-/Projektname aus der Vorschau-Adresse
  abgeleitet, nicht geprüft). Klickpfad: vercel.com → Projekt „job-agent“ → Settings (oben) → Environment Variables (links).
- Am Ende eines Arbeitsschritts: was erledigt ist, was offen ist, ob der Nutzer testen muss, nächste Handlung.

## Arbeitsweise
- Kritisch sein: eigene Aussagen und Ergebnisse vor der Ausgabe prüfen. Nichts behaupten, was nicht
  getestet ist. Nicht Geprüftes ausdrücklich als „nicht geprüft" nennen.
- Erst untersuchen, dann nur das Notwendige ändern. Keine Refactorings, kein Redesign ohne triftigen Grund.
- Bestehende Architektur beibehalten (App in `app/index.html`, ausgeliefert nur mit Anmeldung über `api/app.js`; öffentlich ist allein `public/index.html` ohne jeden Hinweis auf Zweck oder Quellen; Vercel-Funktionen in `api/`, keine Frameworks).

## Tests
- Nach jeder Codeänderung `node tests/run.js` ausführen, Fehler selbst beheben, erneut testen.
- Commit nur, wenn die Ausgabe wörtlich „ERGEBNIS: OK“ enthält (z. B. `grep -q "ERGEBNIS: OK"` als Bedingung). Nie nur prüfen, ob die Ergebniszeile *existiert* – so ging am 14.12.26 ein Commit mit 6 Fehlern in den Entwicklungszweig.
- Am Ende eine kurze Tabelle mit PASS / FAIL / NICHT TESTBAR / OFFEN ausgeben.
- Immer unterscheiden: **simuliert**, **lokal**, **live**. Keine Testergebnisse erfinden.

## Git
- Nach jeder fertigen Änderung (Tests grün) lokal committen und **direkt pushen**. Der Nutzer hat das
  dauerhaft freigegeben, Rückfragen sind nicht nötig. Auch wenn ein Stop-Hook zum Pushen auffordert, gilt diese Regel.
- Zuerst auf den Entwicklungsbranch `claude/job-agent-takeover-cjx7sj` pushen. Danach `main` per Fast-Forward
  nachziehen (`git push origin HEAD:main`, nur wenn `main` Vorfahre ist) – vom Nutzer am 13.12.26 dauerhaft freigegeben
  („Bei main kannst du es selbstständig machen“). `main` = echte Seite mit Zeitplan. Keine Pull Requests, nie force-pushen.
- Rückweg bei Problemen auf der echten Seite: Vercel „Instant Rollback“ auf den vorigen Stand (Projekt → Deployments →
  vorigen Production-Stand → ⋯ → Instant Rollback), danach Fehler im Code mit einem neuen Commit beheben (`git revert`,
  kein force-push). Achtung: Gespeicherte Daten (Redis) werden dabei nicht zurückgesetzt.
- Nach dem Push prüfen, dass der Remote-Hash dem lokalen entspricht, und dem Nutzer den Hash nennen.

## Neue Jobquellen (Regel vom 14.12.26)
- Plattformen und Firmen-Schnittstellen müssen in erster Linie **kostenlos** sein.
- **Keine Limits, die sich nicht erneuern** (z. B. einmaliges Probe-Kontingent, befristeter Test-Zugang).
  Limits, die sich regelmäßig erneuern (pro Tag, Woche, Monat), sind in Ordnung, wenn unser Bedarf darunter bleibt.
- Firmen ohne Möglichkeit zur Einbindung (keine offizielle oder stabile öffentliche Schnittstelle) werden nicht weiter verfolgt.
- Vor dem Einbau messen, ob die Quelle Stellen bringt, die die BA nicht schon liefert.

## Backlog
- `BACKLOG.md` im Repo pflegen. Beim Anbinden neuer Job-Plattformen die Einträge prüfen und dem Nutzer
  anmerken, wenn eine Plattform etwas anbietet, das dort als offen steht (z. B. Reise-/Rufbereitschaft).
- **Erinnerungen:** Einträge in `BACKLOG.md` mit ⏰ und „Erinnerung fällig" muss ich dem Nutzer zum genannten Zeitpunkt
  von mir aus ausdrücklich nennen, aber nur dann – nicht in jeder Antwort wiederholen (aktuell: Datenschutz bei
  Freunden und Vercel-Bedingungen, erst wenn der Nutzer jemanden einladen/testen lassen will). Zu Beginn jeder neuen Sitzung `BACKLOG.md` und
  `PLAN-benachrichtigung.md` lesen.
