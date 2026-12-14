# Recherche: weitere Jobquellen (Stand 14.12.26)

Ziel: Stellen finden, die über die Bundesagentur für Arbeit (BA) **nicht** kommen.
Nichts davon ist eingebaut. Kein Endpunkt wurde live getestet: Die Testumgebung erreicht diese Server nicht.

## 1. Was fehlt in der BA? (live gemessen am 14.12.26)

BA-Suche München, 50 km, ohne Zeitarbeit, ohne Vermittlung, Suchwörter Industriemechaniker, Mechatroniker und Mechaniker:
**751 Stellen von 530 Arbeitgebern.**

| Arbeitgeber | Stellen in der BA |
|---|---|
| Deutsche Bahn | 20 |
| Siemens | 4 |
| Tesla, Daimler Truck | je 2–3 |
| Polizeipräsidium München, Audi München | je 1 |
| BMW, MAN, MTU Aero Engines, Knorr-Bremse, Stadtwerke München, Landeshauptstadt München, Krones, Airbus | **0** |

Einschränkung: Es wurden nur 3 Suchwörter geprüft. Große Firmen nennen Stellen oft anders
(z. B. „Instandhalter“, „Anlagenführer“, „Servicetechniker“). Die Lücke ist ein starker Hinweis, aber kein Beweis.

## 2. Jobbörsen mit Schnittstelle

| Quelle | Zugang | Nutzen für Mechanik-Berufe | Bewertung |
|---|---|---|---|
| **Adzuna** | kostenloser Schlüssel; Logo und Link Pflicht; Tageslimit (Zahl unklar) | sammelt viele deutsche Börsen und Firmenseiten | **Bester Kandidat.** Doppelte Stellen zur BA müssen erkannt werden. |
| **Jooble** | Schlüssel auf Antrag (Formular) | sammelt ebenfalls | Kandidat Nr. 2; Bedingungen erst nach Antrag klar |
| Arbeitnow | frei, ohne Schlüssel | fast nur IT, Englisch, Startups | kaum Nutzen |
| Indeed | Publisher-API eingestellt (2023/24) | – | nicht möglich |
| StepStone | keine öffentliche Schnittstelle gefunden | – | nicht möglich |

## 3. Firmen-Karriereseiten (Bewerbersysteme)

| System | Öffentlich lesbar? | Beispiele | Bewertung |
|---|---|---|---|
| **SmartRecruiters** | ja, Posting API ohne Schlüssel (`api.smartrecruiters.com/v1/companies/{firma}/postings`) | **Bosch** („BoschGroup“, mehrere tausend Stellen weltweit) | gut, offiziell dokumentiert |
| **Personio** | ja, XML-Feed je Firma (`{firma}.jobs.personio.de/xml`) | viele Mittelständler | gut, aber es gibt kein Verzeichnis: Firmen einzeln eintragen |
| Workday | nur inoffiziell (internes JSON der Karriereseite) | viele Konzerne | kann sich ohne Ankündigung ändern |
| SAP SuccessFactors | nicht dokumentiert | viele Konzerne | unsicher |
| Eigene Seiten (BMW, MTU …) | keine Schnittstelle gefunden | BMW, MTU | nur über Nachbau der Webseite: anfällig, rechtlich prüfen |

## 4. Öffentlicher Dienst

| Quelle | Schnittstelle | Bewertung |
|---|---|---|
| Interamt (Bund, Länder, Kommunen) | keine gefunden | nicht möglich, ggf. beim Betreiber (ITZBund) anfragen |
| service.bund.de | kein RSS für Stellen gefunden | nicht möglich |
| Einzelne Behörden (bpb, Auswärtiges Amt, Unis) | RSS-Feeds | für Mechanik-Berufe kaum relevant |
| Städte/Stadtwerke | je nach Bewerbersystem (siehe Abschnitt 3) | je Arbeitgeber prüfen |

## 4b. Prüfung 14.12.26: BSR, Siemens, große Entsorger

