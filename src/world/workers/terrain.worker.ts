import { buildChunk, type ChunkRequest } from "../gen/ChunkBuilder.ts";
import { WorldGen, type RoadData } from "../gen/WorldGen.ts";

export type WorkerInbound =
  | { type: "init"; seed: number; road: RoadData }
  | { type: "build"; id: number; req: ChunkRequest };

let gen: WorldGen | null = null;

self.onmessage = (event: MessageEvent<WorkerInbound>) => {
  const msg = event.data;
  if (msg.type === "init") {
    gen = new WorldGen(msg.seed, msg.road);
    return;
  }
  const data = buildChunk(gen!, msg.req);
  const transfer: Transferable[] = [data.positions.buffer, data.normals.buffer, data.surf.buffer, data.trees.buffer, data.rocks.buffer, data.grass.buffer];
  if (data.heights) transfer.push(data.heights.buffer);
  self.postMessage({ id: msg.id, data }, { transfer });
};
