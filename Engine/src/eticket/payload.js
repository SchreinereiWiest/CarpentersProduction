const value = input => String(input ?? "").trim();

export function createPartCodePayload({ projectId, praxisId, pid, instanceId, scanBaseUrl, baseUrl }) {
  const project = value(projectId);
  const praxis = value(praxisId);
  const part = value(pid);
  if ((!project && !praxis) || !part) throw new Error("Eticket benötigt eine Projekt- oder Vorgangs-ID und eine PID.");

  const webBase = value(scanBaseUrl ?? baseUrl);
  if (webBase) {
    try {
      const origin = new URL(webBase);
      if (["http:", "https:"].includes(origin.protocol)) {
        const path = praxis ? `/Fertigung/Praxis/${encodeURIComponent(praxis)}` : `/Projects/Cnc/${encodeURIComponent(project)}`;
        const target = new URL(path, origin.origin);
        if (praxis) target.searchParams.set("mode", "cut");
        target.searchParams.set("pid", part);
        if (value(instanceId)) target.searchParams.set("instance", value(instanceId));
        return target.toString();
      }
    } catch {
      // Ungültige oder nicht-webfähige Basis fällt auf das Scanner-Protokoll zurück.
    }
  }

  const query = new URLSearchParams(praxis ? { job: praxis, pid: part } : { project, pid: part });
  if (value(instanceId)) query.set("instance", value(instanceId));
  return `carpenters://${praxis ? "praxis" : "part"}/v1?${query.toString()}`;
}

export function parsePartCodePayload(payload) {
  const parsed = new URL(value(payload));
  const native = parsed.protocol === "carpenters:" && parsed.pathname === "/v1";
  const web = ["http:", "https:"].includes(parsed.protocol);
  const webProject = web && parsed.pathname.match(/^\/Projects\/Cnc\/([^/]+)\/?$/i);
  const webPraxis = web && parsed.pathname.match(/^\/Fertigung\/Praxis\/([^/]+)\/?$/i);
  const projectId = native && parsed.hostname === "part" ? value(parsed.searchParams.get("project"))
    : webProject ? decodeURIComponent(webProject[1]) : "";
  const praxisId = native && parsed.hostname === "praxis" ? value(parsed.searchParams.get("job"))
    : webPraxis ? decodeURIComponent(webPraxis[1]) : "";
  const pid = value(parsed.searchParams.get("pid"));
  if ((!projectId && !praxisId) || !pid) throw new Error("Eticket-Code enthält keine gültige Projekt- oder Vorgangs-ID und PID.");
  return {
    version: 1,
    ...(praxisId ? { praxisId } : { projectId }),
    pid,
    instanceId: value(parsed.searchParams.get("instance")) || null
  };
}

export function normalizeEticketData(value = {}) {
  const short = (input, max = 100) => String(input ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, max);
  const data = {
    projectId: short(value.projectId, 100),
    ...(value.praxisId && {
      praxisId: short(value.praxisId, 100),
      praxisRevision: value.praxisRevision,
      displayPid: short(value.displayPid, 20)
    }),
    pid: short(value.pid, 100),
    instanceId: short(value.instanceId, 100),
    project: short(value.project, 100),
    customer: short(value.customer, 100),
    partName: short(value.partName, 100),
    cabinet: short(value.cabinet, 100),
    dimensions: short(value.dimensions, 80),
    material: short(value.material, 100),
    edges: short(value.edges, 140),
    cncProgram: short(value.cncProgram, 100),
    scanBaseUrl: short(value.scanBaseUrl, 300),
    productionPath: value.productionPath === "1d" ? "1d" : "2d"
  };
  data.code = createPartCodePayload(data);
  return data;
}

const LABELS = {
  pid: "PID",
  project: "Projekt",
  customer: "Kunde",
  partName: "Bauteil",
  cabinet: "Korpus",
  dimensions: "Maße",
  material: "Material",
  edges: "Kanten",
  cncProgram: "CNC",
  instance: "Instanz"
};

export function getEticketInformationRows(data, settings) {
  return settings.fieldOrder.flatMap(key => {
    if (!settings.information[key]) return [];
    const dataKey = key === "instance" ? "instanceId" : key;
    const shown = key === "pid" && data.praxisId ? (data.displayPid || data.pid) : data[dataKey];
    const content = String(shown ?? "").trim();
    return content ? [{ key, label: key === "project" && data.praxisId ? "Vorgang" : LABELS[key], value: content }] : [];
  });
}
