import { useState } from "react";
import { useUnsavedEditorWarning } from "../../shared/workspace/editor-history.js";

export function useSettingsDraft(values, { pending = false, extraDirty = false } = {}) {
  const [saved, markSaved] = useState(values);
  const dirty = values.some((value, index) => !Object.is(value, saved[index])) || extraDirty;
  useUnsavedEditorWarning(dirty || pending, { guardHistory: true });
  return { dirty, saved, markSaved };
}
