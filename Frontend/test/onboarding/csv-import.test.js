import { readUtf8Csv } from "../../src/shared/csv/csvImport.js";
import { describe, expect, it } from "vitest";
import { inferColumn, parseDelimitedText } from "../../src/features/onboarding/csvImport.js";

describe("Einrichtungs-CSV-Import", () => {
  it("liest deutsche Semikolon-CSV inklusive maskierter Anführungszeichen", () => {
    const result = parseDelimitedText('Kundennummer;Firma;Notiz\r\n1001;"Wiest; Möbel";"Sagt ""Hallo"""\r\n');
    expect(result.delimiter).toBe(";");
    expect(result.rows).toEqual([{ Kundennummer: "1001", Firma: "Wiest; Möbel", Notiz: 'Sagt "Hallo"' }]);
  });

  it("erkennt Komma-CSV und ordnet verbreitete Spaltennamen zu", () => {
    const result = parseDelimitedText("Artikelname,SKU,Preis\nTopfband,TB-01,4.95\n");
    expect(result.delimiter).toBe(",");
    expect(inferColumn(result.headers, ["name", "artikelname"])).toBe("Artikelname");
    expect(inferColumn(result.headers, ["artikelnummer", "sku"])).toBe("SKU");
  });

  it("bewahrt führende Nullen und meldet echte Zeilennummern nach umgebrochenen Zitaten", () => {
    const result = parseDelimitedText('\uFEFFFirma,PLZ,Notiz\r\n"Müller, Süd",01234,"Zeile 1\r\nZeile 2"\r\n\r\n,,\r\nMeier,98765,Ende', {
      strict: true, maxRows: 1000
    });
    expect(result.rows[0]).toEqual({ Firma: "Müller, Süd", PLZ: "01234", Notiz: "Zeile 1\r\nZeile 2" });
    expect(result.rows[1]).toEqual({ Firma: "", PLZ: "", Notiz: "" });
    expect(result.lineNumbers).toEqual([2, 5, 6]);
  });

  it("akzeptiert 1.000 Zeilen und weist leere, zu große und uneindeutige Dateien zurück", () => {
    const options = { strict: true, maxRows: 1000 };
    const rows = Array.from({ length: 1000 }, (_, index) => `Firma ${index};01234`).join("\n");
    expect(parseDelimitedText(`Firma;PLZ\n${rows}`, options).rows).toHaveLength(1000);
    expect(() => parseDelimitedText(`Firma;PLZ\n${rows}\nMehr;01234`, options)).toThrow("1.000");
    expect(() => parseDelimitedText("Firma;PLZ\n", options)).toThrow("keine Datenzeilen");
    expect(() => parseDelimitedText("Firma;Firma\nMüller;Meier", options)).toThrow("doppelte Spaltenüberschriften");
    expect(() => parseDelimitedText("Firma;PLZ\nMüller;01234;Unerwartet", options)).toThrow("Zeile 2");
  });

  it("erkennt eine abweichende Kodierung ohne Ersatzzeichen einzusetzen", async () => {
    const file = { arrayBuffer: async () => Uint8Array.of(0x4d, 0xfc, 0x6c, 0x6c, 0x65, 0x72).buffer };
    await expect(readUtf8Csv(file)).rejects.toThrow("UTF-8");
    const utf8 = new TextEncoder().encode("\uFEFFMüller");
    await expect(readUtf8Csv({ arrayBuffer: async () => utf8.buffer })).resolves.toBe("Müller");
  });
});
