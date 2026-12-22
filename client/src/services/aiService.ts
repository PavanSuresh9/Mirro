import { api, setAuthToken } from "./api";

export interface StickyCluster {
  label: string;
  ideaIds: string[];
}

export interface DiagramNode {
  id: string;
  label: string;
}

export interface DiagramEdge {
  from: string;
  to: string;
  label?: string;
}

export interface GeneratedDiagram {
  title: string;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
}

export interface BoardActionItem {
  task: string;
  owner: string;
  priority: "High" | "Medium" | "Low";
}

export interface BoardSummary {
  summary: string;
  actionItems: BoardActionItem[];
}

export async function clusterStickyNotes(
  boardId: string,
  token: string,
  objectIds: string[]
): Promise<StickyCluster[]> {
  setAuthToken(token);

  const response = await api.post(
    `/boards/${boardId}/ai/cluster`,
    { objectIds }
  );

  return response.data.clusters;
}

export async function generateDiagram(
  boardId: string,
  token: string,
  description: string
): Promise<GeneratedDiagram> {
  setAuthToken(token);

  const response = await api.post(
    `/boards/${boardId}/ai/diagram`,
    { description }
  );

  return response.data.diagram;
}

export async function summarizeBoard(
  boardId: string,
  token: string
): Promise<BoardSummary> {
  setAuthToken(token);

  const response = await api.post(
    `/boards/${boardId}/ai/summary`
  );

  return {
    summary: response.data.summary,
    actionItems: response.data.actionItems,
  };
}