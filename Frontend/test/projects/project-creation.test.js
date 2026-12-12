import axios from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createProjectRecord } from '../../src/features/projects/services/projectCreation.js';
import { savePartListDraft } from '../../src/features/projects/part-list/partListDraft.js';
import { createUuid } from '../../src/shared/utils/uuid.js';
import { getProjectFile } from '../../src/shared/cache/project-cache.js';
import { getCachedProjectFile } from '../../src/shared/cache/project-indexed-db.js';
import {
  createLocalProject,
  deleteLocalProject,
  getLocalProject,
  markLocalProjectCreatedOnServer,
} from '../../src/shared/offline/local-projects.js';
import { promoteLocalProject } from '../../src/shared/projects/local-project-promotion.js';
const parts = [{
  PID: "root", Plattentyp: "KO", Objektname: "Testschrank", MID: "BOARD-19",
  Children: [{ PID: "sides", Plattentyp: "Seite", Objektname: "Seiten", Anzahl: 2, MID: "BOARD-19" }]
}];

const makeDraft = (overrides = {}) => ({
  id: createUuid(), title: "Testprojekt", description: "Frontend-Integrationstest",
  customer: { id: "customer-1" }, attachments: [], parts, ...overrides
});

vi.mock('axios', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
  },
}));

describe('Projektanlage im Frontend', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});

    axios.post.mockImplementation(async (path, body) => {
      if (path === '/api/projects/new') {
        return { data: { id: body.id ?? 'project-created' } };
      }

      if (path === '/api/files/upload') {
        return { data: { fileEntry: { id: 'uploaded-file' } } };
      }

      if (path.startsWith('/api/projects/generated/')) {
        return { data: { saved: true } };
      }

      throw new Error(`Unerwarteter POST: ${path}`);
    });
    axios.put.mockImplementation(async (path, body) => ({
      data: {
        id: path.split('/').pop(),
        ...body,
      },
    }));
    axios.get.mockImplementation(async (path) => {
      if (path.startsWith('/api/projects/get/')) {
        const id = path.split('/').pop();
        return {
          data: {
            project: {
              id,
              customerId: 'customer-1',
              title: 'Lokales Projekt',
              description: '',
              status: 'active',
              files: [],
            },
          },
        };
      }
      throw new Error(`Unerwarteter GET: ${path}`);
    });
  });

  it('legt das Projekt an, lädt Anhänge hoch und speichert Listen- und Korpusdaten', async () => {
    const attachment = new File(['binary'], 'planung.glb', { type: '' });
    const cabinets = [{ id: 'cabinet-1', name: 'Testschrank' }];

    const draft = makeDraft({ cabinets, attachments: [{ id: "file", file: attachment }] });
    const projectId = await savePartListDraft(draft, async () => {});
    expect(projectId).toBe(draft.id);

    expect(axios.post).toHaveBeenCalledWith(
      '/api/projects/new',
      {
        id: projectId,
        customerId: 'customer-1',
        title: 'Testprojekt',
        description: 'Frontend-Integrationstest',
      },
      { withCredentials: true },
    );

    const attachmentCall = axios.post.mock.calls.find(
      ([path]) => path === '/api/files/upload',
    );
    expect(attachmentCall).toBeDefined();
    expect(attachmentCall[1]).toBeInstanceOf(FormData);
    expect(attachmentCall[1].get('entityId')).toBe(projectId);
    expect(attachmentCall[1].get('customerId')).toBe('customer-1');
    expect(attachmentCall[1].get('mimeType')).toBe('model/gltf-binary');

    await vi.waitFor(() => {
      expect(axios.post).toHaveBeenCalledWith(
        `/api/projects/generated/${projectId}/list`,
        expect.any(Array),
        expect.objectContaining({ withCredentials: true }),
      );
      expect(axios.post).toHaveBeenCalledWith(
        `/api/projects/generated/${projectId}/cabinet`,
        cabinets,
        expect.objectContaining({ withCredentials: true }),
      );
    });

    const list = await getProjectFile({
      projectId,
      file: 'list.json',
      loadFromServer: {
        path: '/should-not-be-called',
        download: vi.fn(() => {
          throw new Error('Die frisch gespeicherte Liste muss aus dem Cache kommen.');
        }),
      },
    });

    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      Objektname: 'Testschrank',
      MID: 'BOARD-19',
    });
    expect(list[0].Children[0]).toMatchObject({
      Objektname: 'Seiten',
      Anzahl: 2,
      MID: 'BOARD-19',
    });
  });

  it("setzt nach einem Uploadfehler mit derselben Projekt-ID fort", async () => {
    const draft = makeDraft({ cabinets: [{ id: "cabinet-1" }] });
    const post = axios.post.getMockImplementation();
    axios.post.mockImplementation(async (path, body) => {
      if (path.endsWith("/list")) {
        const error = new Error("Backend error");
        error.response = { status: 500, data: {} };
        throw error;
      }
      return post(path, body);
    });

    let savedDraft = draft;
    const checkpoint = async next => { savedDraft = next; };
    await expect(savePartListDraft(draft, checkpoint)).rejects.toThrow();
    expect(savedDraft.projectId).toBe(draft.id);
    await expect(getCachedProjectFile({ projectId: draft.id, file: "list.json" })).resolves.toMatchObject({
      syncStatus: "error", data: parts
    });

    axios.post.mockImplementation(post);
    await expect(savePartListDraft(savedDraft, checkpoint)).resolves.toBe(draft.id);
    expect(axios.post.mock.calls.filter(([path]) => path === "/api/projects/new")).toHaveLength(1);
  });

  it('legt ein leeres Projekt ohne Listen- oder Korpusdatei an', async () => {
    const projectId = await createProjectRecord({
      customerId: 'customer-1',
      title: 'Neues Projekt',
    });

    expect(projectId).toBe('project-created');
    expect(axios.post).toHaveBeenCalledTimes(1);
    expect(axios.post).toHaveBeenCalledWith(
      '/api/projects/new',
      {
        customerId: 'customer-1',
        title: 'Neues Projekt',
        description: '',
      },
      { withCredentials: true },
    );
  });

  it('legt ein Projekt ohne Kunden vollständig lokal mit einer Frontend-ID an', async () => {
    const projectId = await createProjectRecord({
      title: 'Nur lokal',
      description: 'Noch keinem Kunden zugewiesen',
    });

    expect(projectId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(axios.post).not.toHaveBeenCalled();
    await expect(getLocalProject(projectId)).resolves.toMatchObject({
      id: projectId,
      title: 'Nur lokal',
      description: 'Noch keinem Kunden zugewiesen',
      customerId: null,
      localOnly: true,
    });
  });

  it('speichert Projektdaten ohne Kunden lokal und lädt sie nach der Zuweisung mit derselben ID hoch', async () => {
    const attachment = new File(['offline'], 'lokaler-plan.pdf', { type: 'application/pdf' });
    const draft = makeDraft({
      customer: null, title: "Lokales Projekt", description: "",
      cabinets: [{ id: "cabinet-local" }], attachments: [{ id: "local-file", file: attachment }]
    });
    const result = { projectId: await savePartListDraft(draft, async () => {}) };

    expect(axios.post).not.toHaveBeenCalled();
    await expect(getCachedProjectFile({
      projectId: result.projectId,
      file: 'list.json',
    })).resolves.toMatchObject({ syncStatus: 'local' });
    await expect(getLocalProject(result.projectId)).resolves.toMatchObject({
      files: [expect.objectContaining({
        fileName: 'lokaler-plan.pdf',
        localOnly: true,
      })],
    });
    await expect(getCachedProjectFile({
      projectId: result.projectId,
      file: 'cabinet.json',
    })).resolves.toMatchObject({ syncStatus: 'local' });
    const serverDownload = vi.fn();
    await expect(getProjectFile({
      projectId: result.projectId,
      file: 'list.json',
      loadFromServer: {
        path: `/api/projects/generated/${result.projectId}/list`,
        download: serverDownload,
      },
    })).resolves.toEqual(expect.any(Array));
    expect(serverDownload).not.toHaveBeenCalled();

    await promoteLocalProject({
      projectId: result.projectId,
      customerId: 'customer-1',
      title: 'Lokales Projekt',
      description: '',
      status: 'active',
    });

    expect(axios.post).toHaveBeenCalledWith(
      '/api/projects/new',
      expect.objectContaining({
        id: result.projectId,
        customerId: 'customer-1',
        status: 'inactive',
      }),
      { withCredentials: true },
    );
    expect(axios.post).toHaveBeenCalledWith(
      `/api/projects/generated/${result.projectId}/list`,
      expect.any(Array),
      expect.objectContaining({ withCredentials: true }),
    );
    expect(axios.post).toHaveBeenCalledWith(
      `/api/projects/generated/${result.projectId}/cabinet`,
      [{ id: 'cabinet-local' }],
      expect.objectContaining({ withCredentials: true }),
    );
    const attachmentCall = axios.post.mock.calls.find(
      ([path]) => path === '/api/files/upload',
    );
    expect(attachmentCall).toBeDefined();
    expect(attachmentCall[1]).toBeInstanceOf(FormData);
    expect(attachmentCall[1].get('entityId')).toBe(result.projectId);
    expect(attachmentCall[1].get('customerId')).toBe('customer-1');
    expect(axios.put).toHaveBeenCalledWith(
      `/api/projects/update/${result.projectId}`,
      expect.objectContaining({
        customerId: 'customer-1',
        status: 'inactive',
      }),
    );
    await expect(getLocalProject(result.projectId)).resolves.toBeNull();
  });

  it('bricht ab, wenn das Backend die lokale Projekt-ID nicht übernimmt', async () => {
    const localProjectId = await createProjectRecord({ title: 'Nur lokal' });
    axios.post.mockImplementationOnce(async () => ({
      data: { id: '11111111-1111-4111-8111-111111111111' },
    }));

    await expect(promoteLocalProject({
      projectId: localProjectId,
      customerId: 'customer-1',
      title: 'Nur lokal',
      description: '',
      status: 'active',
    })).rejects.toThrow('nicht mit der lokalen Projekt-ID');

    await expect(getLocalProject(localProjectId)).resolves.toMatchObject({
      id: localProjectId,
      localOnly: true,
    });
    expect(axios.post).toHaveBeenCalledTimes(1);
  });

  it('lädt ein temporäres Rundgangsprojekt niemals zum Server hoch', async () => {
    const project = await createLocalProject({
      title: 'Temporäres Rundgangsprojekt',
      status: 'active',
      temporary: true,
      temporaryPurpose: 'guided-tour',
    });

    await expect(promoteLocalProject({
      projectId: project.id,
      customerId: 'customer-1',
      title: project.title,
      description: project.description,
      status: project.status,
    })).rejects.toThrow('temporäres Rundgangsprojekt');
    expect(axios.post).not.toHaveBeenCalled();

    await deleteLocalProject(project.id);
  });

  it('legt einen lokal als erstellt markierten, aber serverseitig fehlenden Datensatz erneut an', async () => {
    const localProjectId = await createProjectRecord({ title: 'Wiederaufnahme' });
    await markLocalProjectCreatedOnServer(localProjectId);
    const notFound = new Error('Project not found');
    notFound.response = { status: 404, data: { message: 'Project not found' } };
    axios.put
      .mockRejectedValueOnce(notFound)
      .mockResolvedValueOnce({
        data: {
          id: localProjectId,
          customerId: 'customer-1',
          status: 'active',
        },
      });

    await expect(promoteLocalProject({
      projectId: localProjectId,
      customerId: 'customer-1',
      title: 'Wiederaufnahme',
      description: '',
      status: 'active',
    })).resolves.toMatchObject({
      id: localProjectId,
      localOnly: false,
    });

    expect(axios.post).toHaveBeenCalledWith(
      '/api/projects/new',
      expect.objectContaining({ id: localProjectId }),
      { withCredentials: true },
    );
    await expect(getLocalProject(localProjectId)).resolves.toBeNull();
  });
});
