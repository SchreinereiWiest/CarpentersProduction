function detectDelimiter(text) {
  let quoted = false;
  let commas = 0;
  let semicolons = 0;
  for (const character of text.trimStart()) {
    if (character === '"') quoted = !quoted;
    else if (!quoted) {
      if (character === "\n" || character === "\r") break;
      if (character === ",") commas += 1;
      if (character === ";") semicolons += 1;
    }
  }
  return semicolons >= commas ? ";" : ",";
}

export function parseDelimitedText(input, { strict = false, maxRows = Infinity } = {}) {
  const text = String(input || "").replace(/^\uFEFF/, "");
  const delimiter = detectDelimiter(text);
  const records = [];
  let row = [];
  let cell = "";
  let state = "unquoted";
  let line = 1;
  let startLine = 1;
  let rowHasQuotes = false;

  function endCell() {
    row.push(cell.trim());
    cell = "";
    state = "unquoted";
  }

  function endRecord() {
    endCell();
    if (row.some(Boolean) || (strict && records.length > 0 && (row.length > 1 || rowHasQuotes))) {
      if (records.length > maxRows) {
        throw new Error(`Pro Import sind höchstens ${maxRows.toLocaleString("de-DE")} Kontakte möglich.`);
      }
      records.push({ values: row, line: startLine });
    }
    row = [];
    rowHasQuotes = false;
    startLine = line + 1;
  }

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    const newline = character === "\n" || character === "\r";
    const crlf = character === "\r" && text[index + 1] === "\n";
    if (state === "quoted") {
      if (character === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else state = "closed";
      } else {
        cell += crlf ? "\r\n" : character;
        if (newline) line += 1;
        if (crlf) index += 1;
      }
    } else if (newline) {
      endRecord();
      line += 1;
      if (crlf) index += 1;
    } else if (character === delimiter) {
      endCell();
    } else if (character === '"') {
      if (strict && (state === "closed" || cell.trim())) throw new Error(`Ungültiges Anführungszeichen in Zeile ${line}.`);
      rowHasQuotes = true;
      state = "quoted";
    } else {
      if (strict && state === "closed" && character.trim()) {
        throw new Error(`Unerwarteter Text nach dem schließenden Anführungszeichen in Zeile ${line}.`);
      }
      cell += character;
    }
  }
  if (strict && state === "quoted") throw new Error(`Ein Anführungszeichen in Zeile ${startLine} wurde nicht geschlossen.`);
  endRecord();
  if (records.length < 2) throw new Error("Die Datei enthält keine Datenzeilen.");
  const [header, ...data] = records;
  const headers = header.values.map((value, index) => value || `Spalte ${index + 1}`);

  if (strict) {
    if (new Set(headers).size !== headers.length) throw new Error("Die CSV enthält doppelte Spaltenüberschriften. Bitte benenne die Spalten eindeutig.");
    const extraFields = data.find(record => record.values.slice(headers.length).some(Boolean));
    if (extraFields) throw new Error(`Zeile ${extraFields.line} enthält mehr Werte als Spaltenüberschriften.`);
  }

  return {
    delimiter,
    headers,
    rows: data.map(({ values }) => Object.fromEntries(headers.map((name, index) => [name, values[index] || ""]))),
    lineNumbers: data.map(record => record.line)
  };
}

const normalized = value => String(value || "")
  .toLocaleLowerCase("de-DE")
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "")
  .replace(/[^a-z0-9]/g, "");

export function inferColumn(headers, aliases) {
  const choices = aliases.map(normalized);
  return headers.find(header => choices.includes(normalized(header))) || "";
}

export const mappedValue = (row, mapping, key) => mapping[key] ? row[mapping[key]] || "" : "";

export async function readUtf8Csv(file) {
  const bytes = typeof file.arrayBuffer === "function" ? await file.arrayBuffer() : await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Die CSV-Datei konnte nicht gelesen werden."));
    reader.readAsArrayBuffer(file);
  });
  const encodingError = "Die Datei ist keine UTF-8-CSV. Bitte exportiere sie als CSV UTF-8 und wähle sie erneut aus.";
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(encodingError);
  }
  if (text.includes("\u0000")) throw new Error(encodingError);
  return text;
}
