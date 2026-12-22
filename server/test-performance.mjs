import * as Y from "yjs";
import WebSocket from "ws";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import * as syncProtocol from "y-protocols/sync";

const API = "http://localhost:5000/api";
const OBJECT_COUNT = 2000;
const MESSAGE_SYNC = 0;

function sendSyncStep1(ws, doc) {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(encoder, doc);
    ws.send(encoding.toUint8Array(encoder));
}

function connectYjs(boardId, token, doc) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(
            `ws://localhost:5000/collaboration/${boardId}?token=${encodeURIComponent(token)}`
        );

        const timeout = setTimeout(() => {
            ws.close();
            reject(new Error("Yjs synchronization timed out"));
        }, 15000);

        ws.on("open", () => {
            console.log("PASS: WebSocket transport connected");
            sendSyncStep1(ws, doc);
        });

        ws.on("message", (data) => {
            try {
                const decoder = decoding.createDecoder(new Uint8Array(data));
                const messageType = decoding.readVarUint(decoder);

                if (messageType !== MESSAGE_SYNC) return;

                const encoder = encoding.createEncoder();
                encoding.writeVarUint(encoder, MESSAGE_SYNC);

                const syncType = syncProtocol.readSyncMessage(
                    decoder,
                    encoder,
                    doc,
                    ws
                );

                if (encoding.length(encoder) > 1) {
                    ws.send(encoding.toUint8Array(encoder));
                }

                // The server normally sends SyncStep1 first.
                // Respond to it, then consider the handshake complete.
                if (
                    syncType === syncProtocol.messageYjsSyncStep1 ||
                    syncType === syncProtocol.messageYjsSyncStep2
                ) {
                    clearTimeout(timeout);
                    resolve(ws);
                }
            } catch (error) {
                clearTimeout(timeout);
                reject(error);
            }
        });

        ws.on("error", (error) => {
            clearTimeout(timeout);
            reject(error);
        });

        ws.on("close", () => {
            clearTimeout(timeout);
        });
    });
}

async function waitForObjects(boardId, token) {
    const headers = {
        Authorization: `Bearer ${token}`,
    };

    for (let attempt = 0; attempt < 30; attempt++) {
        const response = await fetch(
            `${API}/boards/${boardId}/objects`, { headers }
        );

        if (!response.ok) {
            throw new Error("Could not retrieve board objects");
        }

        const result = await response.json();

        if (result.objects.length === OBJECT_COUNT) {
            return headers;
        }

        await new Promise((resolve) => setTimeout(resolve, 250));
    }

    throw new Error(
        `Expected ${OBJECT_COUNT} objects, but they were not available through the API`
    );
}

async function main() {
    let doc = null;
    let ws = null;

    try {
        const sessionResponse = await fetch(`${API}/eval/session`, {
            method: "POST",
        });

        if (!sessionResponse.ok) {
            throw new Error("Could not create evaluation session");
        }

        const session = await sessionResponse.json();

        console.log("Board created:", session.board_id);

        doc = new Y.Doc();

        ws = await connectYjs(
            session.board_id,
            session.owner_token,
            doc
        );

        console.log("PASS: Yjs connected and synchronized");

        const objectMap = doc.getMap("objects");

        const updateHandler = (update, origin) => {
            if (origin !== "benchmark") return;

            const encoder = encoding.createEncoder();
            encoding.writeVarUint(encoder, MESSAGE_SYNC);
            syncProtocol.writeUpdate(encoder, update);

            if (ws.readyState === WebSocket.OPEN) {
                ws.send(encoding.toUint8Array(encoder));
            }
        };

        doc.on("update", updateHandler);

        const startCreate = performance.now();

        doc.transact(() => {
            for (let i = 0; i < OBJECT_COUNT; i++) {
                const object = {
                    id: `performance-object-${i}`,
                    type: "sticky",
                    x: (i % 50) * 220,
                    y: Math.floor(i / 50) * 180,
                    w: 190,
                    h: 150,
                    text: `Performance test sticky note ${i}`,
                    fill: "#fde68a",
                };

                objectMap.set(object.id, object);
            }
        }, "benchmark");

        const createTime = performance.now() - startCreate;

        doc.off("update", updateHandler);

        console.log(
            `PASS: ${OBJECT_COUNT} objects created in ${createTime.toFixed(2)} ms`
        );

        const headers = await waitForObjects(
            session.board_id,
            session.owner_token
        );

        console.log("PASS: All 2,000 objects available through the API");

        const startFetch = performance.now();

        const getResponse = await fetch(
            `${API}/boards/${session.board_id}/objects`, { headers }
        );

        if (!getResponse.ok) {
            throw new Error("GET objects request failed");
        }

        const result = await getResponse.json();
        const fetchTime = performance.now() - startFetch;

        console.log(`Objects returned: ${result.objects.length}`);
        console.log(`GET response time: ${fetchTime.toFixed(2)} ms`);

        if (result.objects.length !== OBJECT_COUNT) {
            throw new Error(
                `Expected ${OBJECT_COUNT}, received ${result.objects.length}`
            );
        }

        if (fetchTime >= 2000) {
            throw new Error(
                "The 2,000-object GET request exceeded the 2-second target"
            );
        }

        console.log("PASS: 2,000 objects retrieved within 2 seconds");
        console.log("\nALL PERFORMANCE TESTS PASSED");
    } catch (error) {
        console.error(
            "\nPERFORMANCE TEST FAILED:",
            error.message
        );

        process.exitCode = 1;
    } finally {
        if (ws) ws.close();
        if (doc) doc.destroy();
    }
}

main();