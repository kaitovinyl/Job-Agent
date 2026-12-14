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
| **BSR** (Berliner Stadtreinigung) | **nein** (0 eigene Treffer) | unklar: Bewerbung über Online-Formular auf bsr.de, Bewerbersystem nicht ermittelbar (bsr.de von hier nicht erreichbar); ca. 11–13 offene Stellen laut Jobbörsen, darunter Kfz-Mechatroniker | **offen**: nur Kandidat, falls bsr.de einen Feed hat |
| Remondis | ja (viele Gesellschaften, z. B. REMONDIS Süd 34) | eigenes Portal remondis-karriere.de, keine Schnittstelle gefunden | über BA abgedeckt |
| Veolia | ja (z. B. Veolia Umweltservice Ost 25) | keine gefunden | über BA abgedeckt |
| ALBA | ja (ALBA plc & Co. KG 78) | keine gefunden | über BA abgedeckt |
| PreZero | ja (PreZero Deutschland 92) | keine gefunden | über BA abgedeckt |
| Stadtreinigung Hamburg | ja (ca. 20) | – | über BA abgedeckt |
| FES Frankfurt | ja (ca. 19) | – | über BA abgedeckt |
| AWM München | nicht gefunden (evtl. unter „Landeshauptstadt München“) | – | ignoriert |

## 4c. Adzuna: Nachteile (Bedingungen nicht im Original gelesen – developer.adzuna.com hier nicht erreichbar)

| Punkt | Stand laut Sekundärquellen | Bewertung nach Regel |
|---|---|---|
| Kosten | Schlüssel kostenlos; Bedingungen sprechen von „Evaluation“ bzw. Lizenz nach 14-Tage-Test bei **kommerzieller** Nutzung | private Nutzung vermutlich ok – **vor Einbau im Original prüfen** |
| Limits | 25/Minute, 250/Tag, 1.000/Woche, 2.500/Monat (erneuern sich) | **regelkonform**; Bedarf ca. 30/Tag |
| Pflicht-Hinweis | Wort „Adzuna“ bzw. „Jobs by Adzuna“ mit Link an jeder Anzeige | auch in Telegram nötig |
| Links | Stellen-Links laufen über Adzuna-Weiterleitung (mit Kennung) | kein direkter Link zur Firma |
| Daten | Beschreibung meist gekürzt; keine BA-Kennzeichen Zeitarbeit/Vermittlung; Gehalt teils geschätzt | Filter „ohne Zeitarbeit/Vermittlung“ nur über Wörter |
| Doppelte Stellen | sammelt u. a. Stellen, die auch in der BA stehen | Doppelerkennung nötig |
| Speichern | Regeln zum Zwischenspeichern unklar | Funde-Speicher (Redis) prüfen |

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
