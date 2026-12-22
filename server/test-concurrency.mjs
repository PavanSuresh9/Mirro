import * as Y from "yjs";
import WebSocket from "ws";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import * as syncProtocol from "y-protocols/sync";

const API = "http://localhost:5000/api";
const CLIENT_COUNT = 10;
const MESSAGE_SYNC = 0;

function sendSyncStep1(ws, doc) {
    const encoder = encoding.createEncoder();

    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(encoder, doc);

    ws.send(encoding.toUint8Array(encoder));
}

function connectEditor(boardId, token, index) {
    return new Promise((resolve, reject) => {
        const doc = new Y.Doc();

        const ws = new WebSocket(
            `ws://localhost:5000/collaboration/${boardId}?token=${encodeURIComponent(token)}`
        );

        let synchronized = false;

        const timeout = setTimeout(() => {
            console.log(`Editor ${index}: synchronization timed out`);
            ws.close();
            doc.destroy();

            reject(
                new Error(`Editor ${index} failed to synchronize`)
            );
        }, 15000);

        ws.on("open", () => {
            console.log(`Editor ${index}: WebSocket opened`);
            sendSyncStep1(ws, doc);
        });

        ws.on("message", (data) => {
            try {
                const decoder = decoding.createDecoder(
                    new Uint8Array(data)
                );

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

                console.log(
                    `Editor ${index}: received sync message ${syncType}`
                );

                // Respond to the server's synchronization message.
                if (encoding.length(encoder) > 1) {
                    ws.send(encoding.toUint8Array(encoder));
                }

                // Either SyncStep1 or SyncStep2 is a valid
                // handshake stage. After processing SyncStep1,
                // this client has already sent its SyncStep2 response.
                if (
                    (
                        syncType === syncProtocol.messageYjsSyncStep1 ||
                        syncType === syncProtocol.messageYjsSyncStep2
                    ) &&
                    !synchronized
                ) {
                    synchronized = true;
                    clearTimeout(timeout);

                    console.log(
                        `PASS: Editor ${index} synchronized`
                    );

                    resolve({
                        doc,
                        ws,
                        index,
                    });
                }
            } catch (error) {
                clearTimeout(timeout);
                ws.close();
                doc.destroy();
                reject(error);
            }
        });

        ws.on("error", (error) => {
            clearTimeout(timeout);
            reject(error);
        });

        ws.on("close", () => {
            if (!synchronized) {
                clearTimeout(timeout);

                reject(
                    new Error(
                        `Editor ${index} closed before synchronization`
                    )
                );
            }
        });
    });
}

function sendLocalObject(client) {
    const doc = client.doc;
    const map = doc.getMap("objects");

    const before = Y.encodeStateVector(doc);

    const object = {
        id: `concurrent-editor-${client.index}`,
        type: "sticky",
        x: 100 + client.index * 30,
        y: 150,
        w: 190,
        h: 150,
        text: `Created by editor ${client.index}`,
        fill: "#fde68a",
    };

    map.set(object.id, object);

    const update = Y.encodeStateAsUpdate(doc, before);

    const encoder = encoding.createEncoder();

    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeUpdate(encoder, update);

    if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(encoding.toUint8Array(encoder));
    }
}

async function waitForAllClients(clients) {
    const start = Date.now();

    while (Date.now() - start < 15000) {
        const allReceived = clients.every(
            (client) =>
            client.doc.getMap("objects").size === CLIENT_COUNT
        );

        if (allReceived) return true;

        await new Promise((resolve) => setTimeout(resolve, 200));
    }

    return false;
}

async function main() {
    const clients = [];

    try {
        const response = await fetch(`${API}/eval/session`, {
            method: "POST",
        });

        if (!response.ok) {
            throw new Error("Could not create evaluation session");
        }

        const session = await response.json();

        console.log("Board:", session.board_id);
        console.log("Connecting editors sequentially...\n");

        for (let index = 1; index <= CLIENT_COUNT; index++) {
            const client = await connectEditor(
                session.board_id,
                session.editor_token,
                index
            );

            clients.push(client);
        }

        console.log(
            `\nPASS: All ${CLIENT_COUNT} editors synchronized`
        );

        console.log("Sending 10 collaborative updates...\n");

        clients.forEach(sendLocalObject);

        const allReceived = await waitForAllClients(clients);

        if (!allReceived) {
            throw new Error(
                "Some editors did not receive all 10 objects"
            );
        }

        console.log(
            "PASS: Every editor received all 10 updates"
        );

        const getResponse = await fetch(
            `${API}/boards/${session.board_id}/objects`, {
                headers: {
                    Authorization: `Bearer ${session.owner_token}`,
                },
            }
        );

        if (!getResponse.ok) {
            throw new Error("Could not retrieve board objects");
        }

        const result = await getResponse.json();

        if (result.objects.length !== CLIENT_COUNT) {
            throw new Error(
                `Expected 10 objects, received ${result.objects.length}`
            );
        }

        console.log("PASS: REST API confirmed all 10 objects");

        console.log("\nALL 10-EDITOR TESTS PASSED");

    } catch (error) {
        console.error(
            "\nCONCURRENCY TEST FAILED:",
            error instanceof Error ? error.message : error
        );

        process.exitCode = 1;

    } finally {
        clients.forEach((client) => {
            client.ws.close();
            client.doc.destroy();
        });
    }
}

main();