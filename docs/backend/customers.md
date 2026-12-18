# Kunden

## Kundenanlage und Bearbeitung

`POST /api/customers/new` und `POST /api/customers/update/:id` benötigen
das Modul CRM und die Rolle Admin oder Manager. Bei manueller Anlage ist
`lastName` Pflicht. Leerzeichen an den Namensrändern werden entfernt.
`firstName` kann fehlen. Altdatensätze ohne Nachnamen bleiben bearbeitbar.
Ein vorhandener Nachname darf beim Bearbeiten nicht geleert werden.

| Kundendaten | Adressdaten |
|---|---|
| `firstName`, `lastName`, `companyName`, `name2` | `street`, `houseNumber` |
| `salutation` (`herr`, `frau`, `neutral`), `academicTitle` | `postalCode`, `city`, `country` |
| `email`, `phoneMobile`, `phoneLandline`, `preferredContact` | `floor`, `elevatorAvailable`, `parkingInfo` |
| `newsletterOptIn`, `customerRating`, `source`, `notes` | |

Neue Kontakte erhalten Status `active` und ohne aktive Zustimmung
`newsletterOptIn=false`. Bei einem Wechsel auf `true` setzt der Server
`newsletterOptInAt`. Bei Abmeldung wird das Datum gelöscht. Fehlende
Update-Felder ändern den gespeicherten Wert nicht.

Die Anlage speichert eine ausgefüllte Erstanschrift und setzt sie als
Postadresse, wenn Straße, PLZ und Ort vorhanden sind. Mit
`useFirstAddressAsPostal: false` kann diese Auswahl abgewählt werden.
Beim Bearbeiten bestimmt `addressId` die Anschrift, die aktualisiert wird.
`preferredPostalAddressId` ändert die getrennte Postadress-Auswahl.
Beide IDs müssen auf eine aktive Adresse desselben Kunden und Mandanten
verweisen. `preferredPostalAddressId: null` hebt die Auswahl auf.
Beim Löschen oder Verschieben der Adresse setzt die Datenbank die Referenz
zurück. Die Anlage liefert `201`, die Bearbeitung `200` mit Kunde und
Adressen. Fachliche Eingabefehler liefern `400` mit `message` und gegebenenfalls
`field`.

## Kundenliste, Einzelansicht und Suche

`GET /api/customers/all?page=N` liefert bis zu 20 Kontakte pro Seite. Die
Sortierung erfolgt nach Nachname und Vorname innerhalb der Statusgruppe.
`GET /api/customers/get/:id` liefert den Kontakt einschließlich aktiver
Adressen. Eine unbekannte ID liefert `200` mit `customer: null`.

`GET /api/customers/search?search=TEXT` benötigt die Arbeitsvorbereitung
und liefert bis zu 15 Treffer. Admins und Manager können auch nach Firma und
`name2` suchen. Anwender mit der Rolle `user` erhalten ID, Vorname und Nachname.

## Direkter Dokumentupload

Unter **Dokumente & Belege** stehen Carpenters (Garage/S3) und Paperless zur
Auswahl. Beide Ziele akzeptieren Dateien bis 50 MB. Paperless unterstützt PDF
und JPEG. Eine optionale zusätzliche Projektzuordnung steht für Paperless
zur Verfügung und wird gegen den geöffneten Kunden geprüft.

- Carpenters verwendet `POST /api/files/upload?entity=customer` mit
  `entity=customer`, `entityId`, `file` und optional `fileName`. Eine
  `requestId` liefert bei einem wiederholten Request denselben Dateieintrag.
- Paperless verwendet `POST /api/paperless/upload?customerId=<id>` mit
  `document`, `requestId` und optional `title` und `projectId`. Der
  Server verlangt zusätzlich das Modul Unternehmensführung. Der Upload
  ist abgeschlossen, wenn er den Status `linked` erreicht.
- `GET /api/paperless/customer-uploads/:customerId` liefert die gespeicherten
  Aufgaben. Der Paperless-Sync-Worker verfolgt Task-IDs auch ohne geöffneten
  Browser. `POST /api/paperless/customer-uploads/:customerId/:id/retry`
  wiederholt eine fehlgeschlagene Zuordnung anhand der bereits bekannten
  Dokument-ID.
- Unterbricht sich die Verbindung zu Paperless, bevor eine Task-ID ankommt,
  zeigt Carpenters den unbestätigten Eingang an und hält weitere Uploads
  derselben Datei für diesen Kunden zurück. Ein vorhandener Beleg kann
  in der Paperless-Verwaltung geprüft und dem Kunden zugeordnet werden.

## CSV-Kontaktimport

Der Button **Kontakte importieren** öffnet den Import in der Kontaktliste.
Das Onboarding verwendet denselben Ablauf. Beide Einstiege benötigen die
Admin-Rolle und das CRM-Modul. CSV-Dateien verwenden UTF-8 und Komma oder
Semikolon. Je Import werden bis zu 1.000 Datenzeilen geprüft. Die
Spaltenzuordnung lässt sich nach der automatischen Erkennung ändern.

