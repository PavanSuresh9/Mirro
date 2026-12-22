import { GoogleGenAI } from "@google/genai";

export interface StickyInput {
  id: string;
  text: string;
}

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

function getAIClient(): GoogleGenAI {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error(
      "GEMINI_API_KEY is missing from server/.env"
    );
  }

  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      retryOptions: {
        attempts: 3,
        initialDelay: 1,
        maxDelay: 4,
        expBase: 2,
        jitter: 1,
      },
    },
  });
}

function parseJSON<T>(responseText: string | undefined): T {
  if (!responseText) {
    throw new Error("Gemini returned an empty response");
  }

  const cleaned = responseText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    throw new Error("Gemini returned invalid JSON");
  }
}

function getErrorStatus(error: unknown): number | undefined {
  if (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof error.status === "number"
  ) {
    return error.status;
  }

  return undefined;
}

async function generateJSON<T>(
  prompt: string
): Promise<T> {
  const ai = getAIClient();

  const primaryModel =
    process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

  const fallbackModels = [
    process.env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash",
    "gemini-3.8-flash",
  ];

  const models = Array.from(
    new Set([primaryModel, ...fallbackModels])
  );

  let lastError: unknown;

  for (const model of models) {
    try {
      console.log(`Trying Gemini model: ${model}`);

      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          temperature: 0.3,
          maxOutputTokens: 3000,
        },
      });

      console.log(`Gemini model succeeded: ${model}`);

      return parseJSON<T>(response.text);
    } catch (error) {
      lastError = error;

      const status = getErrorStatus(error);

      console.error(
        `Gemini model ${model} failed. HTTP status: ${status ?? "unknown"}`
      );

      // Authentication and request errors are not fixed
      // by switching models.
      if (
        status !== undefined &&
        ![404, 408, 429, 500, 502, 503, 504, 529].includes(status)
      ) {
        throw error;
      }

      console.warn(
        `Switching to the next Gemini fallback model.`
      );
    }
  }

  console.error("All configured Gemini models failed.");

  throw lastError instanceof Error
    ? lastError
    : new Error("All Gemini models are unavailable");
}

// =====================================================
// 1. CLUSTER STICKY NOTES
// =====================================================

export async function clusterStickyNotes(
  stickies: StickyInput[]
): Promise<{ clusters: StickyCluster[] }> {
  if (stickies.length < 2) {
    throw new Error(
      "At least two sticky notes are required for clustering"
    );
  }

  const prompt = `
You are an expert brainstorming facilitator.

Group these brainstorming sticky notes into meaningful
thematic clusters.

Sticky notes:
${JSON.stringify(stickies)}

Rules:
- Use short, descriptive cluster names.
- Group ideas based on their actual meaning.
- Every supplied sticky note ID must appear exactly once.
- Do not invent or modify sticky note IDs.
- Do not invent ideas that are not in the input.
- Keep the number of clusters sensible.

Return ONLY valid JSON:
{
  "clusters": [
    {
      "label": "Cluster name",
      "ideaIds": ["existing-id-1", "existing-id-2"]
    }
  ]
}
`;

  const result = await generateJSON<{
    clusters: StickyCluster[];
  }>(prompt);

  if (!Array.isArray(result.clusters)) {
    throw new Error("Gemini returned invalid clusters");
  }

  const validIds = new Set(stickies.map((item) => item.id));
  const seenIds = new Set<string>();

  const clusters = result.clusters
    .filter(
      (cluster) =>
        typeof cluster.label === "string" &&
        Array.isArray(cluster.ideaIds)
    )
    .map((cluster) => ({
      label: cluster.label.trim().slice(0, 80),
      ideaIds: cluster.ideaIds.filter((id) => {
        if (
          typeof id !== "string" ||
          !validIds.has(id) ||
          seenIds.has(id)
        ) {
          return false;
        }

        seenIds.add(id);
        return true;
      }),
    }))
    .filter((cluster) => cluster.ideaIds.length > 0);

  if (clusters.length === 0) {
    throw new Error("No valid clusters were generated");
  }

  return { clusters };
}

// =====================================================
// 2. TEXT TO DIAGRAM
// =====================================================

