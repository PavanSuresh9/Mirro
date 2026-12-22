import { api, setAuthToken } from "./api";

export interface BoardObject {
  id: string;
  type: "sticky" | "rect" | "ellipse" | "text" | "connector" | "frame";
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
}

export interface EvalSession {
  board_id: string;
  owner_token: string;
  editor_token: string;
  commenter_token: string;
  viewer_token: string;
}

export async function createSession(): Promise<EvalSession> {
  const response = await api.post("/eval/session");
  return response.data;
}

export async function getBoardObjects(
  boardId: string,
  token: string
): Promise<BoardObject[]> {
  setAuthToken(token);

  const response = await api.get(`/boards/${boardId}/objects`);
  return response.data.objects;
}

export async function createBoardObject(
  boardId: string,
  token: string,
  object: Omit<BoardObject, "id">
) {
  setAuthToken(token);

  const response = await api.post(
    `/boards/${boardId}/objects`,
    object
  );

  return response.data;
}

export async function updateBoardObject(
  boardId: string,
  token: string,
  objectId: string,
  updates: Partial<BoardObject>
) {
  setAuthToken(token);

  const response = await api.patch(
    `/boards/${boardId}/objects/${objectId}`,
    updates
  );

  return response.data;
}