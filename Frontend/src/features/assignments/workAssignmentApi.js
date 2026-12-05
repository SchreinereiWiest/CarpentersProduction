import axios from "axios";

const endpoint = "/api/work-assignments";

export const assignmentStatuses = {
  open: "Offen",
  in_progress: "In Arbeit",
  blocked: "Blockiert",
  completed: "Erledigt",
  cancelled: "Zurückgezogen"
};

export const loadAssignments = (params, signal) =>
  axios.get(endpoint, { params, signal }).then(response => response.data);
export const loadAssignment = (id, signal) =>
  axios.get(`${endpoint}/${id}`, { signal }).then(response => response.data.assignment);
export const loadAssignmentOptions = signal =>
  axios.get(`${endpoint}/options`, { signal }).then(response => response.data);
export const saveAssignment = data =>
  axios.post(endpoint, data).then(response => response.data.assignment);
export const updateAssignment = (id, data) =>
  axios.patch(`${endpoint}/${id}`, data).then(response => response.data.assignment);

export const assignmentError = (error, fallback) => error.response?.data?.message || fallback;
export const assignmentDueDate = date => date
  ? new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(date))
  : null;
