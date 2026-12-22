const API = "http://localhost:5000/api";

async function main() {
    // Create a fresh board.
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

    // Create three sample sticky notes.
    const sampleIdeas = [
        "Improve customer onboarding experience",
        "Create a simple mobile registration flow",
        "Reduce signup steps and form fields",
    ];

    const stickyIds = [];

    for (const text of sampleIdeas) {
        const response = await fetch(
            `${API}/boards/${boardId}/objects`, {
                method: "POST",
                headers,
                body: JSON.stringify({
                    type: "sticky",
                    x: 100,
                    y: 100,
                    w: 190,
                    h: 150,
                    text,
                }),
            }
        );

        if (!response.ok) {
            throw new Error(await response.text());
        }

        const object = await response.json();
        stickyIds.push(object.id);
    }

    console.log("PASS: Three sample sticky notes created");

    // 1. TEST STICKY NOTE CLUSTERING
    console.log("\nTesting AI clustering...");

    const clusterResponse = await fetch(
        `${API}/boards/${boardId}/ai/cluster`, {
            method: "POST",
            headers,
            body: JSON.stringify({
                objectIds: stickyIds,
            }),
        }
    );

    const clusterResult = await clusterResponse.json();

    if (!clusterResponse.ok) {
        throw new Error(
            `Clustering failed: ${JSON.stringify(clusterResult)}`
        );
    }

    if (!Array.isArray(clusterResult.clusters)) {
        throw new Error("Invalid clustering response");
    }

    console.log("PASS: AI clustering completed");
    console.log(
        "Clusters:",
        JSON.stringify(clusterResult.clusters, null, 2)
    );

    // 2. TEST TEXT TO DIAGRAM
    console.log("\nTesting text-to-diagram...");

    const diagramResponse = await fetch(
        `${API}/boards/${boardId}/ai/diagram`, {
            method: "POST",
            headers,
            body: JSON.stringify({
                description: "Design a customer onboarding system where a user registers, verifies their email, completes their profile, and reaches the dashboard.",
            }),
        }
    );

    const diagramResult = await diagramResponse.json();

    if (!diagramResponse.ok) {
        throw new Error(
            `Diagram generation failed: ${JSON.stringify(diagramResult)}`
        );
    }

    if (!diagramResult.diagram ||
        !Array.isArray(diagramResult.diagram.nodes) ||
        !Array.isArray(diagramResult.diagram.edges)
    ) {
        throw new Error("Invalid diagram response");
    }

    console.log("PASS: AI diagram generated");
    console.log(
        "Diagram:",
        JSON.stringify(diagramResult.diagram, null, 2)
    );

    // 3. TEST BOARD SUMMARY AND ACTION ITEMS
    console.log("\nTesting board summary...");

    const summaryResponse = await fetch(
        `${API}/boards/${boardId}/ai/summary`, {
            method: "POST",
            headers,
        }
    );

    const summaryResult = await summaryResponse.json();

    if (!summaryResponse.ok) {
        throw new Error(
            `Board summary failed: ${JSON.stringify(summaryResult)}`
        );
    }

    if (
        typeof summaryResult.summary !== "string" ||
        !Array.isArray(summaryResult.actionItems)
    ) {
        throw new Error("Invalid board summary response");
    }

    console.log("PASS: Board summary generated");
    console.log("Summary:", summaryResult.summary);
    console.log(
        "Action items:",
        JSON.stringify(summaryResult.actionItems, null, 2)
    );

    // 4. VERIFY VIEWER CANNOT USE AI CLUSTERING
    console.log("\nTesting Viewer permissions...");

    const viewerResponse = await fetch(
        `${API}/boards/${boardId}/ai/cluster`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${session.viewer_token}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                objectIds: stickyIds,
            }),
        }
    );

    if (viewerResponse.status !== 403) {
        throw new Error(
            `Expected Viewer status 403, received ${viewerResponse.status}`
        );
    }

    console.log("PASS: Viewer AI access blocked");

    console.log("\nALL GEMINI AI TESTS PASSED");
}

main().catch((error) => {
    console.error("\nAI TEST FAILED:", error.message);
    process.exitCode = 1;
});