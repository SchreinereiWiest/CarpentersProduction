# Carpenters Shop-Assistent für Firefox

## Einrichten

1. In Firefox `about:debugging#/runtime/this-firefox` öffnen und über **Temporäres Add-on laden** das [Manifest](manifest.json) auswählen.
2. In CarpentersProduction den **Einkauf** (`/Purchasing`) öffnen. Das Add-on-Symbol oder `Alt+Shift+H` öffnet die Sidebar.
3. Unter **Einstellungen → Integrationen → Shop-Importe & Anbindungen** eine HTTPS-Shopadresse und bei Bedarf weitere Domains eintragen. Das kann etwa die B2B-Adresse oder ein CAD-Portal sein. Die Erkennung verwendet diese Adressen unabhängig vom Preisimportverfahren.

Die Entwicklungsumgebung unter `http://av.localhost` verbindet sich auch beim Wechsel über das Carpenters-Menü zum Einkauf. Nach einem Add-on-Update das Add-on und den bereits offenen Carpenters-Tab neu laden. Den Einkauf für die Katalogsuche und Übernahme in einem eigenen Tab geöffnet lassen. Die Sidebar erkennt den Lieferanten anhand der aktiven externen Produktseite.

Für die Serverfunktion wird die Migration `20261228120000_shop_web_assistant` samt neu generiertem Prisma-Client benötigt. Firefox benötigt bei einem temporär geladenen Add-on nach dem Neustart einen erneuten Ladevorgang.

## Erfassen, prüfen und übertragen

- **Erfassen** liest die aktive Produktseite aus. Bei Häfele wird der spezialisierte Adapter verwendet. Andere Shops nutzen JSON-LD, Meta-Angaben und Produktbereiche. Bei unbekannter, geteilter oder unlesbarer Domain kann ein Lieferant manuell gewählt werden. Markierter Text lässt sich gezielt übernehmen.
- **Prüfliste** hält lokale Entwürfe und den Fortschritt von Katalogabrufen. **Mit CP abgleichen** zeigt vorhandene Werte. Ausgewählte Felder werden erst nach ausdrücklicher Freigabe und Übertragung gespeichert. Eine Vormerkung benötigt Bezeichnung, Artikelnummer und Lieferant. Für einen neuen bestellbaren Shopartikel ist zusätzlich ein bestätigter Nettopreis erforderlich. Bei einem Konflikt die aktuellen Werte erneut laden und abgleichen.
- **Katalog** durchsucht CP nach Artikelnummer, Name oder Lieferant. Der übernommene Artikel und seine Anhänge können direkt im CP-Shopeditor geöffnet werden.
- **Shop-Daten fetchen** im CP-Katalog startet die vorhandenen Preisabfragen. Der Häfele-Preisjob kann nach Einstellung automatisch übertragen. Bei anderen Firefox-Shops können gefundene Artikel in die feldweise Prüfung übernommen werden. Preisvorschläge für verknüpfte Lagerartikel werden im Abruf ausdrücklich ausgewählt.

Ein generischer Preis wird nur bei klarer Netto-Auszeichnung, EUR und einer erkannten Einheit vorausgefüllt. Brutto-, Staffel-, VPE- und unklare Angebote werden als Hinweise angezeigt. Der Assistent schätzt daraus keinen Nettopreis.

## Anhänge

**Anhänge** im Entwurf und das Firefox-Kontextmenü **Zu Carpenters-Artikel hinzufügen** sammeln Bilder, Datenblätter, Anleitungen, CAD-Dateien und Herstellerlinks. Für jeden Kandidaten kann eine Datei oder ein Link freigegeben werden. Ein Bild kann ausdrücklich als Artikelbild gesetzt werden. Der Download eines geschützten Anhangs nutzt die Sitzung der geöffneten Produktseite auf demselben Ursprung. Für CDNs, Portale mit Weiterleitung oder nicht eindeutig erkennbare Downloads den Link speichern oder die Datei nach dem Herunterladen direkt im CP-Shopeditor hinzufügen.

Carpenters speichert Dateiinhalte in der vorhandenen Dateiablage am Shopartikel. Links sind als solche gekennzeichnet. Die Grenzen liegen bei 5 MB für Bilder, 15 MB für PDF und 20 MB für CAD einschließlich geprüfter ZIP-Archive. Abgeschlossene Uploads werden anhand des Dateiinhalts erkannt und beim Wiederholen nicht erneut angelegt. Zugangsdaten, Anmeldecookies und URL-Parameter der Recherche bleiben in Firefox.

## Integration

- Die Verbindung und Entwürfe verwenden CP-Ursprung, Mandant und Benutzer als Schlüssel. Lokale Entwürfe bleiben im Firefox-Profil bis zu 90 Tage verfügbar. Vor einer ersten Verbindung erstellte Entwürfe lassen sich ausdrücklich in die aktuelle Sitzung übernehmen.
- Der Produktextraktor liefert Artikelnummer, Felder, Quellen, Vertrauensangaben und Preishinweise. Ein Anhangskandidat enthält Typ, URL und Dateiname. Der Download startet erst bei Freigabe.
- `/api/shop/assistant/v1` stellt Suche, Abgleich und feldweise Übernahme bereit. Der Server prüft Sitzung, Mandant, Berechtigung und Artikelrevision. Eine Freigabe-ID dient der Wiederholung und der Audit-Protokollierung.
- `/api/shop/articles/:id/attachments` ordnet Uploads und Links einem bestehenden Shopartikel zu. Der Server ruft keine Hersteller-URLs ab.
- Die Erweiterung nutzt `tabs`, `storage`, `scripting`, `activeTab` und `menus`. Die HTTPS-Hostberechtigung erlaubt den Zugriff auf Händler-Tabs. Die HTTP-Berechtigung gilt für den Einkauf auf `av.localhost`.

Tests für die Erweiterung laufen aus dem Projektverzeichnis mit `node --test Plugins/shop-firefox-extension/test/*.test.mjs`, sobald die Frontend-Abhängigkeiten installiert sind. Der Backend-Integrationstest verwendet ausschließlich eine ausdrücklich konfigurierte lokale Testdatenbank `shop_assistant_test`.
