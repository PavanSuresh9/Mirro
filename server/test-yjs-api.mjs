const API = "http://localhost:5000/api";

async function main() {
    const sessionResponse = await fetch(`${API}/eval/session`, {
        method: "POST",
    });

    if (!sessionResponse.ok) {
        throw new Error("Could not create evaluation session");
    }

    const session = await sessionResponse.json();
    const boardId = session.board_id;

    const headers = {
        Authorization: `Bearer ${session.owner_token}`,
        "Content-Type": "application/json",
    };

    console.log("Board created:", boardId);

    // 1. Create the original object.
    const createResponse = await fetch(
        `${API}/boards/${boardId}/objects`, {
            method: "POST",
            headers,
            body: JSON.stringify({
                type: "sticky",
                x: 100,
                y: 100,
                w: 190,
                h: 150,
                text: "Original version",
            }),
        }
    );

    if (!createResponse.ok) {
        throw new Error(await createResponse.text());
    }

    const original = await createResponse.json();

    console.log("PASS: Original object created");

    // 2. Create a snapshot.
    const snapshotResponse = await fetch(
        `${API}/boards/${boardId}/snapshots`, {
            method: "POST",
            headers,
            body: JSON.stringify({
                label: "Version 1",
            }),
        }
    );

    if (!snapshotResponse.ok) {
        throw new Error(await snapshotResponse.text());
    }

    const snapshotResult = await snapshotResponse.json();
    const snapshotId = snapshotResult.snapshot.id;

    console.log("PASS: Snapshot created");

    // 3. Change the original object.
    const updateResponse = await fetch(
        `${API}/boards/${boardId}/objects/${original.id}`, {
            method: "PATCH",
            headers,
            body: JSON.stringify({
                x: 500,
                text: "Modified version",
            }),
        }
    );

    if (!updateResponse.ok) {
        throw new Error(await updateResponse.text());
    }

    console.log("PASS: Original object modified");

    // 4. Create another object after the snapshot.
    const extraResponse = await fetch(
        `${API}/boards/${boardId}/objects`, {
            method: "POST",
            headers,
            body: JSON.stringify({
                type: "rect",
                x: 300,
                y: 300,
                w: 120,
                h: 100,
                text: "Created after snapshot",
            }),
        }
    );

    if (!extraResponse.ok) {
        throw new Error(await extraResponse.text());
    }

    const extraObject = await extraResponse.json();

    console.log("PASS: Second object created");

    // 5. Verify snapshot appears in version history.
    const historyResponse = await fetch(
        `${API}/boards/${boardId}/snapshots`, { headers }
    );

    if (!historyResponse.ok) {
        throw new Error(await historyResponse.text());
    }

    const history = await historyResponse.json();

    if (!history.snapshots.some((s) => s.id === snapshotId)) {
        throw new Error("Snapshot missing from version history");
    }

    console.log("PASS: Snapshot appears in version history");

    // 6. Restore the original snapshot.
    const restoreResponse = await fetch(
        `${API}/boards/${boardId}/snapshots/${snapshotId}/restore`, {
            method: "POST",
            headers,
        }
    );

    if (!restoreResponse.ok) {
        throw new Error(await restoreResponse.text());
    }

    console.log("PASS: Snapshot restore endpoint succeeded");

    // 7. Verify restored board state.
    const objectsResponse = await fetch(
        `${API}/boards/${boardId}/objects`, { headers }
    );

    if (!objectsResponse.ok) {
        throw new Error(await objectsResponse.text());
    }

    const objectsResult = await objectsResponse.json();

    const restoredObject = objectsResult.objects.find(
        (obj) => obj.id === original.id
    );

    const removedObject = objectsResult.objects.find(
        (obj) => obj.id === extraObject.id
    );

    if (!restoredObject ||
        restoredObject.x !== 100 ||
        restoredObject.text !== "Original version"
    ) {
        throw new Error("Original object was not restored correctly");
    }

    if (removedObject) {
        throw new Error("Post-snapshot object was not removed");
    }

    console.log("PASS: Original object restored");
    console.log("PASS: Post-snapshot object removed");

    // 8. Verify automatic backup was created before restore.
    const finalHistoryResponse = await fetch(
        `${API}/boards/${boardId}/snapshots`, { headers }
    );

    const finalHistory = await finalHistoryResponse.json();

    if (!finalHistory.snapshots.some(
            (s) => s.label === "Automatic backup before restore"
        )) {
        throw new Error("Automatic pre-restore backup missing");
    }

    console.log("PASS: Automatic backup created before restore");

    // 9. Verify Viewer cannot create snapshots.
    const viewerResponse = await fetch(
        `${API}/boards/${boardId}/snapshots`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${session.viewer_token}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                label: "Viewer snapshot",
            }),
        }
    );

    if (viewerResponse.status !== 403) {
        throw new Error(
            `Expected Viewer status 403, received ${viewerResponse.status}`
        );
    }

    console.log("PASS: Viewer snapshot creation blocked");

    console.log("\nALL SNAPSHOT TESTS PASSED");
}

main().catch((error) => {
    console.error("\nTEST FAILED:", error.message);
    process.exitCode = 1;
});