export async function generateDiagram(
  description: string
): Promise<GeneratedDiagram> {
  if (
    typeof description !== "string" ||
    description.trim().length < 10 ||
    description.length > 3000
  ) {
    throw new Error(
      "Provide a diagram description between 10 and 3000 characters"
    );
  }

  const prompt = `
You are an expert software architect and visual diagram designer.

Convert this description into a clear flowchart or process diagram.

Description:
${description}

Rules:
- Generate between 3 and 12 nodes.
- Give each node a short, meaningful label.
- Use unique node IDs such as n1, n2, n3.
- Use edges to show relationships and flow direction.
- Every edge must reference an existing node ID.
- Do not invent unrelated components.
- Keep labels concise.

Return ONLY valid JSON:
{
  "title": "Diagram title",
  "nodes": [
    {
      "id": "n1",
      "label": "Start process"
    },
    {
      "id": "n2",
      "label": "Validate input"
    }
  ],
  "edges": [
    {
      "from": "n1",
      "to": "n2",
      "label": "Next"
    }
  ]
}
`;

  const result = await generateJSON<GeneratedDiagram>(prompt);

  if (
    typeof result.title !== "string" ||
    !Array.isArray(result.nodes) ||
    !Array.isArray(result.edges)
  ) {
    throw new Error("Gemini returned an invalid diagram");
  }

  const nodes = result.nodes
    .filter(
      (node) =>
        typeof node.id === "string" &&
        typeof node.label === "string"
    )
    .slice(0, 12)
    .map((node) => ({
      id: node.id.slice(0, 50),
      label: node.label.trim().slice(0, 100),
    }));

  if (nodes.length < 3) {
    throw new Error(
      "The generated diagram must contain at least three nodes"
    );
  }

  const nodeIds = new Set(nodes.map((node) => node.id));

  const edges = result.edges
    .filter(
      (edge) =>
        typeof edge.from === "string" &&
        typeof edge.to === "string" &&
        nodeIds.has(edge.from) &&
        nodeIds.has(edge.to) &&
        edge.from !== edge.to
    )
    .slice(0, 30)
    .map((edge) => ({
      from: edge.from,
      to: edge.to,
      label:
        typeof edge.label === "string"
          ? edge.label.slice(0, 60)
          : "",
    }));

  return {
    title: result.title.trim().slice(0, 100),
    nodes,
    edges,
  };
}

// =====================================================
// 3. BOARD SUMMARY AND ACTION ITEMS
// =====================================================

export async function summarizeBoard(
  stickies: StickyInput[]
): Promise<BoardSummary> {
  if (stickies.length === 0) {
    throw new Error(
      "Add some sticky notes before summarizing the board"
    );
  }

  const prompt = `
You are an intelligent project facilitator.

Analyze these brainstorming ideas and prepare a useful
summary with clear, actionable next steps.

Board ideas:
${JSON.stringify(stickies)}

Rules:
- Summarize the main themes and decisions.
- Do not invent unsupported decisions.
- Identify practical next steps.
- Make action items specific and concise.
- Do not invent real people's names.
- Use "Unassigned" when no owner can be inferred.
- Set priority to High, Medium, or Low.
- Return no more than 8 action items.

Return ONLY valid JSON:
{
  "summary": "Concise board summary",
  "actionItems": [
    {
      "task": "Define the project requirements",
      "owner": "Unassigned",
      "priority": "High"
    }
  ]
}
`;

  const result = await generateJSON<BoardSummary>(prompt);

  if (
    typeof result.summary !== "string" ||
    !Array.isArray(result.actionItems)
  ) {
    throw new Error("Gemini returned an invalid board summary");
  }

  const allowedPriorities = ["High", "Medium", "Low"];

  const actionItems = result.actionItems
    .filter(
      (item) =>
        typeof item.task === "string" &&
        typeof item.owner === "string" &&
        allowedPriorities.includes(item.priority)
    )
    .slice(0, 8)
    .map((item) => ({
      task: item.task.trim().slice(0, 250),
      owner: item.owner.trim().slice(0, 80),
      priority: item.priority,
    }));

  return {
    summary: result.summary.trim().slice(0, 3000),
    actionItems,
  };
}