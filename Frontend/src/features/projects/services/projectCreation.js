import axios from "axios";
import { createLocalProject } from "../../../shared/offline/local-projects.js";

export async function createProjectRecord({ customerId, title = "Neues Projekt", description = "", projectId }) {
    if (!customerId) {
        const project = await createLocalProject({ id: projectId, title, description });
        return project.id;
    }

    const { data } = await axios.post("/api/projects/new", {
        ...(projectId && { id: projectId }), customerId, title, description
    }, { withCredentials: true });
    return data.id;
}
