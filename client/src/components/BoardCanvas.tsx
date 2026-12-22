
import { Fragment, useState, useRef, useEffect } from "react";
import type { MutableRefObject } from "react";
import {
  Stage,
  Layer,
  Arrow,
  Rect,
  Ellipse,
  Text,
  Transformer,
} from "react-konva";
import type Konva from "konva";
import {
  ArrowLeft,
  MousePointer2,
  StickyNote,
  Square,
  Circle,
  Type,
  Minus,
  Undo2,
  Redo2,
  ZoomIn,
  ZoomOut,
  Sparkles,
  Users,
  Trash2,
} from "lucide-react";

import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";

import { getBoardObjects } from "../services/boardService";
import { API_BASE_URL, COLLABORATION_URL } from "../services/api";

type ObjectType =
  | "sticky"
  | "rect"
  | "ellipse"
  | "text"
  | "connector"
  | "frame";

type ToolType = ObjectType | "select";
type BoardRole = "owner" | "editor" | "commenter" | "viewer";

type BoardObject = {
  id: string;
  type: ObjectType;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  fill: string;
};

type BoardCanvasProps = {
  boardId: string;
  token: string;
  role: BoardRole;
  onShare: () => void;
};

type Collaborator = {
  clientId: number;
  name: string;
  color: string;
  role?: string;
  cursor: { x: number; y: number } | null;
};

type AwarenessUser = {
  name: string;
  color: string;
  role: string;
};

type AwarenessState = {
  user?: AwarenessUser;
  cursor?: { x: number; y: number } | null;
};

type AICluster = {
  label: string;
  ideaIds: string[];
};

type AIDiagram = {
  title: string;
  nodes: { id: string; label: string }[];
  edges: { from: string; to: string; label?: string }[];
};

type AISummary = {
  summary: string;
  actionItems: {
    task: string;
    owner: string;
    priority: "High" | "Medium" | "Low";
  }[];
};

const COLLABORATOR_COLORS = [
  "#8B5CF6",
  "#0EA5E9",
  "#F59E0B",
  "#10B981",
  "#F43F5E",
  "#D946EF",
  "#84CC16",
  "#F97316",
];

function getObjectFill(type: ObjectType): string {
  if (type === "sticky") return "#fde68a";
  if (type === "frame") return "#27273a";
  return "#93c5fd";
}

function getCurrentUserIdentity(role: BoardRole): AwarenessUser {
  try {
    const saved = localStorage.getItem("mirro_account_session");

    if (saved) {
      const session = JSON.parse(saved) as {
        user?: {
          id?: string;
          email?: string;
          username?: string;
          display_name?: string;
        };
      };

      const user = session.user;
      const name =
        user?.display_name?.trim() ||
        user?.username?.trim() ||
        user?.email?.trim() ||
        "Mirro user";
      const identityKey = user?.id || user?.username || user?.email || name;
      let hash = 0;

      for (let index = 0; index < identityKey.length; index += 1) {
        hash = (hash * 31 + identityKey.charCodeAt(index)) >>> 0;
      }

      return {
        name,
        color: COLLABORATOR_COLORS[hash % COLLABORATOR_COLORS.length],
        role,
      };
    }
  } catch (error) {
    console.warn("Could not read Mirro account identity:", error);
  }

  return {
    name: "Guest",
    color: COLLABORATOR_COLORS[0],
    role,
  };
}

