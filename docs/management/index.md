# Management-Arbeitsbereich

Der Managementbereich unterstützt die tägliche Kapazitäts- und Projektsteuerung sowie die jährliche Ziel- und Stundensatzplanung. Im Arbeitsbereich Büro kommen Belegaufträge, interne Zahlungsplanung und manuell bestätigte Zahlungen hinzu.

## Bereiche

1. **Mitarbeiterauslastung:** zeigt alle registrierten Firmenkonten und ihre Projektzuweisungen. Darunter stehen produktive Stunden je Kostenstelle, maximale Jahresarbeitszeit, stündlich verrechneter Kalenderurlaub sowie Urlaubstage und Jahresgehalt.
2. **Projektstatus:** ein spaltenbasiertes Board. Neue oder noch nicht eingeordnete Projekte erscheinen in der ersten konfigurierten Spalte. Verschieben ändert ausschließlich `ManagementProjectStage`.
3. **Projektzeitraum:** ein projektbezogenes Tages-Gantt verwaltet frei benennbare Zeilen wie Aufmaß, Planung, Fertigung und Montage. Balken werden mit zwei Klicks gezeichnet, per Drag-and-drop verschoben und per Doppelklick in ihrer Dauer geändert. Der Gesamtzeitraum entsteht automatisch aus allen Balken.
4. **Jahresziele:** jeder Eintrag besitzt Zieltyp, Sollwert, Einheit und Stichtag. Zwischenstände werden als eigene Datensätze gespeichert; Istwert und Ist-Datum schließen den Vergleich ab. Über die Jahresauswahl bleiben Vorjahre einsehbar.
5. **Stundensätze:** berechnet pro Unternehmenstätigkeit Basis-, Maschinen-, Selbstkosten- und Verkaufssatz. Die Tätigkeits-ID verbindet den Satz mit Zeiterfassung und Projektkalkulation. Über **Daten abgreifen** lassen sich produktive Jahresstunden und Jahreslöhne mit editierbaren Kostenstellenschlüsseln verteilen.

6. **[Büro](office.md)** bündelt offene Belege und Aufträge und zeigt geplante sowie tatsächlich erfasste Zahlungsflüsse.

## Konfiguration

Unter **Firmeneinstellungen → Advanced → Management** werden Reihenfolge und Bezeichnung der Boardspalten sowie die verfügbaren Zieltypen und Einheiten gepflegt. Diese Konfiguration liegt in `settings-company.json`. Bereits angelegte Jahresziele speichern Bezeichnung und Einheit als historische Momentaufnahme.

Die Unternehmenstätigkeiten und die tagesgenaue Arbeitswoche werden weiterhin im Reiter **Unternehmen** gepflegt. Arbeitsbeginn, Arbeitsende und Pausen sind je Wochentag unabhängig. Wiederkehrende Regeln wie „jeder zweite Freitag frei“ wirken direkt auf Kapazität, Urlaub und Mitarbeiter-Zeiterfassung. Arbeitsblöcke abzüglich der tagesgültigen Pausen bestimmen den Urlaubsverbrauch; ein kurzer oder teilweise abwesender Tag wird deshalb nur mit seinen fehlenden Stunden belastet.

## Projektstatus

`Project.status` behält die allgemeinen Werte `active`, `inactive` und den Archivzustand. Der interne Management-Status ist ein separater Datensatz. Dadurch kann ein aktives Projekt beispielsweise gleichzeitig im Management-Status „Fertigung“ stehen, ohne dass Projektberechtigungen oder Archivierung verändert werden.

## Kalkulationsprinzip

Allgemeine Jahreskosten umfassen Raum/Energie, Verwaltung/Vertrieb, Versicherungen, Fahrzeuge, Abschreibungen, Finanzierung sowie kalkulatorischen Unternehmerlohn, kalkulatorische Zinsen und Wagnis. Sie werden nach produktiven Stunden auf Tätigkeiten verteilt.

Je Tätigkeit werden produktive Jahresstunden, Personalkosten inklusive Arbeitgeberanteilen, sonstige direkte Kosten, Maschinenjahreskosten, Maschinenstunden und der typische Maschinen-Nutzungsanteil erfasst. Daraus entstehen:

Im Dialog **Daten abgreifen** kommen die vorgeschlagenen Schlüssel je Mitarbeiter aus den erfassten Vorjahresstunden. Liegen dafür keine Stunden vor, dienen die erfassten Stunden des Planungsjahres als Vorschlag. Die Jahresstunden werden mit der produktiven Zeit aus der Mitarbeiterauslastung des Planungsjahres vorbelegt. Wenn dort noch keine produktive Zeit erfasst ist, dient die produktive Vorjahreszeit als Vorschlag. Jahresstunden und Prozentwerte lassen sich manuell korrigieren. Je Mitarbeiter ergeben die Schlüssel für die aktive Verteilung zusammen 100 %. Der Gemeinkostenschlüssel ergibt sich aus dem produktiven Stundenanteil der Kostenstelle nach Übernahme. Mit dem Stundensatz werden auch die zuletzt übernommenen Verteilungsschlüssel gespeichert.

Maschinenstunden und der prozentuale Anteil an den produktiven Stunden werden aus der jeweils zuletzt bearbeiteten Eingabe berechnet. Der reine Maschinenstundensatz und sein gewichteter Beitrag je produktiver Stunde stehen getrennt im Ergebnis.

- Basisstundensatz = Personal + direkte Kosten + Gemeinkostenanteil, geteilt durch produktive Stunden
- Maschinenstundensatz = Maschinenjahreskosten, geteilt durch Maschinenstunden
- Selbstkostensatz = Basisstundensatz + anteiliger Maschinenstundensatz
- Verkaufssatz = Selbstkostensatz plus Gewinn-/Sicherheitsaufschlag