Regel (Nutzer, 14.12.26): kostenlos, keine nicht erneuerbaren Limits (Monatslimits ok);
Firmen ohne Einbindungsmöglichkeit werden ignoriert.

BA-Abdeckung live gemessen (Suchwort = Firmenname, nur „Arbeit“):

| Arbeitgeber | In der BA? | Einbindung möglich? | Ergebnis |
|---|---|---|---|
| **Siemens AG** | **ja**: 281 Stellen „Siemens AG“ + 190 „Siemens Energy“ in den ersten 1.000 von 2.741 Treffern (ohne Zeitarbeit/Vermittlung) | keine dokumentierte Schnittstelle (Portal jobs.siemens.com) | **kein Kandidat**: kommt schon über die BA |
| **BSR** (Berliner Stadtreinigung) | **nein** (0 eigene Treffer) | nein: Concludis + interner BSR-Server, kein öffentlicher Feed (siehe 4d) | **ignoriert**; Ersatz: BSR-Job-Alert per E-Mail |
| Remondis | ja (viele Gesellschaften, z. B. REMONDIS Süd 34) | eigenes Portal remondis-karriere.de, keine Schnittstelle gefunden | über BA abgedeckt |
| Veolia | ja (z. B. Veolia Umweltservice Ost 25) | keine gefunden | über BA abgedeckt |
| ALBA | ja (ALBA plc & Co. KG 78) | keine gefunden | über BA abgedeckt |
| PreZero | ja (PreZero Deutschland 92) | keine gefunden | über BA abgedeckt |
| Stadtreinigung Hamburg | ja (ca. 20) | – | über BA abgedeckt |
| FES Frankfurt | ja (ca. 19) | – | über BA abgedeckt |
| AWM München | nicht gefunden (evtl. unter „Landeshauptstadt München“) | – | ignoriert |

## 4c. Adzuna: Bedingungen im Original gelesen (14.12.26)

Quelle: developer.adzuna.com/docs/terms_of_service und /docs/search (Zugriff nach Netzwerkfreigabe).

| Punkt | Wortlaut / Befund | Bewertung nach Regel |
|---|---|---|
| Erlaubte Nutzung | „Personal job search“ ist ausdrücklich erlaubt | passt |
| Kosten | „free API key … no payment details required. The free tier is intended for evaluating the API.“ Bezahlpläne für private Nutzung mit mehr Volumen | kostenlos, aber als „zum Testen“ bezeichnet; **keine** Befristung genannt |
| Limits | „shown in your account. We may vary limits from time to time.“ Zahlen stehen **nicht** auf der Seite | erst nach Registrierung prüfbar, ob sie sich erneuern (Sekundärquellen: pro Tag/Woche/Monat) |
| 14-Tage-Test | gilt nur für Firmen, Behörden und Hochschulen | betrifft private Nutzung nicht |
| Pflicht-Hinweis | jede angezeigte Stelle mit „Adzuna“, verlinkt auf die Landesseite (adzuna.de) | in App und Telegram umsetzbar (Pixelgröße ist für Telegram nicht wörtlich umsetzbar) |
| Kontakt-Verbot | keine Kontaktaufnahme zu Datenlieferanten (Jobbörsen) über die Daten | normale Bewerbung ist davon nicht betroffen |
| Ende | bei Kündigung alle Adzuna-Daten sofort entfernen | betrifft gespeicherte Funde |
| Mehrere Konten | verboten | ein Schlüssel für alle |
| Beschreibung | „we currently only provide a snipped of the job description“ | nur Anriss, kein voller Anzeigentext |
| Links | `redirect_url` über adzuna.co.uk/…/land/ad/… | Link läuft über Adzuna |
| Freunde | Bedingungen sagen nichts dazu; „personal job search“ für ein kleines privates Tool | Graubereich, bei Bedarf bei Adzuna nachfragen |

## 4d. BSR: Bewerbersystem geprüft (14.12.26)