`POST /api/customers/import/preview` nimmt `customers` und optional
`lineNumbers` entgegen. Die Vorschau zeigt normalisierte Werte und je
Datenzeile den Status `new`, `duplicate` oder `invalid` mit Gründen.
Die Vorschau speichert keine Kontakte. `POST /api/customers/import`
prüft denselben Inhalt erneut und schreibt die gültigen neuen Kontakte
gemeinsam in einer Transaktion. Im Ergebnis sind `imported`, `skipped`,
`invalid`, `total` und die Zeilenstatus enthalten. Bei einer Wiederholung
desselben normalisierten Imports kennzeichnet `replayed` das bereits
vorhandene Ergebnis.

Dubletten werden innerhalb der Datei und gegen den Bestand desselben
Mandanten anhand der Kundennummer und der getrimmten, kleingeschriebenen
E-Mail-Adresse erkannt. Die Kundennummer bleibt eine Zeichenkette.
Firmenkontakte ohne Nachnamen sind zulässig. Eine Postadresse verweist
auf die beim Import angelegte Anschrift, sobald Straße, PLZ und Ort
vollständig sind. Die optionale Spalte **Als Postadresse verwenden**
(`useFirstAddressAsPostal`) erwartet Ja oder Nein. Eingehende Adress-IDs
und Angaben zur Newsletter-Einwilligung werden ausgelassen.

Benannte Zuordnungsprofile, mehrere Anschriften je Kontakt und der
Import nachgewiesener Newsletter-Einwilligungen sind Folgearbeiten.
Bei geänderten Dateien brauchen Kontakte eine Kundennummer oder E-Mail,
damit sie zuverlässig als Dubletten erkannt werden.

## Automatischer Kontaktverlauf per IMAP

Unter `Firmeneinstellungen → Advanced → Kontaktverlauf` kann ein Admin ein
IMAP-Postfach verbinden. Die Endpunkte liegen unter
`/api/contact-history` und benötigen die CRM-Lizenzfunktion sowie die
Admin-Rolle.

- `INBOX` und der automatisch über `\\Sent` beziehungsweise bekannte Namen
  erkannte Gesendet-Ordner werden über IMAPS/TLS auf Port 993 ausschließlich
  im Nur-Lese-Modus geöffnet. Beide Ordner besitzen einen getrennten
  UIDVALIDITY-/UID-Cursor.
- Absender-, Empfänger- und CC-Adressen werden normalisiert und mit der
  E-Mail-Adresse nicht gelöschter Kunden desselben Mandanten verglichen.
- Treffer werden als `Communication` mit `source = imap` dedupliziert und
  unveränderlich im CRM-Kontaktverlauf angezeigt.
- Nachrichten vom Kunden werden links, eigene Nachrichten an den Kunden rechts
  dargestellt. Der kompakte Verlauf scrollt innerhalb einer begrenzten Höhe;
  für große Historien steht ein durchscrollbares Vollbild-Modal zur Verfügung.
- Anhänge werden nur als Metadaten übernommen. Ist Paperless aktiv, erzeugt
  die Oberfläche eine Paperless-Suche nach dem Dateinamen; Binärdaten werden
  nicht doppelt im CRM gespeichert.
- Der Scheduler legt lediglich die Mandanten-ID in Valkey ab. Der separate
  `contact-history-worker` entschlüsselt das App-Passwort erst im
  Mandantenkontext und führt den Abruf aus.

Beim erstmaligen Abruf wird der konfigurierte Zeitraum (7 bis 365 Tage)
eingelesen. Danach begrenzen `UIDVALIDITY` und die letzte verarbeitete UID den
inkrementellen Abruf. Fehler führen zu einem exponentiell verlängerten
Wiederholungsintervall bis maximal 60 Minuten.

## Telefonverlauf per FreePBX / Asterisk

Unter demselben Einstellungsreiter kann ein Admin signierte Webhooks für
eingehende Asterisk-Anrufe aktivieren. Während des Klingelns erscheinen bekannte
Kunden global in einem Anruf-Modal; eine Statusleiste bleibt während des aktiven
Gesprächs auch beim View-Wechsel erreichbar. Sie liegt im normalen Seitenfluss
und verkleinert die Arbeitsfläche, statt Inhalte zu überdecken.

Nach dem Auflegen wird der Anruf zeitlich zwischen den E-Mails im CRM-Verlauf
einsortiert. Dauer und Rufnummer stammen aus dem Asterisk-Ereignis; der
Gesprächsinhalt kann anschließend manuell erfasst werden. Technischer Vertrag
und Einrichtung stehen unter [FreePBX-/Asterisk-Telefonintegration](freepbx.md).
