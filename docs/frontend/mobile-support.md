# Smartphone und Fertigungs-Tablets

Umsetzung zu [#199](https://github.com/SchreinereiWiest/CarpentersProduction/issues/199), [#218](https://github.com/SchreinereiWiest/CarpentersProduction/issues/218) und [#219](https://github.com/SchreinereiWiest/CarpentersProduction/issues/219).

## Smartphone

Die MobileShell teilt die verfügbare Fläche in Kopfzeile, Seiteninhalt und eine Navigation mit höchstens fünf beschrifteten Zielen. Die Navigation berücksichtigt die Bildschirmränder. Die Höhe folgt beim Öffnen der Tastatur dem sichtbaren Browserbereich. Smartphones verwenden die native Größe. Tablets mit Touch als primärer Eingabe verwenden eine skalierbare Einzelansicht.

| Ziel | Funktion |
|---|---|
| Heute | Termine der nächsten sieben Tage, eigene offene und überfällige Aufträge sowie zugewiesene Dokumente. Die Kacheln verwenden Kalender- und Dashboard-API und führen zu den passenden Ansichten. |
| Aufträge | Persönliche Aufträge mit Status-, Termin- und Quellenfilter, inklusive erledigter Vorgänge. Status, Kommentare und Zuweisung verwenden das vorhandene Auftragsmodal und seine Serverrechte. |
| Kalender | Tagesagenda, Wochenauswahl mit sieben Tagen sowie Monatsraster mit Terminzahlen. Datum und Ansichtsmodus stehen in der URL. Einzeltap öffnet Termine, „+ Termin“ öffnet das Formular. Datum, Uhrzeit, Ganztag, mehrere Tage, Projektzuordnung und privater Geltungsbereich verwenden denselben Speicherweg wie am Desktop. |
| Projekte | Kompakte Projektinformationen, Anlagen, Stückliste, Notizen, Prüfprotokoll und Projektzeiten. Berechtigte Rollen erhalten den Kundenkontakt und können über die vorhandene Projektablage JPEG-Fotos hochladen. |
| Mehr | Kontakte, Dokumente, persönliche Zeiterfassung, Einstellungen, Profil und verfügbare Arbeitsbereiche. Kontakte bieten Telefon-, E-Mail- und Kartenlinks. Die Zeiterfassung zeigt einen Arbeitstag auf einmal. |

Die dichten Produktionseditoren zeigen auf dem Handy einen Hinweis mit Rückweg zum Projekt und zu seinen Anlagen. Der Kalender und die Zeiterfassung verwenden bei schmaler Breite ein scrollbares Formular mit erreichbaren Aktionen. Zugewiesene PDFs werden mit dem vorhandenen Dokumentbetrachter angezeigt. App-Manifest und Service Worker liefern Installationssymbole und den Startbildschirm. Der vorhandene Verbindungs- und Synchronisierungsstatus bleibt auf dem Handy sichtbar. Backend-Antworten werden vom Service Worker weiterhin direkt an die bestehende Daten- und Cachelogik weitergegeben.

Im Ausgangsstand zeigte die 390-px-Emulation Inhalt und eine horizontal scrollende Bottom-Leiste. Der ursprüngliche reine Sidebar-Zustand aus #199 ließ sich mit den lokalen Beispieldaten nicht reproduzieren.

## Tablet-Prüfung

Der Vergleich dokumentiert den ersten Tablet-Ausbau mit demselben Demo-Datensatz und Chromium-Touch-Emulation bei DPR 2. Die Tabelle enthält Breite × Höhe in CSS-Pixeln für die zentrale Zeichenfläche oder den gekennzeichneten Lesebereich. Die Bereiche wurden mit geschlossenen Zusatzpanels gemessen. Bei Nesting und Zuschnitt gehörten zur früheren Messfläche seitlich darüberliegende Werkzeug- und Infokästen.

Vorher → nachher pro Ansicht.

| Ansicht | 1024 × 768 | 1180 × 820 | 1280 × 800 | 1366 × 1024 |
|---|---|---|---|---|
| Cabinet | 429 × 247 → 959 × 434 | 553 × 299 → 1115 × 486 | 639 × 328 → 1199 × 466 | 745 × 558 → 1285 × 690 |
| Fronten | 429 × 247 → 959 × 434 | 553 × 299 → 1115 × 486 | 639 × 328 → 1199 × 466 | 745 × 558 → 1285 × 690 |
| Aufmaß | 469 × 323 → 933 × 500 | 625 × 421 → 1089 × 552 | 650 × 393 → 1173 × 532 | 736 × 617 → 1259 × 756 |
| Stückliste | 932 × 148 → 919 × 168 | 1088 × 148 → 1075 × 168 | 757 × 211 → 743 × 292 | 814 × 211 → 801 × 240 |
| Nesting | 967 × 700 → 959 × 559 | 1123 × 752 → 1115 × 611 | 1209 × 732 → 1199 × 583 | 1295 × 956 → 1285 × 807 |
| Zuschnitt | 967 × 700 → 959 × 559 | 1123 × 752 → 1115 × 611 | 1209 × 732 → 1199 × 583 | 1295 × 956 → 1285 × 807 |
| CNC-Vorschau | 687 × 300 → 959 × 580 | 843 × 326 → 1115 × 632 | 929 × 316 → 1199 × 612 | 1015 × 428 → 1285 × 836 |
| CNC-Bauteileditor | 397 × 570 → Hinweis | 553 × 622 → Hinweis | 639 × 602 → Hinweis | 725 × 826 → Hinweis |
| Exposé | 967 × 532 → 959 × 499 | 1123 × 584 → 1115 × 551 | 1209 × 564 → 1199 × 531 | 1295 × 788 → 1285 × 755 |
| Projektanlagen | 967 × 700 → 959 × 690 | 1123 × 752 → 1115 × 742 | 1209 × 732 → 1199 × 722 | 1295 × 956 → 1285 × 946 |
| Prüfprotokoll | 967 × 523 → 959 × 596 | 1008 × 523 → 1115 × 596 | 1008 × 523 → 1152 × 596 | 1008 × 523 → 1152 × 596 |
| Kalkulation | 967 × 700 → 959 × 690 | 1123 × 752 → 1115 × 742 | 1209 × 732 → 1199 × 722 | 1295 × 956 → 1285 × 946 |

### Bediengrenzen und Gründe

Unter 1000 px effektiver Tablet-Höhe rücken die Sidebar-Schaltflächen zusammen. Hauptnavigation und untere Links scrollen unabhängig. Bis einschließlich 860 px effektiver Höhe rücken die Cabinet-Menüschalter auf dem Tablet in die Speicherzeile. Die Seitenliste und die Linienwerkzeuge liegen auf der Arbeitsfläche und weichen dem jeweiligen geöffneten Panel. Die Hauptplatten im Nesting liegen links auf der Tablet-Arbeitsfläche, solange der Schnittplan zu ist. Unter 1300 px Breite öffnet der Schraubenschlüssel die Nesting-Aktionen.

| Ansicht | Einsatz im Querformat | Prüfziel für die Arbeitsfläche |
|---|---|---|
| Cabinet, Fronten und Sections | Eigenschaften numerisch bearbeiten, Ansichten wechseln, Korpusse auswählen, Änderungen rückgängig machen und die Vorschau zoomen oder verschieben. Korpusliste, Eigenschaften und Bibliothek öffnen einzeln. Präzise Layoutarbeiten bleiben ein Desktop-Workflow. | Mindestens 650 × 410 px für bemaßte Ansicht und eine nutzbare Höhe bei sichtbaren Toolbars. |
| Aufmaß | Vorlage auswählen, Zeichnung vergrößern und verschieben, Werkzeuge, Eigenschaften und Ansichten einblenden. Zweifingerzoom verwendet die vorhandenen Pointer-Events. | Mindestens 650 × 400 px für Plansicht und Griffpunkte. |
| Stückliste | PID, Maße, Material und Kanten lesen, Notizen und vorhandene Positionsaktionen öffnen. | Mindestens 600 px Listenbreite, damit die Tabellenfelder Platz behalten. |
| Nesting | Plattenplan und Schnittplan lesen, schwenken und per Zweifingerzoom vergrößern. Die Aktionen bieten Berechnung, Einstellungen und Speichern. Rückgängig und Wiederholen sind per Tastenkürzel erreichbar. Strips lassen sich in den markierten Pool ziehen und auf freier Plattenfläche wieder ablegen. Die Auswahl bietet für gepoolte Strips „Auf neue Platte legen“. | Mindestens 650 × 400 px freie Planansicht, damit der aktive Strip samt Kennung angezeigt werden kann. |
| Zuschnitt | Plan lesen, Bauteil auswählen, Maße/Kanten und Stapel in zwei einzeln öffnenden Panels ansehen. Die Fertigmeldung bleibt eine explizite Aktion im Stapelpanel. | Mindestens 650 × 400 px für den Plan mit separater Stapelauswahl. |
| CNC | Bauteil und Bearbeitungen in der Vorschau ansehen, einpassen, zoomen und verschieben. Programmkopf und präzise Operationseingabe bleiben am Desktop. Direkte Links zum Bauteileditor führen von der Hinweisseite zurück in die Vorschau. | Mindestens 650 × 400 px Zeichnungsfläche für Geometrie und Maßangaben. |
| Exposé | Seiten und Kapitel ansehen, einpassen, zoomen und den vorhandenen PDF-Druckdialog öffnen. Im Aufmaß blendet „Vorschau“ neben „Ansichten“ die Aufmaß-Statusleiste und die Exposé-Leiste gemeinsam aus oder ein. Die freie Layoutbearbeitung bleibt am Desktop. | Mindestens 600 × 400 px scrollbare Dokumentvorschau, damit ein A4-Blatt eingepasst werden kann. |
| Anlagen, Projektstatus, Prüfprotokoll und Kalkulation | Projektinformationen und Dateien ansehen. Die vorhandenen Rollen und Funktionsmodule bestimmen verfügbare Aktionen. | Vertikal scrollbarer Inhaltsbereich, da die Inhalte keine Zeichenfläche benötigen. |

Beim Drehen ins Hochformat erscheint eine lesbare Projektalternative. Ein bereits geöffneter Editor behält seinen Arbeitsstand während der Drehung. Geprüft wurde, dass eine noch ungespeicherte Änderung im Cabinet nach Zurückdrehen verfügbar und rückgängig zu machen ist.

## Validierung

- Smartphone bei 320, 375, 390 und 430 CSS-px sowie bei 956 × 442 im Querformat in Chromium. Navigation, Direktlinks, Projektkarte, Rolle, Kalenderansichten, ganztägiger privater Mehrtagestermin, Filter, Anlegen, Ändern und Löschen geprüft. Die kleinere Tastaturfläche wurde über `visualViewport` simuliert. Ein bestätigter Termin blieb sichtbar, als die Netzwerkverbindung beim anschließenden Neuladen unterbrochen wurde.
- Ein zugewiesener Auftrag ließ sich öffnen, kommentieren und im Status ändern. Ein zugewiesenes Paperless-PDF und ein Projekt-PDF ließen sich öffnen. Der Test speicherte eine Projektnotiz, übergab eine JPEG-Testdatei mit der korrekten Projekt-ID und verbuchte eine manuelle Zeit über die vorhandenen Endpunkte.
- Tablet in 1024 × 768, 1180 × 820, 1280 × 800 und 1366 × 1024 bei DPR 2. Produktionsansichten vermessen. Cabinet-Maßeingabe, Rückgängig, Rotation, Aufmaß-/Nesting-Zweifingerzoom, Zuschnittauswahl, CNC-Vorschau, Exposé, Stückliste und Anlagen geprüft.
- Bei 1024 × 768 einen Strip per Touch in den Pool und zurück auf eine vorhandene Platte gezogen, anschließend auf eine neue Platte gelegt und gespeichert. Die Berechnung eines Materials und aller Materialien wurde über den vorhandenen Projekt-Endpunkt geprüft. Im Exposé blieb die gewählte Seite beim Aus- und Einblenden der Leisten erhalten.
- Desktop Split und Grid öffnen Sidebar-Ziele im aktiven Arbeitsfeld. Der lokale Service Worker installiert den Anwendungscache. Chrome zeigt beim simulierten Netzverlust den Offline-Status.
- Der Produktions-Build und die gezielten Backend-Tests für Kalender, Aufträge und Auftragsfilter waren erfolgreich. Im Frontend sind 559 von 560 Tests erfolgreich. Der eine Fehlschlag ist auf dem Ausgangsstand `e6147da` reproduzierbar. Der Test erwartet das Prüfprotokoll in „Fertigung“, der Ausgangsstand führt es in „Planung“.
- Geprüft mit HTTP-Testantworten und lokalen Beispielprojekten. Physische Geräte, iOS/Safari, reale Kameraberechtigungen, Drucker, PWA-Homescreen-Installation und produktive Mandantendaten stehen in dieser Umgebung für die Abnahme aus.

Die Übergabe enthält Screenshots, Messwerte und lokale Prüfscripte. Für eine Wiederholung brauchen die Scripte Node, `playwright-core` und Chrome. `CP_CHROME` kann auf ein vorhandenes Chrome-Binary zeigen. Das erste Argument ist der Pfad zum gebauten Frontend. `audit.cjs` erhält als zweites Argument einen Präfix für die Screenshots.

```bash
CP_CHROME=/pfad/zu/chrome node audit.cjs /pfad/zum/Frontend/dist nachher
CP_CHROME=/pfad/zu/chrome node phone.cjs /pfad/zum/Frontend/dist
CP_CHROME=/pfad/zu/chrome node phone-extra.cjs /pfad/zum/Frontend/dist
CP_CHROME=/pfad/zu/chrome node tablet.cjs /pfad/zum/Frontend/dist
```
