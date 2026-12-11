import { normalizeExpose } from "./exposeConfig.js";

export const EXPOSE_PROFILES = {
  default: "Projektstandard",
  customer: "Kunden-Exposé",
  production: "Fertigungsmappe",
  cutting: "Zuschnitt/CNC"
};

const presets = {
  customer: {
    sections: { cabinets: false, partsList: false, cnc: false, nesting: false },
    cover: { subtitle: "Gestaltung, Ansichten und Materialien" },
    visualTemplate: "full-bleed", materialSummary: true, cabinetDetail: "overview", printColor: "color"
  },
  production: {
    sections: { perspectives: false, measurement: false, nesting: false },
    cover: { subtitle: "Korpusblätter und Fertigungsunterlagen" },
    cabinetDetail: "detail", printColor: "mono", nestingStyle: "workshop"
  },
  cutting: {
    sections: { perspectives: false, measurement: false, cabinets: false },
    cover: { subtitle: "Teileliste, Schnittpläne und CNC-Programme" },
    cabinetDetail: "overview", printColor: "mono", nestingStyle: "compact", cncProgramsPerPage: 6
  }
};

export const getExposeProfileId = value =>
  Object.hasOwn(EXPOSE_PROFILES, value?.activePrintProfile) ? value.activePrintProfile : "default";

export function getExposeProfile(value, id = getExposeProfileId(value)) {
  const { activePrintProfile, printProfiles, ...defaultConfig } = value ?? {};
  if (!Object.hasOwn(presets, id)) return normalizeExpose(defaultConfig);
  const preset = presets[id];
  const saved = printProfiles?.[id] ?? {};
  return normalizeExpose({
    ...preset, ...saved, profileId: id,
    cover: { eyebrow: EXPOSE_PROFILES[id].toUpperCase(), ...preset.cover, ...saved.cover },
    sections: { ...preset.sections, ...saved.sections }
  });
}

export function saveExposeProfile(value, id, configuration) {
  if (id === "default") {
    return { ...normalizeExpose(configuration), activePrintProfile: getExposeProfileId(value), printProfiles: value?.printProfiles ?? {} };
  }
  return {
    ...value,
    printProfiles: { ...value?.printProfiles, [id]: normalizeExpose(configuration) }
  };
}

export function resetExposeProfile(value, id) {
  const printProfiles = { ...value?.printProfiles };
  delete printProfiles[id];
  return { ...value, printProfiles };
}
