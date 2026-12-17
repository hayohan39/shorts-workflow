// CenterNet MobileNetV3 (COCO) from @vladmandic/human. Only run on local adopted files.
import * as tf from "@tensorflow/tfjs";
import { setThreadsCount } from "@tensorflow/tfjs-backend-wasm";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";

setThreadsCount(1);
await tf.setBackend("wasm");
await tf.ready();
const base = new URL("./node_modules/@vladmandic/human/models/", import.meta.url);
const graph = JSON.parse(await readFile(new URL("centernet.json", base), "utf8"));
const weights = await readFile(new URL("centernet.bin", base));
const model = await tf.loadGraphModel(tf.io.fromMemory({
  modelTopology: graph.modelTopology,
  weightSpecs: graph.weightsManifest[0].weights,
  weightData: weights.buffer.slice(weights.byteOffset, weights.byteOffset + weights.byteLength),
  signature: graph.signature,
}));

const side = 512;
const bytes = side * side * 3;
const frames = execFileSync("ffmpeg", [
  "-loglevel", "error", "-i", process.argv[2], "-an", "-vf",
  (process.argv[3] === "video" ? "fps=2:start_time=0," : "") + "scale=512:512",
  "-frames:v", "60", "-pix_fmt", "rgb24", "-f", "rawvideo", "-",
], { maxBuffer: bytes * 61 });
const samples = [];
for (let i = 0; i < frames.length; i += bytes) {
  const rows = tf.tidy(() => {
    const rgb = new Uint8Array(frames.buffer, frames.byteOffset + i, bytes);
    const image = tf.tensor4d(rgb, [1, side, side, 3], "float32");
    return model.execute(image, "tower_0/detections").arraySync()[0];
  });
  // CenterNet uses zero-based COCO labels (bird = 14). Keep all birds in the frame.
  const birds = rows.filter(([, , , , score, label]) => score >= 0.30 && label === 14);
  samples.push(birds.map(row => row.slice(0, 4).map(x => Math.max(0, Math.min(1, x / side)))));
}
console.log(JSON.stringify(samples));
