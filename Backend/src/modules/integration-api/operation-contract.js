const delegated = ["delegated"];
export const management = ["admin", "manager"];
export const registry = (label, module, feature, dataClass, resource, input, fields, roles) => ({
  label, module, feature, dataClass, resource, input, fields, roles, modes: delegated
});
export const read = (path, ...args) => ({ method: "POST", path, risk: "read", ...registry(...args) });
export const write = (...args) => ({ risk: "approval", ...registry(...args) });
