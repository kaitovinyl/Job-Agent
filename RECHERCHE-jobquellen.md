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

## 5. Empfehlung

1. **Erst messen, dann bauen:** Für 3–5 Wunsch-Arbeitgeber (z. B. BMW, MAN, MTU, Stadtwerke München)
   prüfen, welches Bewerbersystem sie nutzen und ob es lesbar ist.
2. **Adzuna als zweite Börse:** Schlüssel beantragen (Vercel Environment Variable), dann vergleichen, wie viele Stellen
   neu sind und wie viele doppelt mit der BA.
3. **Bosch über SmartRecruiters** als erster Firmen-Kanal: offiziell, ohne Schlüssel, einfach.

Voraussetzung für alles: Die App muss doppelte Stellen aus verschiedenen Quellen erkennen
(gleicher Titel + Firma + Ort), sonst meldet Telegram dieselbe Stelle zweimal.

## Quellen
- [Adzuna API Nutzungsbedingungen](https://developer.adzuna.com/docs/terms_of_service), [Adzuna Suche](https://developer.adzuna.com/docs/search)
- [Jooble REST API](https://de.jooble.org/api/about)
- [Arbeitnow Job Board API](https://www.arbeitnow.com/blog/job-board-api)
- [SmartRecruiters Posting API](https://developers.smartrecruiters.com/docs/posting-api), [Customer overview](https://developers.smartrecruiters.com/docs/customer-overview)
- [Personio XML (offene Stellen)](https://developer.personio.de/docs/integration-of-open-positions)
- [Workday JSON (inoffiziell, DEV Community)](https://dev.to/udaninn/workday-job-boards-have-a-json-api-too-its-just-better-hidden-23fl)
- [Indeed Publisher API eingestellt (100hires)](https://100hires.com/indeed-api.html)
- [service.bund.de Stellenangebote](https://service.bund.de/ueber-servicebund/informationen-zu-stellenangeboten)
- [BA HR-BA-XML-Schnittstelle (für Arbeitgeber, nur Einspeisen)](https://www.arbeitsagentur.de/unternehmen/arbeitskraefte/hr-ba-xml-schnittstelle)
