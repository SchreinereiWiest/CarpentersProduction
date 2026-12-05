# Rollenabhängige Startseite

Die Route `/` ist eine modulare Arbeitsübersicht. Sichtbare Inhalte werden serverseitig nach Mandant, Lizenz und Membership-Rolle begrenzt; die persönliche Reihenfolge oder das Ausblenden eines Moduls erweitert keine Berechtigung.

| Rolle | Standardmodule |
|---|---|
| Mitarbeiter | zugewiesene Aufträge, eigene beziehungsweise projektbezogene Termine und kompakte Kalenderwoche |
| Manager | Mitarbeitermodule plus im DMS persönlich zur Bearbeitung freigegebene Dokumente |
| Administrator | Aufträge, alle Produktionstermine der Woche, freigegebene Shop-Einkäufe, offene Lieferungen mit verknüpfter Auftragsbestätigung und gefilterter DMS-Eingang |

**Meine Aufträge** zeigt offene Zuweisungen und Abschlussmeldungen. Über **+ Auftrag** öffnet sich derselbe Dialog wie in **Projekte** und **Management**. Die Auftragsliste unter der Projektliste bietet Suche, Bearbeiter- und Statusansichten.

Persönliche Aufträge sind standardmäßig privat. Ein Auftrag kann mehrere Bearbeiter, eine Frist und ein verknüpftes Projekt haben. Statuswechsel, Kommentare und Übergaben erscheinen in seinem Verlauf. Kommentare sind blau und Übergaben samt Notizen bernsteinfarben hinterlegt. In der Projektübersicht sehen Mitarbeitende die von ihnen erstellten oder ihnen zugewiesenen Aufträge. Administratoren sehen dort standardmäßig alle Teamaufträge und erreichen eigene private Aufträge über den persönlichen Filter.

## Personalisierung

Unter **Einstellungen → Benutzeroberfläche → Startseite** kann jeder Account seine verfügbaren Module ein-/ausblenden und deren Reihenfolge ändern. Die Auswahl liegt als JSON in `TenantMembership.preferences.home` und gilt damit nur für diese Firmenmitgliedschaft.

User und Manager können dort außerdem sämtliche Oberflächenbereiche – Aufmaßdarstellung, Bedienhilfen, Tastenkürzel und Fensterlayout – persönlich konfigurieren. Unter **Persönlicher Cache** verwalten sie Offline-Modus, Vorladen, Aufbewahrungsdauer und lokale Daten, ohne Zugriff auf Firmen-, Projekt-, Benutzer- oder Advanced-Einstellungen zu erhalten.

Administratoren konfigurieren im selben Reiter zusätzlich die firmenweiten Paperless-Tags beziehungsweise Dokumenttypen, die im Startseitenmodul **Dokumenteingang** erscheinen. Standardmäßig sind `Rechnung`, `Auftragsbestätigung` und `Angebot` aktiv.

## Datenfluss

`GET /api/dashboard` liefert einen kompakten, bereits rollenbezogenen Snapshot für die aktuelle Kalenderwoche. Die Terminmodule zeigen dieselbe Sichtbarkeit wie der Firmenkalender: firmenweit sichtbare Termine sowie die eigenen privaten Termine. Projekte und Termine kommen aus PostgreSQL. Freigegebene Projektbeschaffungen werden aus den bestehenden `procurement.json`-Dateien gelesen; offene Lieferungen werden nur gezeigt, wenn das Projekt eine im DMS verknüpfte Auftragsbestätigung besitzt.

Die Auftragsdaten kommen über `/api/work-assignments`. Bei einem Beleg oder einem Paperless-Dokument öffnet die Aktion zur Bearbeiterzuweisung seinen Auftrag. Paperless-Aufträge können an Mitglieder mit Verwaltungsrolle vergeben werden. Bei kaufmännischen Belegen berechtigt die aktive Zuweisung zum betroffenen Beleg. Das optionale Verknüpfen eines Projekts erweitert die Projektberechtigung nicht.
