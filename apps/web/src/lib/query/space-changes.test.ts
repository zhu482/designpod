import { deferred } from "@designpod/core/test-async";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";

vi.mock("./query", () => ({ queryClient: new QueryClient() }));

import {
  isReadChangeKind,
  spaceChanged,
  subscribeComposerQueueChanged,
  subscribeLoomProjectsChanged,
  subscribeLoomWorkflowsChanged,
  subscribePersonalAssetsChanged,
} from "./space-changes";

const key = (...procedure: string[]) => [
  ["user:user-1", "space:space-1", ...procedure],
  { type: "query" },
];

it("marks only the reads a change kind covers as stale", async () => {
  const client = new QueryClient();
  const keys = {
    runs: key("runs", "list"),
    history: key("routines", "history"),
    usage: key("usage", "breakdown"),
    routines: key("routines", "list"),
    bots: key("bots", "list"),
  };
  for (const queryKey of Object.values(keys)) client.setQueryData(queryKey, []);
  const invalidated = () =>
    Object.entries(keys)
      .filter(([, queryKey]) => client.getQueryState(queryKey)?.isInvalidated)
      .map(([name]) => name);

  await spaceChanged("runs", client);
  expect(invalidated()).toEqual(["runs", "history", "usage"]);
  await spaceChanged("routines", client);
  expect(invalidated()).toEqual(["runs", "history", "usage", "routines"]);
});

it("marks the nested MCP server list stale after a capabilities signal", async () => {
  const client = new QueryClient();
  const servers = key("mcp", "servers", "list");
  const tools = key("mcp", "servers", "tools");
  client.setQueryData(servers, []);
  client.setQueryData(tools, []);

  await spaceChanged("capabilities", client);

  expect(client.getQueryState(servers)?.isInvalidated).toBe(true);
  expect(client.getQueryState(tools)?.isInvalidated).toBe(false);
});

it("knows which frames are read changes", () => {
  expect(isReadChangeKind("runs")).toBe(true);
  expect(isReadChangeKind("routines")).toBe(true);
  expect(isReadChangeKind("loomProjects")).toBe(true);
  expect(isReadChangeKind("loomWorkflows")).toBe(true);
  expect(isReadChangeKind("personalAssets")).toBe(true);
  expect(isReadChangeKind("composerQueue")).toBe(true);
  expect(isReadChangeKind("computerUpdates")).toBe(false);
  expect(isReadChangeKind("toString")).toBe(false);
});

it("notifies open composer listeners when composerQueue changes and cleans up on unsubscribe", async () => {
  const client = new QueryClient();
  const listener = vi.fn();
  const unsubscribe = subscribeComposerQueueChanged(listener);

  await spaceChanged("composerQueue", client);
  expect(listener).toHaveBeenCalledTimes(1);

  unsubscribe();
  await spaceChanged("composerQueue", client);
  expect(listener).toHaveBeenCalledTimes(1);
});

it("notifies active Canvas listeners when loomProjects changes and cleans up on unsubscribe", async () => {
  const client = new QueryClient();
  const listener = vi.fn();
  const unsubscribe = subscribeLoomProjectsChanged(listener);

  await spaceChanged("loomProjects", client);
  expect(listener).toHaveBeenCalledTimes(1);

  unsubscribe();
  await spaceChanged("loomProjects", client);
  expect(listener).toHaveBeenCalledTimes(1);
});

it("notifies active Workflow listeners when loomWorkflows changes and cleans up on unsubscribe", async () => {
  const client = new QueryClient();
  const listener = vi.fn();
  const unsubscribe = subscribeLoomWorkflowsChanged(listener);

  await spaceChanged("loomWorkflows", client);
  expect(listener).toHaveBeenCalledTimes(1);

  unsubscribe();
  await spaceChanged("loomWorkflows", client);
  expect(listener).toHaveBeenCalledTimes(1);
});

it("notifies active Library listeners when personalAssets changes and cleans up on unsubscribe", async () => {
  const client = new QueryClient();
  const listener = vi.fn();
  const unsubscribe = subscribePersonalAssetsChanged(listener);

  await spaceChanged("personalAssets", client);
  expect(listener).toHaveBeenCalledTimes(1);

  unsubscribe();
  await spaceChanged("personalAssets", client);
  expect(listener).toHaveBeenCalledTimes(1);
});

it("re-reads a completed run when its signal arrives during the first Activity read", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const first = deferred<string[]>();
  const read = vi
    .fn()
    .mockImplementationOnce(() => first.promise)
    .mockResolvedValue(["completed"]);
  const queryKey = key("runs", "list");
  const observer = new QueryObserver(client, { queryKey, queryFn: read });
  const stop = observer.subscribe(() => {});
  try {
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    const changed = spaceChanged("runs", client);
    first.resolve(["running"]);
    await changed;
    await vi.waitFor(() => expect(client.getQueryData(queryKey)).toEqual(["completed"]));
  } finally {
    stop();
    client.clear();
  }
});

it("keeps a saved page edit when cancelling an older read and the refresh fails", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const first = deferred<{ title: string }>();
  const read = vi
    .fn()
    .mockImplementationOnce(() => first.promise)
    .mockRejectedValue(new Error("offline"));
  const queryKey = key("pages", "get");
  const observer = new QueryObserver(client, {
    queryKey,
    queryFn: read,
    initialData: { title: "Before" },
  });
  const stop = observer.subscribe(() => {});
  try {
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    client.setQueriesData({ queryKey }, { title: "Saved edit" });
    const changed = spaceChanged("pages", client);
    first.resolve({ title: "Before" });
    await changed;
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(client.getQueryData(queryKey)).toEqual({ title: "Saved edit" });
  } finally {
    stop();
    client.clear();
  }
});

it("does not cancel an unobserved routine read owned by chat synchronization", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const first = deferred<string[]>();
  const read = client.fetchQuery({
    queryKey: key("routines", "list"),
    queryFn: () => first.promise,
  });
  const result = read.then(
    (data) => ({ data }),
    (error: unknown) => ({ error }),
  );
  await spaceChanged("routines", client);
  first.resolve(["updated routine"]);
  expect(await result).toEqual({ data: ["updated routine"] });
  client.clear();
});
