import { describe, expect, it, vi } from "vitest";
import {
  type CanvasCollabServerEvent,
  LoomCanvasCollabHub,
  pickCollaboratorColor,
} from "./loom-canvas-collab.js";

describe("LoomCanvasCollabHub", () => {
  it("broadcasts presence on join/update/leave and cleans up empty rooms", () => {
    const hub = new LoomCanvasCollabHub();
    const eventsA: CanvasCollabServerEvent[] = [];
    const eventsB: CanvasCollabServerEvent[] = [];

    const leaveA = hub.join(
      "space-1::chief::default",
      { clientId: "c-a", userId: "u-1", name: "Alice" },
      (e) => eventsA.push(e),
    );
    expect(hub.roomCount()).toBe(1);
    expect(eventsA).toHaveLength(1);
    expect(eventsA[0]?.type).toBe("presence");

    const leaveB = hub.join(
      "space-1::chief::default",
      { clientId: "c-b", userId: "u-2", name: "Bob" },
      (e) => eventsB.push(e),
    );
    expect(eventsA).toHaveLength(2);
    expect(eventsB).toHaveLength(1);
    if (eventsB[0]?.type === "presence") {
      expect(eventsB[0].members.map((m) => m.name)).toEqual(["Alice", "Bob"]);
    }

    // Updating presence with identical values is a no-op broadcast
    hub.updatePresence("space-1::chief::default", "c-a", {
      selectedNodeIds: ["card-1"],
      editingNodeId: "card-1",
    });
    expect(eventsB).toHaveLength(2);
    hub.updatePresence("space-1::chief::default", "c-a", {
      selectedNodeIds: ["card-1"],
      editingNodeId: "card-1",
    });
    expect(eventsB).toHaveLength(2);

    leaveA();
    expect(eventsB).toHaveLength(3);
    if (eventsB[2]?.type === "presence") {
      expect(eventsB[2].members.map((m) => m.clientId)).toEqual(["c-b"]);
    }

    leaveB();
    expect(hub.roomCount()).toBe(0);
  });

  it("broadcasts revision updates to peers while suppressing sender echo and isolating rooms", () => {
    const hub = new LoomCanvasCollabHub();
    const sendA = vi.fn();
    const sendB = vi.fn();
    const sendOtherRoom = vi.fn();

    hub.join("space-1::chief::proj-1", { clientId: "c-a", userId: "u-1", name: "Alice" }, sendA);
    hub.join("space-1::chief::proj-1", { clientId: "c-b", userId: "u-2", name: "Bob" }, sendB);
    hub.join(
      "space-1::chief::proj-2",
      { clientId: "c-c", userId: "u-3", name: "Carol" },
      sendOtherRoom,
    );
    sendA.mockClear();
    sendB.mockClear();
    sendOtherRoom.mockClear();

    const delivered = hub.broadcastRevision("space-1::chief::proj-1", {
      agentId: "chief",
      projectId: "proj-1",
      revision: 42,
      sourceClientId: "c-a",
      updatedBy: { userId: "u-1", name: "Alice" },
    });

    expect(delivered).toBe(1);
    expect(sendA).not.toHaveBeenCalled();
    expect(sendOtherRoom).not.toHaveBeenCalled();
    expect(sendB).toHaveBeenCalledTimes(1);
    expect(sendB.mock.calls[0]?.[0]).toMatchObject({
      type: "revision",
      agentId: "chief",
      projectId: "proj-1",
      revision: 42,
      sourceClientId: "c-a",
    });
  });

  it("assigns deterministic hex colors from seed", () => {
    const c1 = pickCollaboratorColor("user-1:tab-a");
    const c2 = pickCollaboratorColor("user-1:tab-a");
    expect(c1).toBe(c2);
    expect(c1).toMatch(/^#[0-9A-F]{6}$/i);
  });

  it("broadcasts L2 cursors and live drag frames to peers only, and clears active drag on disconnect", () => {
    const hub = new LoomCanvasCollabHub();
    const eventsA: CanvasCollabServerEvent[] = [];
    const eventsB: CanvasCollabServerEvent[] = [];

    const leaveA = hub.join(
      "space-1::chief::proj-1",
      { clientId: "c-a", userId: "u-1", name: "Alice" },
      (e) => eventsA.push(e),
    );
    // Solo cursor/drag broadcasts do nothing
    expect(hub.broadcastCursor("space-1::chief::proj-1", "c-a", { x: 100, y: 200, visible: true })).toBe(0);
    expect(
      hub.broadcastDrag("space-1::chief::proj-1", "c-a", {
        active: true,
        nodes: [{ id: "card-1", x: 10, y: 20 }],
      }),
    ).toBe(0);

    const leaveB = hub.join(
      "space-1::chief::proj-1",
      { clientId: "c-b", userId: "u-2", name: "Bob" },
      (e) => eventsB.push(e),
    );
    eventsA.length = 0;
    eventsB.length = 0;

    // Cursor broadcast reaches peer only with rounded coordinates
    expect(hub.broadcastCursor("space-1::chief::proj-1", "c-a", { x: 123.456, y: 78.912, visible: true })).toBe(1);
    expect(eventsA).toHaveLength(0);
    expect(eventsB).toHaveLength(1);
    expect(eventsB[0]).toMatchObject({
      type: "cursor",
      clientId: "c-a",
      name: "Alice",
      x: 123.5,
      y: 78.9,
      visible: true,
    });

    // Live drag broadcast reaches peer only
    expect(
      hub.broadcastDrag("space-1::chief::proj-1", "c-a", {
        active: true,
        nodes: [{ id: "card-1", x: 310.24, y: 420.76 }],
      }),
    ).toBe(1);
    expect(eventsA).toHaveLength(0);
    expect(eventsB).toHaveLength(2);
    expect(eventsB[1]).toMatchObject({
      type: "drag",
      clientId: "c-a",
      active: true,
      nodes: [{ id: "card-1", x: 310.2, y: 420.8 }],
    });

    // Leaving mid-drag automatically emits drag active:false before presence update
    leaveA();
    expect(eventsB).toHaveLength(4);
    expect(eventsB[2]).toMatchObject({
      type: "drag",
      clientId: "c-a",
      active: false,
      nodes: [],
    });
    expect(eventsB[3]?.type).toBe("presence");

    leaveB();
    expect(hub.roomCount()).toBe(0);
  });

  it("isolates clientIds across different users so one user cannot hijack another's slot", () => {
    const hub = new LoomCanvasCollabHub();
    const eventsA: CanvasCollabServerEvent[] = [];
    const eventsB: CanvasCollabServerEvent[] = [];

    const leaveA = hub.join(
      "space-1::chief::proj-1",
      { clientId: "shared-id", userId: "u-1", name: "Alice" },
      (e) => eventsA.push(e),
    );
    const leaveB = hub.join(
      "space-1::chief::proj-1",
      { clientId: "shared-id", userId: "u-2", name: "Bob" },
      (e) => eventsB.push(e),
    );

    expect(hub.getRoomMembers("space-1::chief::proj-1").map((m) => m.name)).toEqual([
      "Alice",
      "Bob",
    ]);

    hub.updatePresence("space-1::chief::proj-1", "shared-id", { editingNodeId: "card-9" }, "u-2");
    const members = hub.getRoomMembers("space-1::chief::proj-1");
    expect(members.find((m) => m.userId === "u-1")?.editingNodeId).toBeNull();
    expect(members.find((m) => m.userId === "u-2")?.editingNodeId).toBe("card-9");

    leaveA();
    expect(hub.getRoomMembers("space-1::chief::proj-1").map((m) => m.userId)).toEqual(["u-2"]);
    leaveB();
    expect(hub.roomCount()).toBe(0);
  });
});
