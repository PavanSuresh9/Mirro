
declare module "y-websocket/bin/utils" {
  import type { WebSocket } from "ws";
  import type { IncomingMessage } from "http";
  import type * as Y from "yjs";

  export function setupWSConnection(
    ws: WebSocket,
    request: IncomingMessage,
    options: {
      docName: string;
      gc: boolean;
    }
  ): void;

  export function setPersistence(persistence: {
    bindState: (docName: string, doc: Y.Doc) => Promise<void>;
    writeState: (docName: string, doc: Y.Doc) => Promise<void>;
  }): void;

  export function getYDoc(
    docName: string,
    gc?: boolean
  ): Y.Doc;
}
