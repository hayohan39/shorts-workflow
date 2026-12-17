import { createGbifAdapter, createEuropeanaAdapter, createNpsAdapter } from "./wildlife";
import { createOpenverseAdapter } from "./openverse";
import { createArchiveAdapter } from "@/pipeline/clips/sources/archive";
import { createINaturalistAdapter } from "@/pipeline/clips/sources/inaturalist";
import { createNasaAdapter } from "@/pipeline/clips/sources/nasa";
import { createPexelsAdapter } from "./pexels";
import { createPixabayAdapter } from "@/pipeline/clips/sources/pixabay";
import { createWikimediaAdapter } from "@/pipeline/clips/sources/wikimedia";
import type { SourceAdapter } from "@/pipeline/clips/types";

/** 수집에 쓰는 소스. 소스를 추가하면 여기에 넣는다. */
export function createAdapters(env: Record<string, string | undefined> = process.env): SourceAdapter[] {
  return [
    createPixabayAdapter(env), createNasaAdapter(), createWikimediaAdapter(), createArchiveAdapter(),
    createINaturalistAdapter(), createPexelsAdapter(env), createOpenverseAdapter(),
    createGbifAdapter(), createNpsAdapter(env), createEuropeanaAdapter(env),
  ];
}