export default function BoardCanvas({
  boardId,
  token,
  role,
  onShare,
}: BoardCanvasProps) {
  const canEdit = role === "owner" || role === "editor";
  const currentUser = getCurrentUserIdentity(role);

  const [objects, setObjects] = useState<BoardObject[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tool, setTool] = useState<ToolType>("select");
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [connectionStatus, setConnectionStatus] = useState(
    "connecting"
  );
  const [collaborators, setCollaborators] = useState<Collaborator[]>([]);

  const stageRef = useRef<Konva.Stage>(null);
  const transformerRef = useRef<Konva.Transformer>(null);
  const shapeRefs = useRef<{ [key: string]: Konva.Node }>({});

  const yDocRef = useRef<Y.Doc | null>(null);
  const yProviderRef = useRef<WebsocketProvider | null>(null);
  const yObjectsMapRef = useRef<Y.Map<BoardObject> | null>(null);
  const lastCursorUpdateRef = useRef(0);

  const [history, setHistory] = useState<BoardObject[][]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);

  // AI FACILITATOR STATE
  const [showAIPanel, setShowAIPanel] = useState(false);
  const [aiMode, setAIMode] = useState<"summary" | "cluster" | "diagram">("summary");
  const [aiBusy, setAIBusy] = useState(false);
  const [aiError, setAIError] = useState("");
  const [aiNotice, setAINotice] = useState("");
  const [aiSummary, setAISummary] = useState<AISummary | null>(null);
  const [aiClusters, setAIClusters] = useState<AICluster[]>([]);
  const [aiDiagram, setAIDiagram] = useState<AIDiagram | null>(null);
  const [diagramPrompt, setDiagramPrompt] = useState("");
  const [selectedAIStickyIds, setSelectedAIStickyIds] = useState<string[]>([]);

  // CONNECT TO YJS, SHARE USER PRESENCE, AND LOAD SAVED OBJECTS
  useEffect(() => {
    let active = true;
    let hasLoaded = false;

    setLoading(true);
    setLoadError("");
    setConnectionStatus("connecting");
    setCollaborators([]);

    const yDoc = new Y.Doc();

    const provider = new WebsocketProvider(
      COLLABORATION_URL,
      boardId,
      yDoc,
      {
        params: { token },
      }
    );

    const yMap = yDoc.getMap<BoardObject>("objects");

    yDocRef.current = yDoc;
    yProviderRef.current = provider;
    yObjectsMapRef.current = yMap;

    // Publish this browser's identity through Yjs awareness.
    // Awareness is temporary presence data; it is not stored in the board.
    provider.awareness.setLocalStateField("user", currentUser);
    provider.awareness.setLocalStateField("cursor", null);

    const updateCollaborators = () => {
      if (!active) return;

      const nextCollaborators: Collaborator[] = [];

      provider.awareness.getStates().forEach((rawState, clientId) => {
        if (clientId === provider.awareness.clientID) return;

        const state = rawState as AwarenessState;
        if (!state.user?.name) return;

        const cursor = state.cursor;
        nextCollaborators.push({
          clientId,
          name: state.user.name,
          color: state.user.color || COLLABORATOR_COLORS[0],
          role: state.user.role,
          cursor:
            cursor &&
            Number.isFinite(cursor.x) &&
            Number.isFinite(cursor.y)
              ? { x: cursor.x, y: cursor.y }
              : null,
        });
      });

      nextCollaborators.sort((a, b) => a.name.localeCompare(b.name));

      setCollaborators((previous) => {
        if (JSON.stringify(previous) === JSON.stringify(nextCollaborators)) {
          return previous;
        }
        return nextCollaborators;
      });
    };

    provider.awareness.on("change", updateCollaborators);
    updateCollaborators();

    const syncCanvas = () => {
      if (!active) return;

      const currentObjects = Array.from(yMap.values());

      setObjects(
        currentObjects.map((obj) => ({
          ...obj,
          fill: obj.fill || getObjectFill(obj.type),
        }))
      );
    };

    yMap.observe(syncCanvas);

    const handleStatus = (event: { status: string }) => {
      if (!active) return;
      setConnectionStatus(event.status);
      console.log("Mirro collaboration status:", event.status);
    };

    provider.on("status", handleStatus);

    const handleSync = async (isSynced: boolean) => {
      if (!isSynced || hasLoaded || !active) return;

      hasLoaded = true;

      try {
        if (yMap.size === 0) {
          const savedObjects = await getBoardObjects(boardId, token);

          if (!active) return;

          if (yMap.size === 0 && savedObjects.length > 0) {
            yDoc.transact(() => {
              savedObjects.forEach((obj) => {
                const formatted: BoardObject = {
                  ...obj,
                  type: obj.type as ObjectType,
                  fill: getObjectFill(obj.type as ObjectType),
                };

                yMap.set(formatted.id, formatted);
              });
            });
          }
        }

        if (!active) return;

        syncCanvas();
        const initialSnapshot = Array.from(yMap.values()).map((obj) => ({
          ...obj,
          fill: obj.fill || getObjectFill(obj.type),
        }));
        setHistory([initialSnapshot]);
        setHistoryIndex(0);
        setLoading(false);

        console.log(
          "Mirro board synchronized:",
          yMap.size,
          "objects"
        );
      } catch (error) {
        console.error("Failed to load board:", error);

        if (active) {
          setLoadError("Unable to load board objects. Please refresh.");
          setLoading(false);
        }
      }
    };

    provider.on("sync", handleSync);

    return () => {
      active = false;

      yMap.unobserve(syncCanvas);
      provider.awareness.off("change", updateCollaborators);
      provider.off("status", handleStatus);
      provider.off("sync", handleSync);
      provider.destroy();
      yDoc.destroy();

      yDocRef.current = null;
      yProviderRef.current = null;
      yObjectsMapRef.current = null;
    };
  }, [boardId, token, currentUser.name, currentUser.color, currentUser.role]);

  // UPDATE TRANSFORMER WHEN SELECTION CHANGES
  useEffect(() => {
    const transformer = transformerRef.current;
    const selected = selectedId
      ? shapeRefs.current[selectedId]
      : null;

    if (transformer) {
      transformer.nodes(
        canEdit && selected ? [selected] : []
      );
      transformer.getLayer()?.batchDraw();
    }
  }, [selectedId, objects, canEdit]);

  // SAVE A COMPLETE SNAPSHOT SO AI APPLIED CHANGES CAN BE UNDONE/REDONE.
  const saveHistory = (next: BoardObject[]) => {
    const nextHistory = [
      ...history.slice(0, historyIndex + 1),
      next.map((obj) => ({ ...obj })),
    ];

    setHistory(nextHistory);
    setHistoryIndex(nextHistory.length - 1);
    setObjects(next);
  };

  // ADD OBJECT TO YJS
  const addObject = (type: ObjectType) => {
    if (!canEdit) return;

    const yMap = yObjectsMapRef.current;

    if (!yMap) {
      alert("Collaboration is not connected yet.");
      return;
    }

    const objectData: BoardObject = {
      id: crypto.randomUUID(),
      type,
      x: 150 + Math.random() * 100,
      y: 150 + Math.random() * 100,
      w: type === "sticky" ? 190 : 180,
      h: type === "sticky" ? 150 : 120,
      text:
        type === "sticky"
          ? "New idea..."
          : type === "text"
            ? "Double click to edit"
            : "",
      fill: getObjectFill(type),
    };

    const nextObjects = [...objects, objectData];

    saveHistory(nextObjects);
    yMap.set(objectData.id, objectData);

    setSelectedId(objectData.id);
    setTool("select");
  };

  // UPDATE OBJECT IN YJS
  const updateObject = (
    id: string,
    changes: Partial<BoardObject>
  ) => {
    if (!canEdit) return;

    const yMap = yObjectsMapRef.current;

    if (!yMap) return;

    const existing = yMap.get(id);
    if (!existing) return;

    const updated = {
      ...existing,
      ...changes,
    };

    yMap.set(id, updated);
  };

  // UNDO
  const undo = () => {
    if (!canEdit || historyIndex <= 0) return;

    const previous = history[historyIndex - 1];
    const yMap = yObjectsMapRef.current;
    if (!previous || !yMap) return;

    setHistoryIndex(historyIndex - 1);
    yDocRef.current?.transact(() => {
      yMap.clear();
      previous.forEach((obj) => yMap.set(obj.id, obj));
    });
    setSelectedId(null);
  };

  // REDO
  const redo = () => {
    if (!canEdit || historyIndex < 0 || historyIndex >= history.length - 1) return;

    const next = history[historyIndex + 1];
    const yMap = yObjectsMapRef.current;
    if (!next || !yMap) return;

    setHistoryIndex(historyIndex + 1);
    yDocRef.current?.transact(() => {
      yMap.clear();
      next.forEach((obj) => yMap.set(obj.id, obj));
    });
    setSelectedId(null);
  };

  // DELETE SELECTED OBJECT
  const deleteSelected = () => {
    if (!canEdit || !selectedId) return;

    const yMap = yObjectsMapRef.current;
    if (!yMap) return;

    const nextObjects = objects.filter(
      (obj) => obj.id !== selectedId
    );

    saveHistory(nextObjects);
    yMap.delete(selectedId);

    setSelectedId(null);
  };

  // ZOOM
  const zoom = (factor: number) => {
    const nextScale = Math.max(
      0.25,
      Math.min(2.5, scale * factor)
    );

    setScale(nextScale);
  };

  // CALL THE PROTECTED AI ENDPOINTS ON THE MIRRO SERVER.
  const callAI = async <T,>(feature: "summary" | "cluster" | "diagram", body?: unknown): Promise<T> => {
    const response = await fetch(
      `${API_BASE_URL}/boards/${boardId}/ai/${feature}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body ?? {}),
      }
    );

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `AI request failed (${response.status})`);
    }
    return data as T;
  };

  const runSummary = async () => {
    if (!canEdit || aiBusy) return;
    setAIBusy(true);
    setAIError("");
    setAINotice("");
    try {
      const result = await callAI<AISummary & { message?: string }>("summary");
      setAISummary(result);
      setAIMode("summary");
    } catch (error) {
      setAIError(error instanceof Error ? error.message : "Unable to summarize this board.");
    } finally {
      setAIBusy(false);
    }
  };

  const runClustering = async () => {
    if (!canEdit || aiBusy) return;
    if (selectedAIStickyIds.length < 2) {
      setAIError("Select at least two sticky notes to cluster.");
      return;
    }
    setAIBusy(true);
    setAIError("");
    setAINotice("");
    try {
      const result = await callAI<{ clusters: AICluster[]; message?: string }>(
        "cluster",
        { objectIds: selectedAIStickyIds.slice(0, 100) }
      );
      setAIClusters(result.clusters || []);
      setAIMode("cluster");
    } catch (error) {
      setAIError(error instanceof Error ? error.message : "Unable to cluster sticky notes.");
    } finally {
      setAIBusy(false);
    }
  };

  const runDiagram = async () => {
    if (!canEdit || aiBusy) return;
    if (diagramPrompt.trim().length < 10) {
      setAIError("Describe the process in at least 10 characters.");
      return;
    }
    setAIBusy(true);
    setAIError("");
    setAINotice("");
    try {
      const result = await callAI<{ diagram: AIDiagram; message?: string }>(
        "diagram",
        { description: diagramPrompt.trim() }
      );
      setAIDiagram(result.diagram);
      setAIMode("diagram");
    } catch (error) {
      setAIError(error instanceof Error ? error.message : "Unable to generate a diagram.");
    } finally {
      setAIBusy(false);
    }
  };

  // Apply AI-generated cluster positions to the shared Yjs document.
  const applyClustersToBoard = () => {
    if (!canEdit || aiClusters.length === 0) return;
    const yMap = yObjectsMapRef.current;
    const yDoc = yDocRef.current;
    if (!yMap || !yDoc) {
      setAIError("Collaboration is not connected yet.");
      return;
    }

    const nextById = new Map<string, BoardObject>(
      objects.map((obj) => [obj.id, { ...obj }] as const)
    );
    const additions: BoardObject[] = [];

    aiClusters.forEach((cluster, clusterIndex) => {
      const baseX = 120 + (clusterIndex % 2) * 520;
      const baseY = 130 + Math.floor(clusterIndex / 2) * 430;
      const frame: BoardObject = {
        id: crypto.randomUUID(),
        type: "frame",
        x: baseX,
        y: baseY,
        w: 390,
        h: 48,
        text: cluster.label,
        fill: "#27273a",
      };
      additions.push(frame);

      cluster.ideaIds.forEach((ideaId, ideaIndex) => {
        const existing = nextById.get(ideaId);
        if (!existing || existing.type !== "sticky") return;
        nextById.set(ideaId, {
          ...existing,
          x: baseX + (ideaIndex % 2) * 200,
          y: baseY + 65 + Math.floor(ideaIndex / 2) * 165,
        });
      });
    });

    const nextObjects = [
      ...Array.from(nextById.values()),
      ...additions,
    ];

    saveHistory(nextObjects);
    yDoc.transact(() => {
      nextObjects.forEach((obj) => yMap.set(obj.id, obj));
    });
    setAINotice("Clusters arranged on the shared board. Use Undo to revert this change.");
  };

  // Apply generated nodes and connectors directly to Yjs so all collaborators see them.
  const applyDiagramToBoard = () => {
    if (!canEdit || !aiDiagram || aiDiagram.nodes.length === 0) return;
    const yMap = yObjectsMapRef.current;
    const yDoc = yDocRef.current;
    if (!yMap || !yDoc) {
      setAIError("Collaboration is not connected yet.");
      return;
    }

    const nodeObjects: BoardObject[] = aiDiagram.nodes.map((node, index) => ({
      id: crypto.randomUUID(),
      type: "rect",
      x: 130 + (index % 3) * 260,
      y: 150 + Math.floor(index / 3) * 190,
      w: 190,
      h: 100,
      text: node.label,
      fill: "#dbeafe",
    }));
    const nodePositions = new Map<string, BoardObject>(
      aiDiagram.nodes.map((node, index) => [node.id, nodeObjects[index]] as const)
    );

    const connectors: BoardObject[] = aiDiagram.edges.flatMap((edge) => {
      const from = nodePositions.get(edge.from);
      const to = nodePositions.get(edge.to);
      if (!from || !to) return [];
      return [{
        id: crypto.randomUUID(),
        type: "connector",
        x: from.x + from.w / 2,
        y: from.y + from.h / 2,
        w: (to.x + to.w / 2) - (from.x + from.w / 2),
        h: (to.y + to.h / 2) - (from.y + from.h / 2),
        text: edge.label || "",
        fill: "#c4b5fd",
      }];
    });

    const nextObjects = [...objects, ...connectors, ...nodeObjects];
    saveHistory(nextObjects);
    yDoc.transact(() => {
      [...connectors, ...nodeObjects].forEach((obj) => yMap.set(obj.id, obj));
    });
    setAINotice("Diagram added to the shared board. Use Undo to revert this change.");
  };

  // PUBLISH THE LOCAL CURSOR LOCATION THROUGH YJS AWARENESS
  const updateLocalCursor = () => {
    const provider = yProviderRef.current;
    const stage = stageRef.current;

    if (!provider || !stage) return;

    const now = Date.now();
    if (now - lastCursorUpdateRef.current < 35) return;
    lastCursorUpdateRef.current = now;

    const pointer = stage.getPointerPosition();
    if (!pointer) return;

    const inverseTransform = stage.getAbsoluteTransform().copy();
    inverseTransform.invert();
    const worldPosition = inverseTransform.point(pointer);

    provider.awareness.setLocalStateField("cursor", {
      x: worldPosition.x,
      y: worldPosition.y,
    });
  };

  const clearLocalCursor = () => {
    const provider = yProviderRef.current;
    if (!provider) return;
    provider.awareness.setLocalStateField("cursor", null);
  };

  // MOUSE WHEEL ZOOM
  const handleWheel = (
    e: Konva.KonvaEventObject<WheelEvent>
  ) => {
    e.evt.preventDefault();

    const stage = stageRef.current;
    if (!stage) return;

    const oldScale = stage.scaleX();
    const pointer = stage.getPointerPosition();

    if (!pointer) return;

    const mousePoint = {
      x: (pointer.x - stage.x()) / oldScale,
      y: (pointer.y - stage.y()) / oldScale,
    };

    const direction = e.evt.deltaY > 0 ? -1 : 1;

    const nextScale = Math.max(
      0.25,
      Math.min(
        2.5,
        direction > 0
          ? oldScale * 1.08
          : oldScale / 1.08
      )
    );

    setScale(nextScale);

    setPosition({
      x: pointer.x - mousePoint.x * nextScale,
      y: pointer.y - mousePoint.y * nextScale,
    });
  };

  // CREATE OBJECT BY CLICKING CANVAS
  const handleStageClick = (
    e: Konva.KonvaEventObject<MouseEvent>
  ) => {
    if (e.target === e.target.getStage()) {
      setSelectedId(null);
    }

    if (!canEdit) return;

    if (
      tool !== "sticky" &&
      tool !== "rect" &&
      tool !== "ellipse"
    ) {
      return;
    }

    const stage = stageRef.current;
    if (!stage) return;

    const pointer = stage.getPointerPosition();
    if (!pointer) return;

    const x = (pointer.x - position.x) / scale;
    const y = (pointer.y - position.y) / scale;

    const type = tool;

    const yMap = yObjectsMapRef.current;
    if (!yMap) return;

    const newObject: BoardObject = {
      id: crypto.randomUUID(),
      type,
      x,
      y,
      w: type === "sticky" ? 190 : 160,
      h: type === "sticky" ? 150 : 120,
      text: type === "sticky" ? "New idea..." : "",
      fill: getObjectFill(type),
    };

    saveHistory([...objects, newObject]);
    yMap.set(newObject.id, newObject);

    setSelectedId(newObject.id);
    setTool("select");
  };

  const toolbarItems: {
    id: ToolType;
    icon: typeof MousePointer2;
    label: string;
  }[] = [
    { id: "select", icon: MousePointer2, label: "Select" },
    { id: "sticky", icon: StickyNote, label: "Sticky note" },
    { id: "rect", icon: Square, label: "Rectangle" },
    { id: "ellipse", icon: Circle, label: "Ellipse" },
    { id: "text", icon: Type, label: "Text" },
    { id: "connector", icon: Minus, label: "Connector" },
  ];

  const onlinePeople = [
    {
      id: "current-user",
      name: currentUser.name,
      color: currentUser.color,
    },
    ...collaborators.map((collaborator) => ({
      id: String(collaborator.clientId),
      name: collaborator.name,
      color: collaborator.color,
    })),
  ];

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#09090f] text-white">
        Loading your board...
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 bg-[#09090f] text-white">
        <p className="text-red-400">{loadError}</p>
        <button
          onClick={() => window.location.reload()}
          className="rounded-lg bg-violet-600 px-4 py-2"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-[#09090f] text-white overflow-hidden">
      {/* HEADER */}
      <header className="h-16 border-b border-white/10 flex items-center justify-between px-6 shrink-0">
        <div className="flex items-center gap-4">
          <button
            onClick={() => window.history.back()}
            className="text-gray-400 hover:text-white"
          >
            <ArrowLeft size={20} />
          </button>

          <div>
            <h2 className="font-semibold">Product Brainstorming</h2>
            <p className="text-xs text-gray-500">My Workspace / Board</p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="flex -space-x-2">
              {onlinePeople.slice(0, 5).map((person) => (
                <div
                  key={person.id}
                  title={person.name}
                  className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-[#09090f] text-xs font-semibold text-white"
                  style={{ backgroundColor: person.color }}
                >
                  {person.name.charAt(0).toUpperCase()}
                </div>
              ))}
            </div>

            <div className="hidden sm:block">
              <p className="text-xs font-medium text-gray-200">
                {connectionStatus === "connected"
                  ? `${onlinePeople.length} online`
                  : connectionStatus === "connecting"
                    ? "Connecting..."
                    : "Reconnecting..."}
              </p>
              <p className="text-[10px] capitalize text-gray-500">
                {currentUser.name} · {role}
              </p>
            </div>
          </div>

          <button
            onClick={onShare}
            disabled={role !== "owner"}
            title={role === "owner" ? "Share this board" : "Only the board owner can share this board"}
            className="flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Users size={16} /> Share
          </button>

          <button
            onClick={() => {
              setShowAIPanel((visible) => !visible);
              setAIError("");
              setAINotice("");
              setSelectedAIStickyIds(objects.filter((obj) => obj.type === "sticky").map((obj) => obj.id));
            }}
            disabled={!canEdit}
            title={canEdit ? "Open AI Facilitator" : "AI tools are available to owners and editors"}
            className="flex items-center gap-2 rounded-lg bg-violet-500/10 text-violet-300 px-4 py-2 text-sm hover:bg-violet-500/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Sparkles size={16} /> AI Facilitator
          </button>
        </div>
      </header>

      {/* TOOLBAR */}
      <div className="h-14 border-b border-white/10 flex items-center px-5 gap-2 shrink-0">
        {canEdit &&
          toolbarItems.map((item) => (
            <button
              key={item.id}
              title={item.label}
              onClick={() => {
                if (item.id === "text") {
                  addObject("text");
                } else {
                  setTool(item.id);
                }
              }}
              className={`p-2.5 rounded-lg transition ${
                tool === item.id
                  ? "bg-violet-600 text-white"
                  : "text-gray-400 hover:bg-white/10 hover:text-white"
              }`}
            >
              <item.icon size={18} />
            </button>
          ))}

        {canEdit && <div className="h-7 w-px bg-white/10 mx-2" />}

        {canEdit && (
          <button
            onClick={undo}
            className="p-2 text-gray-400 hover:text-white"
            title="Undo"
          >
            <Undo2 size={18} />
          </button>
        )}

        {canEdit && (
          <button
            onClick={redo}
            className="p-2 text-gray-400 hover:text-white"
            title="Redo"
          >
            <Redo2 size={18} />
          </button>
        )}

        {canEdit && (
          <button
            onClick={deleteSelected}
            disabled={!selectedId}
            title="Delete selected object"
            className="p-2 text-gray-400 hover:text-red-400 disabled:opacity-30"
          >
            <Trash2 size={18} />
          </button>
        )}

        <div className="ml-auto flex items-center gap-3">
          <button
            onClick={() => zoom(0.8)}
            className="text-gray-400 hover:text-white"
          >
            <ZoomOut size={18} />
          </button>

          <span className="text-xs text-gray-400">
            {Math.round(scale * 100)}%
          </span>

          <button
            onClick={() => zoom(1.2)}
            className="text-gray-400 hover:text-white"
          >
            <ZoomIn size={18} />
          </button>
        </div>
      </div>

      {/* AI FACILITATOR PANEL */}
      {showAIPanel && canEdit && (
        <aside className="absolute left-4 top-20 z-[45] flex max-h-[78vh] w-[min(430px,calc(100vw-32px))] flex-col overflow-hidden rounded-2xl border border-violet-400/20 bg-[#151522] shadow-2xl">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <div>
              <h3 className="flex items-center gap-2 font-semibold text-white">
                <Sparkles size={17} className="text-violet-300" /> AI Facilitator
              </h3>
              <p className="mt-1 text-[11px] text-gray-400">Understand, organize, and diagram your ideas</p>
            </div>
            <button
              onClick={() => setShowAIPanel(false)}
              className="rounded-lg px-2 py-1 text-gray-400 hover:bg-white/10 hover:text-white"
              aria-label="Close AI Facilitator"
            >
              ✕
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1 border-b border-white/10 p-2">
            {([
              ["summary", "Summary"],
              ["cluster", "Cluster notes"],
              ["diagram", "Text to diagram"],
            ] as const).map(([mode, label]) => (
              <button
                key={mode}
                onClick={() => { setAIMode(mode); setAIError(""); setAINotice(""); }}
                className={`rounded-lg px-2 py-2 text-xs font-medium transition ${aiMode === mode ? "bg-violet-600 text-white" : "text-gray-400 hover:bg-white/5 hover:text-white"}`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="overflow-y-auto p-4">
            {aiError && (
              <div className="mb-3 rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-300">{aiError}</div>
            )}
            {aiNotice && (
              <div className="mb-3 rounded-lg border border-emerald-500/20 bg-emerald-500/10 p-3 text-xs text-emerald-300">{aiNotice}</div>
            )}

            {aiMode === "summary" && (
              <div className="space-y-3">
                <p className="text-sm leading-6 text-gray-300">Generate a concise overview of the sticky notes and identify actionable next steps.</p>
                <button
                  onClick={() => void runSummary()}
                  disabled={aiBusy}
                  className="w-full rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-violet-500 disabled:opacity-50"
                >
                  {aiBusy ? "Analyzing board..." : aiSummary ? "Regenerate summary" : "Generate board summary"}
                </button>
                {aiSummary && (
                  <div className="space-y-4 pt-1">
                    <section>
                      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-violet-300">Board summary</h4>
                      <p className="whitespace-pre-wrap text-sm leading-6 text-gray-200">{aiSummary.summary}</p>
                    </section>
                    <section>
                      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-violet-300">Action items ({aiSummary.actionItems?.length || 0})</h4>
                      <div className="space-y-2">
                        {(aiSummary.actionItems || []).map((item, index) => (
                          <div key={`${item.task}-${index}`} className="rounded-xl border border-white/10 bg-[#0e0e19] p-3">
                            <p className="text-sm text-gray-100">{item.task}</p>
                            <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-gray-400">
                              <span>Owner: {item.owner}</span>
                              <span className="rounded-full bg-white/10 px-2 py-0.5">{item.priority} priority</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  </div>
                )}
              </div>
            )}

            {aiMode === "cluster" && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-sm text-gray-300">Choose sticky notes to group by theme.</p>
                  <button
                    onClick={() => setSelectedAIStickyIds(objects.filter((obj) => obj.type === "sticky").map((obj) => obj.id))}
                    className="text-xs text-violet-300 hover:text-violet-200"
                  >Select all</button>
                </div>
                <p className="text-[11px] text-gray-500">{selectedAIStickyIds.length} selected · {objects.filter((obj) => obj.type === "sticky").length} sticky notes</p>
                <div className="max-h-44 space-y-1 overflow-y-auto rounded-xl border border-white/10 bg-[#0e0e19] p-2">
                  {objects.filter((obj) => obj.type === "sticky").map((obj) => (
                    <label key={obj.id} className="flex cursor-pointer items-start gap-2 rounded-lg p-2 hover:bg-white/5">
                      <input
                        type="checkbox"
                        checked={selectedAIStickyIds.includes(obj.id)}
                        onChange={(event) => setSelectedAIStickyIds((previous) => event.target.checked ? [...previous, obj.id] : previous.filter((id) => id !== obj.id))}
                        className="mt-1 accent-violet-500"
                      />
                      <span className="line-clamp-2 text-xs text-gray-300">{obj.text || "(Empty sticky note)"}</span>
                    </label>
                  ))}
                  {objects.filter((obj) => obj.type === "sticky").length === 0 && <p className="p-2 text-xs text-gray-500">Add sticky notes to use clustering.</p>}
                </div>
                <button
                  onClick={() => void runClustering()}
                  disabled={aiBusy || selectedAIStickyIds.length < 2}
                  className="w-full rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-violet-500 disabled:opacity-50"
                >{aiBusy ? "Finding themes..." : "Cluster selected notes"}</button>
                {aiClusters.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-violet-300">Suggested groups</h4>
                    {aiClusters.map((cluster, index) => (
                      <div key={`${cluster.label}-${index}`} className="rounded-xl border border-white/10 bg-[#0e0e19] p-3">
                        <p className="text-sm font-semibold text-white">{cluster.label}</p>
                        <p className="mt-1 text-xs text-gray-400">{cluster.ideaIds.length} idea(s)</p>
                        <ul className="mt-2 space-y-1">
                          {cluster.ideaIds.map((id) => { const idea = objects.find((obj) => obj.id === id); return idea ? <li key={id} className="text-xs text-gray-300">• {idea.text}</li> : null; })}
                        </ul>
                      </div>
                    ))}
                    <button
                      onClick={applyClustersToBoard}
                      className="w-full rounded-lg border border-violet-400/30 bg-violet-500/10 px-4 py-2.5 text-sm font-medium text-violet-200 hover:bg-violet-500/20"
                    >Apply groups to shared board</button>
                  </div>
                )}
              </div>
            )}

            {aiMode === "diagram" && (
              <div className="space-y-3">
                <p className="text-sm leading-6 text-gray-300">Describe a workflow or system. AI will create nodes and connections.</p>
                <textarea
                  value={diagramPrompt}
                  onChange={(event) => setDiagramPrompt(event.target.value)}
                  placeholder="Example: A user signs up, verifies their email, creates a workspace, and invites teammates..."
                  rows={5}
                  maxLength={3000}
                  className="w-full resize-y rounded-xl border border-white/10 bg-[#0e0e19] p-3 text-sm text-white outline-none placeholder:text-gray-500 focus:border-violet-500"
                />
                <button
                  onClick={() => void runDiagram()}
                  disabled={aiBusy || diagramPrompt.trim().length < 10}
                  className="w-full rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-violet-500 disabled:opacity-50"
                >{aiBusy ? "Generating diagram..." : "Generate diagram"}</button>
                {aiDiagram && (
                  <div className="space-y-3 pt-1">
                    <div>
                      <h4 className="text-sm font-semibold text-white">{aiDiagram.title}</h4>
                      <p className="mt-1 text-xs text-gray-400">{aiDiagram.nodes.length} nodes · {aiDiagram.edges.length} connections</p>
                    </div>
                    <div className="space-y-1">
                      {aiDiagram.nodes.map((node, index) => (
                        <div key={node.id} className="rounded-lg border border-white/10 bg-[#0e0e19] px-3 py-2 text-xs text-gray-200">{index + 1}. {node.label}</div>
                      ))}
                    </div>
                    {aiDiagram.edges.length > 0 && <p className="text-xs text-gray-400">Connections: {aiDiagram.edges.map((edge) => { const from = aiDiagram.nodes.find((node) => node.id === edge.from)?.label || edge.from; const to = aiDiagram.nodes.find((node) => node.id === edge.to)?.label || edge.to; return `${from} → ${to}${edge.label ? ` (${edge.label})` : ""}`; }).join(" · ")}</p>}
                    <button
                      onClick={applyDiagramToBoard}
                      className="w-full rounded-lg border border-violet-400/30 bg-violet-500/10 px-4 py-2.5 text-sm font-medium text-violet-200 hover:bg-violet-500/20"
                    >Add diagram to shared board</button>
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      )}

      {/* CANVAS */}
      <div className="flex-1 relative overflow-hidden bg-[#11111c]">
        <Stage
          ref={stageRef}
          width={window.innerWidth}
          height={window.innerHeight - 120}
          scaleX={scale}
          scaleY={scale}
          x={position.x}
          y={position.y}
          draggable={!canEdit || tool === "select"}
          onDragEnd={(e) => {
            if (e.target === stageRef.current) {
              setPosition({
                x: e.target.x(),
                y: e.target.y(),
              });
            }
          }}
          onWheel={handleWheel}
          onMouseDown={handleStageClick}
          onMouseMove={updateLocalCursor}
          onTouchMove={updateLocalCursor}
          onMouseLeave={clearLocalCursor}
          onTouchEnd={clearLocalCursor}
        >
          <Layer>
            {objects.map((obj) => (
              <ReactObject
                key={obj.id}
                obj={obj}
                selected={canEdit && selectedId === obj.id}
                editable={canEdit}
                shapeRefs={shapeRefs}
                onSelect={() => setSelectedId(obj.id)}
                onChange={(changes) => {
                  updateObject(obj.id, changes);
                }}
              />
            ))}

            {canEdit && (
              <Transformer
                ref={transformerRef}
                rotateEnabled
                enabledAnchors={[
                  "top-left",
                  "top-right",
                  "bottom-left",
                  "bottom-right",
                ]}
                borderStroke="#8b5cf6"
                anchorStroke="#8b5cf6"
                anchorFill="#ffffff"
                anchorSize={8}
              />
            )}

            {/* Other users' live cursors are awareness data, not board objects. */}
            {collaborators.map((collaborator) => {
              if (!collaborator.cursor) return null;

              const labelWidth = Math.min(
                180,
                Math.max(65, collaborator.name.length * 7 + 18)
              );

              return (
                <Fragment key={collaborator.clientId}>
                  <Ellipse
                    x={collaborator.cursor.x - 5}
                    y={collaborator.cursor.y - 5}
                    radiusX={6}
                    radiusY={6}
                    fill={collaborator.color}
                    stroke="#ffffff"
                    strokeWidth={1.5}
                    listening={false}
                  />
                  <Rect
                    x={collaborator.cursor.x + 9}
                    y={collaborator.cursor.y + 8}
                    width={labelWidth}
                    height={24}
                    fill={collaborator.color}
                    cornerRadius={5}
                    listening={false}
                  />
                  <Text
                    x={collaborator.cursor.x + 17}
                    y={collaborator.cursor.y + 13}
                    width={labelWidth - 12}
                    height={16}
                    text={collaborator.name}
                    fontSize={12}
                    fontStyle="bold"
                    fill="#ffffff"
                    ellipsis
                    listening={false}
                  />
                </Fragment>
              );
            })}
          </Layer>
        </Stage>

        <div className="absolute bottom-5 left-5 rounded-xl border border-white/10 bg-[#191929] px-4 py-2 text-xs text-gray-400">
          {objects.length} objects · Saved to database
        </div>

        <div className="absolute bottom-5 right-5 rounded-xl border border-white/10 bg-[#191929] px-4 py-2 text-xs text-gray-400">
          Role: {role} {canEdit ? `· Tool: ${tool}` : "· Read only"}
        </div>
      </div>
    </div>
  );
}

// CANVAS OBJECT COMPONENT
function ReactObject({
  obj,
  selected,
  editable,
  shapeRefs,
  onSelect,
  onChange,
}: {
  obj: BoardObject;
  selected: boolean;
  editable: boolean;
  shapeRefs: MutableRefObject<{
    [key: string]: Konva.Node;
  }>;
  onSelect: () => void;
  onChange: (changes: Partial<BoardObject>) => void;
}) {
  const isSticky = obj.type === "sticky";
  const isFrame = obj.type === "frame";
  const isText = obj.type === "text";

  const commonProps = {
    x: obj.x,
    y: obj.y,
    draggable: editable,
    onClick: editable ? onSelect : undefined,
    onTap: editable ? onSelect : undefined,

    onDblClick: editable
      ? () => {
          const updatedText = window.prompt(
            "Edit your note:",
            obj.text
          );

          if (updatedText !== null) {
            onChange({ text: updatedText });
          }
        }
      : undefined,

    onDragEnd: editable
      ? (e: Konva.KonvaEventObject<DragEvent>) => {
          onChange({
            x: e.target.x(),
            y: e.target.y(),
          });
        }
      : undefined,

    onTransformEnd: editable
      ? (e: Konva.KonvaEventObject<Event>) => {
          const node = e.target;
          const scaleX = node.scaleX();
          const scaleY = node.scaleY();

          node.scaleX(1);
          node.scaleY(1);

          onChange({
            x: node.x(),
            y: node.y(),
            w: Math.max(40, node.width() * scaleX),
            h: Math.max(40, node.height() * scaleY),
          });
        }
      : undefined,
  };

  return (
    <>
      {obj.type === "connector" ? (
        <Arrow
          {...commonProps}
          ref={(node) => {
            if (node) shapeRefs.current[obj.id] = node;
          }}
          points={[0, 0, obj.w, obj.h]}
          stroke={obj.fill || "#a78bfa"}
          fill={obj.fill || "#a78bfa"}
          strokeWidth={3}
          pointerLength={11}
          pointerWidth={11}
          hitStrokeWidth={18}
        />
      ) : obj.type === "ellipse" ? (
        <Ellipse
          {...commonProps}
          ref={(node) => {
            if (node) shapeRefs.current[obj.id] = node;
          }}
          radiusX={obj.w / 2}
          radiusY={obj.h / 2}
          fill={obj.fill}
          stroke={selected ? "#8b5cf6" : "rgba(255,255,255,0.25)"}
          strokeWidth={selected ? 3 : 1.2}
          shadowColor="#000000"
          shadowBlur={selected ? 18 : 8}
          shadowOffset={{ x: 0, y: 4 }}
          shadowOpacity={0.18}
        />
      ) : (
        <>
          <Rect
            {...commonProps}
            ref={(node) => {
              if (node) shapeRefs.current[obj.id] = node;
            }}
            width={obj.w}
            height={obj.h}
            fill={
              isText ? "transparent" : obj.fill
            }
            cornerRadius={
              isSticky ? 12 : isFrame ? 8 : 5
            }
            stroke={
              selected
                ? "#8b5cf6"
                : isSticky
                  ? "#e9c85d"
                  : isFrame
                    ? "#8b5cf6"
                    : "rgba(255,255,255,0.2)"
            }
            strokeWidth={
              selected ? 3 : isSticky ? 1.2 : isFrame ? 2 : 1
            }
            dash={isFrame ? [8, 6] : undefined}
            opacity={isFrame ? 0.25 : 1}
            shadowColor="#000000"
            shadowBlur={
              isSticky ? (selected ? 22 : 14) : selected ? 15 : 0
            }
            shadowOffset={{
              x: 0,
              y: isSticky ? 6 : 3,
            }}
            shadowOpacity={
              isSticky ? (selected ? 0.3 : 0.22) : 0.15
            }
          />

          {/* Small decorative accent on sticky notes */}
          {isSticky && (
            <Rect
              x={obj.x + 15}
              y={obj.y + 9}
              width={36}
              height={4}
              cornerRadius={3}
              fill="#bd953e"
              opacity={0.65}
              listening={false}
            />
          )}
        </>
      )}

      <Text
        x={obj.x + (isSticky ? 15 : 12)}
        y={obj.y + (isSticky ? 23 : 12)}
        width={obj.w - (isSticky ? 30 : 24)}
        height={obj.h - (isSticky ? 35 : 24)}
        text={obj.text}
        fontFamily="Inter, Arial, sans-serif"
        fontSize={
          isSticky ? 17 : isText ? 18 : 15
        }
        fontStyle="bold"
        lineHeight={1.3}
        fill={
          isSticky
            ? "#342b19"
            : isFrame
              ? "#e2e8f0"
              : "#172554"
        }
        verticalAlign="top"
        listening={false}
        wrap="word"
      />
    </>
  );
}