- Die Karriereseite bsr.de ist eine Web-App (CMS Scrivito). Bewerbungen laufen über **Concludis** (`bsr.concludis.de`).
- Die Stellenliste lädt die Seite von einem **internen** BSR-Server (`umstellen.bsr.de`), der nicht für Fremdnutzung gedacht
  und nicht dokumentiert ist. Ein öffentlicher Feed (RSS/XML/JSON) ist auf der Seite nicht verlinkt.
- Ob Concludis für die BSR einen öffentlichen Stellen-Export anbietet, ist nicht prüfbar (`bsr.concludis.de` nicht freigegeben);
  solche Exporte richtet in der Regel der Kunde (BSR) für bestimmte Jobbörsen ein.
- **Ergebnis nach Regel: keine offizielle Einbindung möglich → ignorieren.**
- Ersatz ohne Programmierung: Die BSR bietet einen **Job-Alert per E-Mail** (bsr.de/job-alert).

## 5. Empfehlung

1. **Erst messen, dann bauen:** Für 3–5 Wunsch-Arbeitgeber (z. B. BMW, MAN, MTU, Stadtwerke München)
   prüfen, welches Bewerbersystem sie nutzen und ob es lesbar ist.
2. **Adzuna als zweite Börse:** Schlüssel beantragen (Vercel Environment Variable), dann vergleichen, wie viele Stellen
   neu sind und wie viele doppelt mit der BA.
3. **Bosch über SmartRecruiters** als erster Firmen-Kanal: offiziell, ohne Schlüssel, einfach.

Voraussetzung für alles: Die App muss doppelte Stellen aus verschiedenen Quellen erkennen
(gleicher Titel + Firma + Ort), sonst meldet Telegram dieselbe Stelle zweimal.

## Quellen
- [Adzuna-Bedingungen, Zusammenfassung in Entwicklerprojekt (Sekundärquelle)](https://github.com/ghalynho10/JobHunt/pull/91), [Adzuna-Lizenz-Hinweise (Fokals)](https://www.fokals.com/blog/licensing-job-postings-data-to-display-in-a-product)
- [Siemens Jobs](https://www.siemens.com/jobs/en/), [Remondis Karriere](https://www.remondis-karriere.de/en/about-us/company-profile/)
- [BSR Kfz-Mechatroniker (StudySmarter)](https://talents.studysmarter.de/companies/berliner-stadtreinigung-bsr/kfz-mechatronikerinnen-kfz-mechatroniker-w-m-d-2466371/), [BSR Stellen (Glassdoor)](https://www.glassdoor.com/Jobs/Berliner-Stadtreinigungsbetriebe-Bsr-Berlin-Jobs-EI_IE934216.0,36_IL.37,43_IM1020.htm)
- [Adzuna API Nutzungsbedingungen](https://developer.adzuna.com/docs/terms_of_service), [Adzuna Suche](https://developer.adzuna.com/docs/search)
- [Jooble REST API](https://de.jooble.org/api/about)
- [Arbeitnow Job Board API](https://www.arbeitnow.com/blog/job-board-api)
- [SmartRecruiters Posting API](https://developers.smartrecruiters.com/docs/posting-api), [Customer overview](https://developers.smartrecruiters.com/docs/customer-overview)
- [Personio XML (offene Stellen)](https://developer.personio.de/docs/integration-of-open-positions)
- [Workday JSON (inoffiziell, DEV Community)](https://dev.to/udaninn/workday-job-boards-have-a-json-api-too-its-just-better-hidden-23fl)
- [Indeed Publisher API eingestellt (100hires)](https://100hires.com/indeed-api.html)
- [service.bund.de Stellenangebote](https://service.bund.de/ueber-servicebund/informationen-zu-stellenangeboten)
- [BA HR-BA-XML-Schnittstelle (für Arbeitgeber, nur Einspeisen)](https://www.arbeitsagentur.de/unternehmen/arbeitskraefte/hr-ba-xml-schnittstelle)
